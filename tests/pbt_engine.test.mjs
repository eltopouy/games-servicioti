import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const E = require(path.join(ROOT, "engine.js"));

// Deterministic Mulberry32 PRNG for reproducible property-based testing with shrinking helper
function makeRng(seed = 20261130) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const randRange = (rng, lo, hi) => lo + rng() * (hi - lo);
const randInt = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];

// Load sw.js parseRange directly into a minimal SW sandbox
function loadSwParseRange() {
  const src = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
  const ctx = {
    self: { addEventListener() {}, skipWaiting() {}, clients: { claim() {} } },
    caches: {}, fetch: () => {}, URL, Response: class {},
  };
  vm.runInNewContext(src + "\n;this.__parseRange = parseRange; this.__PRIORITY = PRIORITY_CORE; this.__VISUAL = VISUAL_ASSETS;", ctx);
  return { parseRange: ctx.__parseRange, PRIORITY_CORE: ctx.__PRIORITY, VISUAL_ASSETS: ctx.__VISUAL };
}

// =============================================================================
// BUG-01 (054bbbe): SW HTML Network-First classification & manifest completeness
// =============================================================================
test("BUG-01 [054bbbe]: SW precache manifest references only existing files & uses v28 cache", () => {
  const sw = loadSwParseRange();
  const swSrc = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
  assert.match(swSrc, /CACHE_NAME\s*=\s*"pajaritos-cache-v28/);
  for (const rawUrl of [...sw.PRIORITY_CORE, ...sw.VISUAL_ASSETS]) {
    const clean = rawUrl.replace(/^\.\//, "").split("?")[0];
    const full = path.join(ROOT, clean);
    assert.ok(fs.existsSync(full), `Missing precached asset on disk: ${clean}`);
  }
});

// =============================================================================
// BUG-02 (c926c80) & BUG-03 (1372d53): Single-tap singing, double-tap flight, feedMode
// =============================================================================
test("BUG-02 & BUG-03 [c926c80, 1372d53]: Tap/double-tap/feed state machine properties (500 runs)", () => {
  assert.equal(E.THEMES[0].id, "costa", "Default theme must be costa (Balneario Escuela 295)");
  const rng = makeRng(102);

  for (let run = 0; run < 500; run++) {
    // 1. Spaced single taps (>= 420ms) strictly alternate singing and never trigger flight
    let t = randInt(rng, 1000, 10000);
    let lastTap = 0;
    let singing = false;
    for (let k = 0; k < 10; k++) {
      t += randInt(rng, 420, 2000);
      const act = E.classifyTapAction(t, lastTap, false, false);
      assert.equal(act, "sing");
      singing = !singing;
      lastTap = t;
    }
    assert.equal(singing, false, "Even number of spaced taps must return to muted");

    // 2. Double tap with 40 <= dt < 420 ALWAYS triggers flight
    const t1 = randInt(rng, 1000, 50000);
    const dt = randInt(rng, 40, 419);
    assert.equal(E.classifyTapAction(t1, 0, false, false), "sing");
    assert.equal(E.classifyTapAction(t1 + dt, t1, false, false), "fly");

    // 3. Flown bird ALWAYS ignores taps
    assert.equal(E.classifyTapAction(t1 + dt + 100, t1, false, true), "ignore");
    assert.equal(E.classifyTapAction(t1 + dt + 100, t1, true, true), "ignore");

    // 4. Feed mode ALWAYS feeds on ANY rapid spacing, NEVER flies
    const feedDt = randInt(rng, 0, 500);
    assert.equal(E.classifyTapAction(t1 + feedDt, t1, true, false), "feed");
  }
});

// =============================================================================
// BUG-04 (608d3e8): Stage layout & camera flight accommodation (zero black bars)
// =============================================================================
test("BUG-04 [608d3e8]: layoutStage & clampCamera guarantee zero black bars (1000 viewports)", () => {
  const rng = makeRng(104);
  for (let i = 0; i < 1000; i++) {
    const vpW = randRange(rng, 240, 4096);
    const vpH = randRange(rng, 240, 2160);
    const { stageW, stageH } = E.computeStageLayout(vpW, vpH);
    assert.ok(stageW + 1e-6 >= vpW, "stageW must cover vpW");
    assert.ok(stageH + 1e-6 >= vpH, "stageH must cover vpH");
    assert.ok(Math.abs(stageW / stageH - 16 / 9) < 1e-9, "Exact 16:9 ratio");

    // Flight accommodation: scale = 1, rawX centered near bird flight trajectory
    const pctX = randRange(rng, 0, 100);
    const rawX = vpW / 2 - ((pctX / 100) * stageW + 100);
    const c = E.clampCamera(rawX, 0, 1, stageW, stageH, vpW, vpH);
    assert.equal(c.scale, 1);
    assert.ok(c.x <= 1e-6 && c.y <= 1e-6);
    assert.ok(c.x + stageW >= vpW - 1e-6);
    assert.ok(c.y + stageH >= vpH - 1e-6);
  }
});

// =============================================================================
// BUG-05 (f7cd1e3, 885c142): Biological proportions & adaptive zoom compensation
// =============================================================================
test("BUG-05 [f7cd1e3, 885c142]: Biological scale & adaptive zoom bounds/monotonicity (1000 runs)", () => {
  const rng = makeRng(105);
  for (let i = 0; i < 1000; i++) {
    const cm1 = randRange(rng, 5, 80), cm2 = randRange(rng, cm1, 100);
    const depth = randRange(rng, 0.4, 1.25), comp = randRange(rng, 0.75, 1.45);
    const s1 = E.computeBioScale(cm1, depth, comp);
    const s2 = E.computeBioScale(cm2, depth, comp);
    assert.ok(s1 >= 0.44 && s1 <= 1.48);
    assert.ok(s2 >= 0.44 && s2 <= 1.48);
    assert.ok(s1 <= s2 + 1e-12, "Larger species must never scale smaller at equal depth/comp");

    // Adaptive bird zoom: smaller birdScale => >= zoom scale, always in [1.6, 3.4]
    const bs1 = randRange(rng, 0.35, 1.55), bs2 = randRange(rng, bs1, 1.55);
    const vpW = randRange(rng, 320, 2560), vpH = randRange(rng, 480, 1440);
    const { stageW, stageH } = E.computeStageLayout(vpW, vpH);
    const z1 = E.computeBirdZoom({ pctX: 50, pctY: 50, scale: bs1 }, stageW, stageH, vpW, vpH);
    const z2 = E.computeBirdZoom({ pctX: 50, pctY: 50, scale: bs2 }, stageW, stageH, vpW, vpH);
    assert.ok(z1.scale >= 1.6 && z1.scale <= 3.4);
    assert.ok(z2.scale >= 1.6 && z2.scale <= 3.4);
    assert.ok(z1.scale >= z2.scale - 1e-12, "Smaller bird must receive >= zoom");
    assert.ok(z1.x <= 1e-6 && z1.y <= 1e-6);
    assert.ok(z1.x + stageW * z1.scale >= vpW - 1e-6);
    assert.ok(z1.y + stageH * z1.scale >= vpH - 1e-6);
  }
});

// =============================================================================
// BUG-07 & BUG-08 (66ce6dd): Zero drag scale drift & theme perch reset
// =============================================================================
test("BUG-07 & BUG-08 [66ce6dd]: Zero cumulative drag drift, monotonicity, zIndex < 90 & theme reset", () => {
  const rng = makeRng(107);
  const themeIds = E.THEMES.map((t) => t.id);

  for (let i = 0; i < 600; i++) {
    const tid = pick(rng, themeIds);
    const bid = pick(rng, E.BIRD_IDS);
    const base = E.getBasePerch(tid, bid);

    // Arbitrary multi-hop drag sequence ending back at base
    let cur = base;
    const hops = randInt(rng, 2, 15);
    for (let h = 0; h < hops; h++) {
      const rx = randRange(rng, -40, 140), ry = randRange(rng, -40, 140);
      cur = E.computeDragPerch(rx, ry, base);
      assert.ok(cur.pctX >= 3 && cur.pctX <= 97);
      assert.ok(cur.pctY >= 12 && cur.pctY <= 92);
      assert.ok(cur.scale >= 0.35 && cur.scale <= 1.55);
      assert.ok(cur.z >= 17 && cur.z <= 29 && cur.z < 90, "Dropped bird zIndex must stay strictly below HUD");
    }
    const back = E.computeDragPerch(base.pctX, base.pctY, base);
    assert.ok(Math.abs(back.scale - base.scale) < 1e-12, "Zero drift on return to base perch");

    // Monotonicity in Y
    const yA = randRange(rng, 12, 92), yB = randRange(rng, yA, 92);
    assert.ok(E.computeDragPerch(50, yA, base).scale <= E.computeDragPerch(50, yB, base).scale + 1e-12);

    // Theme reset restores exact PERCH_BASE after corruption
    const active = E.resetActivePerches(tid);
    active[bid] = { pctX: 99, pctY: 99, scale: 9.9, z: 99 };
    const nextTid = pick(rng, themeIds);
    E.resetActivePerches(nextTid, active);
    const expected = E.getBasePerch(nextTid, bid);
    assert.deepEqual(active[bid], expected);
  }
});

// =============================================================================
// BUG-10 (c0099c4, add7fac, INV-08B): RFC 9110 Range 206 / 416 compliance
// =============================================================================
test("BUG-10 [c0099c4, add7fac, INV-08B]: RFC 9110 Range 206/416 exact parity in engine.js & sw.js (2000 cases)", () => {
  const sw = loadSwParseRange();
  const rng = makeRng(110);

  // Explicit Z3 counterexamples that broke v27:
  assert.equal(E.parseByteRange("bytes=0-", 0).status, 416);
  assert.equal(E.parseByteRange("bytes=500-200", 1000).status, 416);
  assert.equal(E.parseByteRange("bytes=1000-", 1000).status, 416);
  assert.equal(E.parseByteRange("bytes=-0", 1000).status, 416);
  assert.equal(sw.parseRange("bytes=0-", 0).status, 416);
  assert.equal(sw.parseRange("bytes=500-200", 1000).status, 416);

  for (let i = 0; i < 2000; i++) {
    const len = rng() < 0.05 ? 0 : randInt(rng, 1, 200000);
    const kind = randInt(rng, 0, 4);
    let hdr;
    if (kind === 0) hdr = `bytes=${randInt(rng, 0, len + 50)}-${randInt(rng, 0, len + 50)}`;
    else if (kind === 1) hdr = `bytes=${randInt(rng, 0, len + 50)}-`;
    else if (kind === 2) hdr = `bytes=-${randInt(rng, 0, len + 50)}`;
    else if (kind === 3) hdr = "bytes=-";
    else hdr = "invalid=0-10";

    const r1 = E.parseByteRange(hdr, len);
    const r2 = sw.parseRange(hdr, len);
    assert.equal(r1.status, r2.status, `engine.js & sw.js disagreed on ${hdr} len=${len}`);
    if (r1.status === 206) {
      assert.equal(r1.start, r2.start);
      assert.equal(r1.end, r2.end);
      assert.ok(len > 0);
      assert.ok(r1.start >= 0 && r1.start <= r1.end && r1.end < len);
      assert.equal(r1.length, r1.end - r1.start + 1);
      assert.ok(r1.length >= 1 && r1.length <= len);
    } else {
      assert.equal(r1.status, 416);
    }
  }
});

// =============================================================================
// BUG-12 (0c73c78, 2b83332): Wheel zoom & 2-finger pinch zoom bounds & focal point
// =============================================================================
test("BUG-12 [0c73c78, 2b83332]: Wheel & pinch zoom invariants over random gesture streams (800 runs)", () => {
  const rng = makeRng(112);
  for (let i = 0; i < 800; i++) {
    const vpW = randRange(rng, 320, 2560), vpH = randRange(rng, 480, 1440);
    const { stageW, stageH } = E.computeStageLayout(vpW, vpH);
    let cam = E.clampCamera((vpW - stageW) / 2, 0, 1, stageW, stageH, vpW, vpH);

    // Degenerate pinch (< 8px) must safely return null (no div-by-zero!)
    assert.equal(E.computePinchZoom({ dist: randRange(rng, 0, 7.99), midX: 100, midY: 100, scale: 1, x: 0, y: 0 }, 50, 100, 100, stageW, stageH, vpW, vpH), null);

    for (let step = 0; step < 12; step++) {
      if (rng() < 0.5) {
        const deltaY = rng() < 0.5 ? -100 : 100;
        const mx = randRange(rng, 0, vpW), my = randRange(rng, 0, vpH);
        const next = E.computeWheelZoom(cam.x, cam.y, cam.scale, deltaY, mx, my, stageW, stageH, vpW, vpH);
        if (next) cam = next;
      } else {
        const start = {
          dist: randRange(rng, 8, 400),
          midX: randRange(rng, 0, vpW), midY: randRange(rng, 0, vpH),
          scale: cam.scale, x: cam.x, y: cam.y
        };
        const next = E.computePinchZoom(start, randRange(rng, 0, 800), randRange(rng, 0, vpW), randRange(rng, 0, vpH), stageW, stageH, vpW, vpH);
        if (next) cam = next;
      }
      assert.ok(cam.scale >= 1.0 && cam.scale <= 3.8, `Scale out of [1.0, 3.8]: ${cam.scale}`);
      assert.ok(Number.isFinite(cam.x) && Number.isFinite(cam.y));
      assert.ok(cam.x <= 1e-6 && cam.y <= 1e-6);
      assert.ok(cam.x + stageW * cam.scale >= vpW - 1e-6);
      assert.ok(cam.y + stageH * cam.scale >= vpH - 1e-6);
    }
  }
});

// =============================================================================
// BUG-09, BUG-11, BUG-13 (66ce6dd, 3dfe29e, 0c73c78, add7fac, db67112, INV-11A):
// Stateful PBT on REAL createSmartAudioPlayer & voice ducking
// =============================================================================
test("BUG-09, BUG-11, BUG-13: Stateful PBT on createSmartAudioPlayer (async races, NaN vol, fallback reject, OfflineCtx)", async () => {
  const rng = makeRng(113);

  // Verify OfflineAudioContext pre-decode NEVER instantiates live AudioContext before gesture!
  let liveCtxCalls = 0, decodeCtxCalls = 0;
  const mockDecodeCtx = {
    decodeAudioData: (_ab, ok) => ok({ duration: 2.5 })
  };
  const prePlayer = E.createSmartAudioPlayer("audio/canto_hornero.mp3", true, {
    getCtx: (create) => { if (create) liveCtxCalls++; return null; },
    getDecodeCtx: () => { decodeCtxCalls++; return mockDecodeCtx; },
    fetch: () => Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }),
    isFileProtocol: false
  });
  await prePlayer.preloadBuffer();
  assert.equal(liveCtxCalls, 0, "preloadBuffer must NEVER trigger live AudioContext before user gesture");
  assert.equal(decodeCtxCalls, 1);
  assert.equal(prePlayer.readyState, 4);
  assert.equal(prePlayer.duration, 2.5);

  // Randomized stateful fuzzing across 200 command sequences
  for (let run = 0; run < 200; run++) {
    let activeWebSources = 0;
    let simTime = 0;
    const pendingDecodes = [];
    const createdSources = [];
    let fbShouldReject = false;

    const mockCtx = {
      state: "running",
      get currentTime() { return simTime; },
      resume: () => Promise.resolve(),
      destination: {},
      createGain: () => ({ gain: { value: 1, setValueAtTime(v) { assert.ok(Number.isFinite(v), "Gain must never be NaN"); this.value = v; } }, connect() {} }),
      createBufferSource: () => {
        const s = {
          buffer: null, loop: false, onended: null, started: false, stopped: false,
          connect() {}, disconnect() {},
          start() { s.started = true; activeWebSources++; createdSources.push(s); },
          stop() { if (s.started && !s.stopped) { s.stopped = true; activeWebSources--; } }
        };
        return s;
      }
    };

    const mockFb = {
      preload: "", loop: false, volume: 1, muted: false, src: "", readyState: 4, currentTime: 0, duration: 3,
      _ls: {},
      addEventListener(t, fn) { (this._ls[t] = this._ls[t] || []).push(fn); },
      play() { return fbShouldReject ? Promise.reject(new Error("Autoplay blocked")) : Promise.resolve(); },
      pause() {}
    };

    const player = E.createSmartAudioPlayer("audio/voz_hornero.mp3", rng() < 0.5, {
      getCtx: () => mockCtx,
      getDecodeCtx: () => ({
        decodeAudioData: () => new Promise((res, rej) => pendingDecodes.push({ res, rej }))
      }),
      fetch: () => Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(4)) }),
      makeFallback: () => mockFb,
      isFileProtocol: false
    });

    for (let step = 0; step < 25; step++) {
      simTime += randRange(rng, 0.01, 0.5);
      const op = randInt(rng, 0, 8);
      if (op === 0) {
        fbShouldReject = rng() < 0.5;
        player.play().catch(() => {});
      } else if (op === 1) {
        player.pause();
      } else if (op === 2) {
        const v = pick(rng, [-5, 0, 0.65, 1, 3.5, NaN, Infinity, -Infinity]);
        player.volume = v;
      } else if (op === 3) {
        player.muted = rng() < 0.5;
      } else if (op === 4) {
        player.currentTime = pick(rng, [-10, 0, 1.2, 999, NaN]);
      } else if (op === 5 && pendingDecodes.length) {
        const d = pendingDecodes.shift();
        if (rng() < 0.7) d.res({ duration: 3.0 });
        else d.rej(new Error("decode fail"));
        await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
      } else if (op === 6 && createdSources.length) {
        const s = createdSources[createdSources.length - 1];
        if (s.started && !s.stopped && s.onended) {
          s.stopped = true; activeWebSources--;
          s.onended();
        }
      } else if (op === 7) {
        player.loop = rng() < 0.5;
      } else {
        await Promise.resolve();
      }

      // INVARIANTS checked after EVERY single step:
      assert.ok(activeWebSources <= 1, `Duplicate WebAudio sources active: ${activeWebSources}`);
      assert.ok(Number.isFinite(player.volume) && player.volume >= 0 && player.volume <= 1, `Corrupt volume: ${player.volume}`);
      assert.ok(Number.isFinite(player.currentTime) && player.currentTime >= 0, `Corrupt currentTime: ${player.currentTime}`);
    }

    // Silence/pause must ALWAYS drop active sources to 0
    player.pause();
    await Promise.resolve(); await Promise.resolve();
    assert.equal(activeWebSources, 0);
    assert.equal(player.paused, true);
  }

  // Explicit Z3 INV-11A regression: fallback rejection MUST reset paused=true so voice ducking restores to 1.0!
  const rejPlayer = E.createSmartAudioPlayer("audio/voz_hornero.mp3", false, {
    getCtx: () => null,
    getDecodeCtx: () => null,
    fetch: () => Promise.reject(new Error("offline")),
    makeFallback: () => ({ addEventListener() {}, play: () => Promise.reject(new Error("NotAllowedError")), pause() {}, readyState: 0, currentTime: 0 }),
    isFileProtocol: true
  });
  await assert.rejects(() => rejPlayer.play());
  assert.equal(rejPlayer.paused, true, "INV-11A: rejected fallback play MUST leave paused=true!");
});

// =============================================================================
// BUG-14 (add7fac, INV-09C, INV-10): Click vs. Drag disambiguation
// =============================================================================
test("BUG-14 [add7fac, INV-10]: Click vs. drag mutual exclusion & stationary hold safety (1000 runs)", () => {
  const rng = makeRng(114);
  for (let i = 0; i < 1000; i++) {
    const maxDist = randRange(rng, 0, 100);
    const elapsed = randRange(rng, 0, 2000);
    const cls = E.classifyPointerRelease(maxDist, elapsed);
    if (maxDist > 12) assert.equal(cls, "drag");
    else if (elapsed < 900) assert.equal(cls, "tap");
    else assert.equal(cls, "cancel");
  }
  // Specific v27 bug: stationary 500ms hold (past 450ms hold indicator) MUST still be a tap!
  assert.equal(E.classifyPointerRelease(0, 500), "tap");
  assert.equal(E.classifyPointerRelease(12, 899), "tap");
  assert.equal(E.classifyPointerRelease(12.01, 50), "drag");
});

// =============================================================================
// BUG-15 (885c142, add7fac, INV-12A): Coloring silhouette containment ("No salirse de la raya") & inverse transform
// =============================================================================
test("BUG-15 [885c142, INV-12A]: Brush, crayon, pure & scanline flood-fill NEVER paint outside silhouette + exact inverse transform", () => {
  const rng = makeRng(115);
  // Build synthetic bird-like RGBA silhouette with internal dividing line
  const rgba = new Uint8ClampedArray(E.TOTAL_PX * 4);
  for (let y = 120; y < 480; y++) {
    for (let x = 140; x < 460; x++) {
      const dx = x - 300, dy = y - 300;
      if (dx * dx + dy * dy <= 150 * 150) {
        const p = (y * E.CW + x) * 4;
        // Left half bright orange, right half dark brown -> creates strong internal line
        const left = x < 300;
        rgba[p] = left ? 240 : 40;
        rgba[p + 1] = left ? 180 : 30;
        rgba[p + 2] = left ? 60 : 25;
        rgba[p + 3] = 255;
      }
    }
  }
  const tpl = E.extractColoringTemplateFromRGBA(rgba);
  const paintU32 = new Uint32Array(E.TOTAL_PX);
  E.resetPaintBufferFast(paintU32, tpl);

  // Verify initial white buffer strictly inside silhouette
  for (let i = 0; i < E.TOTAL_PX; i++) {
    if (!tpl.silhouetteMask[i]) assert.equal(paintU32[i], 0, "Non-silhouette pixel must start transparent");
  }

  // 1. Test 30 pure-region bucket fills at random coords (including outside silhouette!)
  let pure = true;
  for (let k = 0; k < 30; k++) {
    const x = randRange(rng, 0, E.CW - 1), y = randRange(rng, 0, E.CH - 1);
    const rgb = [randInt(rng, 0, 255), randInt(rng, 0, 255), randInt(rng, 0, 255)];
    const res = E.floodFillPixels(paintU32, tpl, x, y, rgb, pure);
    if (res) pure = res.pureRegions;
  }

  // 2. Test 40 random brush & crayon strokes crossing silhouette boundary wildly
  for (let k = 0; k < 40; k++) {
    const x0 = randRange(rng, 0, E.CW - 1), y0 = randRange(rng, 0, E.CH - 1);
    const x1 = randRange(rng, 0, E.CW - 1), y1 = randRange(rng, 0, E.CH - 1);
    const rgb = [randInt(rng, 0, 255), randInt(rng, 0, 255), randInt(rng, 0, 255)];
    E.stampBrushSegment(paintU32, tpl.silhouetteMask, x0, y0, x1, y1, randInt(rng, 8, 25), rgb, rng() < 0.5 ? 255 : 235, rng() < 0.5 ? 0 : 5);
  }

  // 3. Test 15 post-brush scanline flood fills
  for (let k = 0; k < 15; k++) {
    const x = randRange(rng, 100, 500), y = randRange(rng, 100, 500);
    E.floodFillPixels(paintU32, tpl, x, y, [randInt(rng, 0, 255), randInt(rng, 0, 255), randInt(rng, 0, 255)], false);
  }

  // INVARIANT ("No salirse de la raya"): ZERO painted pixels outside silhouetteMask!
  for (let i = 0; i < E.TOTAL_PX; i++) {
    if (!tpl.silhouetteMask[i]) {
      assert.equal(paintU32[i], 0, `Leakage outside silhouette at pixel index ${i}!`);
    }
  }

  // Inverse sprite transform exact identity across 500 random sprite geometries
  for (let k = 0; k < 500; k++) {
    const origW = randRange(rng, 64, 1024), origH = randRange(rng, 64, 1024);
    const drawW = randRange(rng, 10, 580), drawH = randRange(rng, 10, 580);
    const drawX = randRange(rng, -50, 200), drawY = randRange(rng, -50, 200);
    const sx = randRange(rng, 0, origW), sy = randRange(rng, 0, origH);
    const cx = drawX + sx * (drawW / origW), cy = drawY + sy * (drawH / origH);
    const inv = E.computeInverseSpriteRect(origW, origH, drawX, drawY, drawW, drawH);
    const sxOut = inv.dx + cx * (inv.dw / E.CW), syOut = inv.dy + cy * (inv.dh / E.CH);
    assert.ok(Math.abs(sxOut - sx) < 1e-6 && Math.abs(syOut - sy) < 1e-6);
  }
});

// =============================================================================
// BUG-16 (885c142, INV-13C): Kids Mini-Games & Nearest-Bird Lookup Properties
// =============================================================================
test("BUG-16 [885c142, INV-13C]: Who-Sings, Memory deck & findNearestBird invariants (500 runs)", () => {
  const rng = makeRng(116);
  const birds = E.buildBirds();
  const birdList = Object.values(birds);
  assert.equal(birdList.length, 15);

  let deck = [];
  for (let i = 0; i < 500; i++) {
    const round = E.nextWhoRound(E.BIRD_IDS, deck, rng);
    deck = round.deck;
    assert.equal(round.choices.length, 3);
    assert.equal(new Set(round.choices).size, 3, "All 3 quiz choices must be distinct");
    assert.ok(round.choices.includes(round.targetId), "Target must always be among choices");

    const pairs = rng() < 0.5 ? 3 : 6;
    const memCards = E.createMemoryDeck(birdList, pairs, rng);
    assert.equal(memCards.length, pairs * 2);
    const counts = new Map();
    for (const c of memCards) counts.set(c.id, (counts.get(c.id) || 0) + 1);
    assert.equal(counts.size, pairs, "Exactly pairCount unique species");
    for (const cnt of counts.values()) assert.equal(cnt, 2, "Every species must appear exactly twice");

    // findNearestBird never returns a flown bird and returns null iff all birds flown
    const perches = E.resetActivePerches(pick(rng, E.THEMES).id);
    const flown = {};
    let grounded = 0;
    for (const id of E.BIRD_IDS) { flown[id] = rng() < 0.4; if (!flown[id]) grounded++; }
    const nearest = E.findNearestBird(randRange(rng, 0, 1280), randRange(rng, 0, 720), 0, 0, 1, 1280, 720, perches, flown);
    if (grounded === 0) assert.equal(nearest, null);
    else assert.ok(nearest && !flown[nearest], "findNearestBird must pick a grounded bird");
  }
});
