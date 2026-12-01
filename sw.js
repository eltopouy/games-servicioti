/* ============================================================================
   PAJARITOS DE PINAMAR — SERVICE WORKER (v28)
   Data-driven active asset manifest + RFC 9110 proved Range 206/416 handler.
   ============================================================================ */
const CACHE_NAME = "pajaritos-cache-v28-fast";
const V20_BIRDS = ["hornero", "tero", "benteveo", "cotorra", "cardenal", "zorzal", "chingolo", "gaviota"];
const V25_BIRDS = ["tordo", "carpintero", "dorado", "nacurutu", "torcaza", "calandria", "picaflor"];
const VOICE_SLUGS = ["benteveo", "cardenal", "cotorra", "hornero", "tero", "tordo", "chingolo", "gaviota", "zorzal_colorado"];
const SONG_SLUGS = [...V20_BIRDS.map((b) => (b === "zorzal" ? "zorzal_colorado" : b)), ...V25_BIRDS];

const PRIORITY_CORE = [
  "./index.html", "./manifest.json",
  "./engine.js?v=28", "./app.js?v=28", "./coloring_game.js?v=28", "./kids_games.js?v=28",
  ...SONG_SLUGS.map((s) => `./audio/canto_${s}.mp3`),
  ...VOICE_SLUGS.map((s) => `./audio/voz_${s}.mp3`)
];

const VISUAL_ASSETS = [
  ...["mediodia", "costa", "atardecer", "amanecer"].map((t) => `./assets_mobile/pinamar_${t}_gemini.webp?v=20`),
  ...[...V20_BIRDS.map((id) => [id, 20]), ...V25_BIRDS.map((id) => [id, 25])].flatMap(([id, v]) => [
    `./assets_mobile/${id}_reposo_trans.webp?v=${v}`,
    `./assets_mobile/${id}_canto_pico_trans.webp?v=${v}`,
    `./assets_mobile/${id}_vuelo_trans.webp?v=${v}`,
    `./assets_pokemon/${id}_pokemon.webp?v=${v}`
  ])
];

// RFC 9110 Range parser (formally proved in Z3 INV-08B)
function parseRange(header, totalLen) {
  const m = /^bytes=(\d*)-(\d*)$/i.exec((header || "").trim());
  if (!m || (!m[1] && !m[2]) || totalLen <= 0) return { status: 416 };
  let start, end;
  if (!m[1]) {
    const suffix = Number(m[2]);
    if (!Number.isFinite(suffix) || suffix <= 0) return { status: 416 };
    start = Math.max(0, totalLen - suffix);
    end = totalLen - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), totalLen - 1) : totalLen - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalLen || start > end) return { status: 416 };
  return { status: 206, start, end };
}

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(PRIORITY_CORE.map((u) => fetch(u, { cache: "reload" }).then((r) => r && r.status === 200 && cache.put(u, r)).catch(() => {})));
      await Promise.allSettled(VISUAL_ASSETS.map((u) => cache.add(u).catch(() => {})));
    }).catch(() => {})
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (!url.protocol.startsWith("http")) return;

  // Network-First for HTML / document navigation
  if (req.mode === "navigate" || url.pathname.endsWith(".html") || url.pathname.endsWith("/") || url.pathname === "") {
    e.respondWith(
      fetch(req).then((res) => {
        if (res && res.status === 200) caches.open(CACHE_NAME).then((c) => c.put(req, res.clone()));
        return res;
      }).catch(() => caches.match(req).then((r) => r || caches.match("./index.html") || Response.error()))
    );
    return;
  }

  // RFC 9110 Range 206 / 416 support for <audio>
  if (req.headers.has("range")) {
    e.respondWith(
      caches.match(req.url, { ignoreSearch: true }).then(async (cached) => {
        let full = cached;
        if (!full) {
          try {
            const net = await fetch(req.url);
            if (net && net.status === 200) {
              const cache = await caches.open(CACHE_NAME);
              await cache.put(req.url, net.clone());
              full = net;
            }
          } catch (_) {}
        }
        if (!full) return fetch(req).catch(() => Response.error());
        const buf = await full.arrayBuffer();
        const r = parseRange(req.headers.get("range"), buf.byteLength);
        if (r.status === 416) {
          return new Response(null, { status: 416, headers: [["Content-Range", `bytes */${buf.byteLength}`], ["Accept-Ranges", "bytes"]] });
        }
        const slice = buf.slice(r.start, r.end + 1);
        return new Response(slice, {
          status: 206, statusText: "Partial Content",
          headers: [
            ["Content-Type", full.headers.get("Content-Type") || "audio/mpeg"],
            ["Accept-Ranges", "bytes"],
            ["Content-Range", `bytes ${r.start}-${r.end}/${buf.byteLength}`],
            ["Content-Length", String(slice.byteLength)]
          ]
        });
      })
    );
    return;
  }

  // Stale-While-Revalidate for static assets
  e.respondWith(
    caches.match(req).then((cached) => {
      const net = fetch(req).then((res) => {
        if (res && res.status === 200 && (res.type === "basic" || res.type === "cors")) {
          caches.open(CACHE_NAME).then((c) => c.put(req, res.clone()));
        }
        return res;
      }).catch(() => cached || caches.match(req, { ignoreSearch: true }) || Response.error());
      return cached || net;
    })
  );
});
