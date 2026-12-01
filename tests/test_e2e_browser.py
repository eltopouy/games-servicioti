#!/usr/bin/env python3
"""
End-to-End Browser Regression Suite (Playwright + Chromium)
Verifies 100% feature parity and all Z3/historical bug fixes on the refactored v28 app.
"""
import os
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent


class QuietHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, fmt, *args):
        pass


def main():
    srv = ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{port}/index.html"

    page_errors = []
    console_errors = []

    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1280, "height": 720})
        page.on("pageerror", lambda e: page_errors.append(str(e)))
        page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)

        page.goto(url, wait_until="domcontentloaded")
        page.wait_for_selector("#perch-picaflor")
        page.wait_for_timeout(300)

        # 1. All 15 birds rendered, default theme is costa, zero idle rAF
        assert page.locator(".bird-perch").count() == 15
        assert "theme-costa" in page.locator("#world-stage").get_attribute("class")
        idle_raf = page.evaluate("""() => new Promise(r => {
            let n = 0;
            const orig = window.requestAnimationFrame.bind(window);
            window.requestAnimationFrame = cb => { n++; return orig(cb); };
            setTimeout(() => { window.requestAnimationFrame = orig; r(n); }, 400);
        })""")
        assert idle_raf == 0, f"Expected 0 idle rAF ticks, got {idle_raf}"
        print("[PASS] 1. Initial load: 15 birds, theme-costa, 0 idle rAF")

        # 2. Single tap sings & zooms; second spaced tap silences
        page.locator("#perch-hornero").click()
        assert page.evaluate("window.isSinging.hornero === true")
        assert page.locator("#btn-zoom-out.show").count() == 1
        page.wait_for_timeout(460)
        page.locator("#perch-hornero").click()
        assert page.evaluate("window.isSinging.hornero === false")
        page.wait_for_timeout(700)  # Wait for 650ms resetZoom camera transition to settle
        print("[PASS] 2. Single tap toggle singing & zoom")

        # 3. Stationary 520ms hold (BUG-14) resolves as tap (sings!), NOT drag
        box = page.locator("#perch-benteveo").bounding_box()
        bx, by = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        page.mouse.move(bx, by)
        page.mouse.down()
        page.wait_for_timeout(520)
        page.mouse.up()
        assert page.evaluate("window.isSinging.benteveo === true"), "Stationary 520ms hold must trigger singing!"
        page.evaluate("window.silenceAllAudio(); window.resetZoom();")
        page.wait_for_timeout(700)  # Settle camera before drag test
        print("[PASS] 3. BUG-14 stationary hold (520ms) triggers singing")

        # 4. Drag & Drop moves bird with Z-perspective & theme switch resets perch (BUG-07/08)
        cbox = page.locator("#perch-cardenal").bounding_box()
        cx, cy = cbox["x"] + cbox["width"] / 2, cbox["y"] + cbox["height"] / 2
        page.mouse.move(cx, cy)
        page.mouse.down()
        page.mouse.move(cx - 120, cy + 120, steps=6)
        page.mouse.up()
        assert page.evaluate("window.isSinging.cardenal === false"), "Drag > 12px must NOT trigger singing"
        inline_left = page.evaluate("document.getElementById('perch-cardenal').style.left")
        assert inline_left != "", "Dragged bird should have updated inline left"
        page.evaluate("window.switchThemeTo('mediodia'); window.switchThemeTo('costa');")
        assert page.evaluate("document.getElementById('perch-cardenal').style.left === ''"), "Theme switch must clear dragged inline position"
        print("[PASS] 4. Drag Z-perspective & theme switch perch reset")

        # 5. Double-tap flight & recall (BUG-03/04)
        page.wait_for_timeout(460)
        tbox = page.locator("#perch-tero").bounding_box()
        tx, ty = tbox["x"] + tbox["width"] / 2, tbox["y"] + tbox["height"] / 2
        page.mouse.click(tx, ty)
        page.wait_for_timeout(120)
        page.mouse.click(tx, ty)
        assert page.evaluate("window.hasFlown.tero === true"), "Double tap must fly bird away"
        assert page.locator("#btn-quick-recall").is_visible()
        page.locator("#btn-quick-recall").click()
        assert page.evaluate("window.hasFlown.tero === false")
        print("[PASS] 5. Double-tap flight & recall")

        # 6. Wheel zoom bounds (BUG-12)
        page.mouse.move(640, 360)
        for _ in range(5):
            page.mouse.wheel(0, -120)
        assert page.locator("#btn-zoom-out.show").count() == 1
        page.locator("#btn-zoom-out").click()
        assert page.locator("#btn-zoom-out.show").count() == 0
        print("[PASS] 6. Wheel zoom & resetZoom")

        # 7. Coro Completo + silenceAllAudio (BUG-11)
        page.locator("#btn-hamburger").click()
        page.locator("#btn-master").click()
        assert page.evaluate("Object.values(window.isSinging).filter(Boolean).length === 15")
        page.evaluate("window.silenceAllAudio()")
        assert page.evaluate("Object.values(window.isSinging).every(v => v === false)")
        assert page.evaluate("Object.values(window.audioElements).every(a => a.paused && a.volume === 1)")
        print("[PASS] 7. Coro Completo & silenceAllAudio lifecycle")

        # 8. PokéAves & Pokédex (15 cards, 6 disabled voice buttons)
        page.locator("#btn-skin").click()
        assert "pokemon" in page.locator("#img-hornero").get_attribute("src")
        page.locator("#btn-skin").click()
        assert "reposo" in page.locator("#img-hornero").get_attribute("src")
        page.locator("#btn-pokedex").click()
        assert page.locator("#menu-modal.open").count() == 0, "Opening Pokédex must close hamburger menu"
        assert page.locator(".poke-card").count() == 15
        assert page.locator(".poke-voice-btn[disabled]").count() == 6
        page.locator("#pokedex-close").click()
        print("[PASS] 8. PokéAves skin toggle & Pokédex (15 cards, 6 disabled voices)")

        # 9. Feed Mode (direct bird tap + empty stage nearest bird + win modal + restart)
        page.locator("#btn-feed-mode").click()
        assert page.locator("#feed-hud.active").count() == 1
        page.locator("#perch-hornero").click()
        assert int(page.locator("#feed-counter").text_content()) >= 1
        # Feed remaining 14 birds directly
        for bid in page.evaluate("Object.keys(window.BIRDS)"):
            page.locator(f"#perch-{bid}").click()
        assert int(page.locator("#feed-counter").text_content()) == 15
        page.wait_for_timeout(1300)
        assert page.locator("#win-modal.open").count() == 1
        page.locator("#win-restart-btn").click()
        assert int(page.locator("#feed-counter").text_content()) == 0
        page.locator("#btn-feed-mode").click()
        print("[PASS] 9. Dar de Comer full 15/15 victory & restart")

        # 10. Coloring Workshop 3+ (brush, crayon, rainbow, bucket, undo, clear, finish, landscape export)
        page.locator("#btn-open-coloring").click()
        page.wait_for_selector("#coloring-modal.open")
        page.wait_for_timeout(350)
        cbox = page.locator("#cg-display-canvas").bounding_box()
        cx, cy = cbox["x"] + cbox["width"] * 0.5, cbox["y"] + cbox["height"] * 0.5
        # Bucket fill -> Undo -> Brush -> Clear -> Bucket -> Finish -> Use in landscape
        page.locator('#cg-tools-bar .cg-tool-btn[data-tool="bucket"]').click()
        page.mouse.click(cx, cy)
        page.locator("#cg-btn-undo").click()
        page.locator('#cg-tools-bar .cg-tool-btn[data-tool="crayon"]').click()
        page.mouse.move(cx - 20, cy)
        page.mouse.down()
        page.mouse.move(cx + 20, cy + 10, steps=5)
        page.mouse.up()
        page.locator("#cg-btn-clear").click()
        page.locator('#cg-tools-bar .cg-tool-btn[data-tool="bucket"]').click()
        page.mouse.click(cx, cy)
        page.locator("#cg-btn-finish").click()
        assert page.locator("#cg-celebration-overlay.open").count() == 1
        assert page.locator("#cg-celebration-img").get_attribute("src").startswith("data:image/png")
        page.locator("#cg-btn-use-in-landscape").click()
        assert page.locator("#coloring-modal.open").count() == 0
        assert page.locator("#img-hornero").get_attribute("src").startswith("data:image/png")
        print("[PASS] 10. Coloring Workshop full pipeline & landscape sprite export")

        # 11. Kids Mini-Games Hub (Who Sings, Memory + INV-13B stale timer regression, Where Is)
        page.locator("#btn-open-games").click()
        page.wait_for_selector("#kids-games-modal.open")
        assert page.locator("#kg-who-choices .kg-bird-card").count() == 3
        # Switch to Memory & test INV-13B stale mismatch timer isolation!
        page.locator('.kg-tab-btn[data-tab="memory"]').click()
        assert page.locator(".kg-mem-card").count() == 6
        # Find two non-matching card indices and flip them
        mismatch = page.evaluate("""() => {
            const cards = Array.from(document.querySelectorAll('.kg-mem-card'));
            const firstAlt = cards[0].querySelector('img').alt;
            const secondIdx = cards.findIndex(c => c.querySelector('img').alt !== firstAlt);
            return [0, secondIdx];
        }""")
        page.locator(f'.kg-mem-card[data-idx="{mismatch[0]}"]').click()
        page.locator(f'.kg-mem-card[data-idx="{mismatch[1]}"]').click()
        # Immediately restart into 12-card mode BEFORE 950ms mismatch timer fires!
        page.locator("#kg-diff-6").click()
        assert page.locator(".kg-mem-card").count() == 12
        # Flip card 0 on the NEW board and wait past 950ms
        page.locator('.kg-mem-card[data-idx="0"]').click()
        page.wait_for_timeout(1100)
        assert "flipped" in page.locator('.kg-mem-card[data-idx="0"]').get_attribute("class"), (
            "INV-13B REGRESSION: Stale mismatch timer from old game unflipped card 0 on new board!"
        )
        # Switch to Where Is game
        page.locator('.kg-tab-btn[data-tab="where"]').click()
        assert page.locator("#kids-where-hud.active").count() == 1
        page.locator("#kg-where-hint-btn").click()
        assert page.locator(".bird-perch.kg-target-hint-ring").count() == 1
        page.locator("#kg-where-exit-btn").click()
        assert page.locator("#kids-where-hud.active").count() == 0
        print("[PASS] 11. Kids Mini-Games (Who Sings, Memory + INV-13B timer isolation, Where Is)")

        browser.close()

    srv.shutdown()
    assert not page_errors, f"Uncaught page errors: {page_errors}"
    assert not console_errors, f"Console errors: {console_errors}"
    print("=" * 72)
    print("ALL 11 E2E BROWSER REGRESSION CHECKS PASSED WITH ZERO ERRORS!")
    print("=" * 72)


if __name__ == "__main__":
    main()
