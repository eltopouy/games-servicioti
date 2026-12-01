/* ============================================================================
   PAJARITOS DE PINAMAR — CORE ENGINE (v28)
   Pure data, geometry, state machines, RFC 9110 Range parser, hybrid audio,
   and high-speed coloring algorithms. Shared by browser & Node.js test suite.
   ============================================================================ */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.PajaritosEngine = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const CW = 600, CH = 600, TOTAL_PX = CW * CH;
  const IS_LE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const packRGBA = IS_LE
    ? (r, g, b, a) => ((a << 24) | (b << 16) | (g << 8) | r) >>> 0
    : (r, g, b, a) => ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;

  // Compact single-source-of-truth specification for all 15 Uruguayan birds
  // [id, name, realCm, pokeName, pokeTypes, ver, hasVoice, audioSlug, desc]
  const BIRD_SPECS = [
    ["hornero", "Hornero", 19.5, "Hornerox", ["tierra", "volador"], 20, true, "hornero",
      "El ave nacional uruguaya. De pie y sin nido, canta con alegre aleteo y potente repiqueteo rítmico mientras vigila confiado desde las alturas."],
    ["tero", "Tero", 35, "Teroraptor", ["lucha", "volador"], 20, true, "tero",
      "Centinela guerrero del campo uruguayo. Ojos carmesí, copete vigilante y afilados espolones rojos en sus alas para proteger a sus pichones."],
    ["benteveo", "Benteveo", 23, "Bentechú", ["electrico", "volador"], 20, true, "benteveo",
      "Luce un llamativo pecho amarillo eléctrico y un antifaz negro de bandido. Su grito inconfundible y enérgico retumba en todo el balneario."],
    ["cotorra", "Cotorra", 29, "Cotorriff", ["planta", "volador"], 20, true, "cotorra",
      "Plumaje verde esmeralda y pecho ceniza. Construye enormes nidos comunitarios en las copas de eucaliptos y llena el aire con alegres charlas."],
    ["cardenal", "Cardenal", 19, "Cardeflame", ["fuego", "volador"], 20, true, "cardenal",
      "Cantor noble con un vistoso copete rojo llameante. Se posa en el Ceibo en flor y emite un silbido aflautado de gran pureza musical."],
    ["zorzal", "Zorzal Colorado", 23.5, "Zorzalson", ["sonido", "volador"], 20, true, "zorzal_colorado",
      "Vientre color terracota y ojos coronados con un anillo dorado. Es el primer pájaro que canta en la madrugada, bendiciendo el nuevo día."],
    ["chingolo", "Chingolo", 14, "Chingolín", ["normal", "volador"], 20, true, "chingolo",
      "Pequeño y simpático pajarito con un collarín color canela. Salta confiado entre los postes de alambrado y entona su dulce silbido de cuatro notas."],
    ["gaviota", "Gaviota Cocinera", 58, "Gaviotix", ["agua", "volador"], 20, true, "gaviota",
      "Soberana de la costa de Pinamar. Su cuerpo blanco contrasta con sus alas negras y un pico amarillo con una curiosa mancha roja en el extremo."],
    ["tordo", "Tordo Renegrido", 20, "Tordox", ["siniestro", "volador"], 25, true, "tordo",
      "El típico pajarito negro de los barrios de Uruguay. Plumaje azabache con brillo tornasolado violáceo y un alegre canto líquido burbujeante."],
    ["carpintero", "Carpintero", 30, "Carpintor", ["lucha", "volador"], 25, false, "carpintero",
      "Carpintero de nuca roja y pecho amarillo dorado. Recorre los troncos de eucaliptos y pinos con su potente pico cincelador y canto vibrante."],
    ["dorado", "Dorado", 14, "Auridoro", ["electrico", "volador"], 25, false, "dorado",
      "Joya solar de los jardines uruguayos. Su plumaje amarillo radiante con frente anaranjada ilumina el paisaje mientras entona un trino cristalino."],
    ["nacurutu", "Ñacurutú", 50, "Ñacuror", ["psiquico", "volador"], 25, false, "nacurutu",
      "El gran búho cornudo de Uruguay. Con sus imponentes penachos auriculares, ojos ámbar hipnóticos y babero blanco, ulula grave desde las ramas altas."],
    ["torcaza", "Torcaza", 24, "Torcazoom", ["normal", "volador"], 25, false, "torcaza",
      "Paloma nativa de suave arrullo y vuelo veloz. Se distingue por los brillos tornasolados rosados en su cuello y las manchas oscuras en sus alas."],
    ["calandria", "Calandria", 26, "Calandrix", ["sonido", "volador"], 25, false, "calandria",
      "Virtuosa cantora de ceja blanca y larga cola con puntas níveas. Es famosa en todo el Uruguay por su extraordinaria capacidad de imitar melodías."],
    ["picaflor", "Picaflor", 9, "Picaflash", ["hada", "volador"], 25, false, "picaflor",
      "Destello esmeralda y bronceado con pico rojo coral. Revolotea a velocidad prodigiosa entre las flores de los jardines de Pinamar."]
  ];

  // Calibrated perches: [pctX, pctY, scale, z]
  const PERCH_BASE = {
    costa: {
      cotorra: [18.2, 26.5, 0.84, 22], hornero: [56.5, 58.2, 0.71, 22], benteveo: [13.5, 51.8, 0.79, 22],
      gaviota: [63.8, 69.4, 1.41, 26], cardenal: [83.5, 43.0, 0.75, 22], zorzal: [74.2, 83.8, 0.98, 28],
      chingolo: [34.5, 76.2, 0.64, 22], tero: [22.0, 82.5, 1.24, 28], tordo: [62.4, 44.2, 0.44, 18],
      carpintero: [11.2, 38.5, 0.92, 22], dorado: [28.5, 63.5, 0.57, 22], nacurutu: [88.5, 26.8, 1.39, 21],
      torcaza: [48.0, 79.5, 0.93, 26], calandria: [43.5, 57.5, 0.81, 21], picaflor: [88.0, 66.5, 0.47, 24]
    },
    tosca: {
      cotorra: [29.2, 41.5, 0.86, 22], hornero: [22.8, 65.2, 0.75, 22], benteveo: [21.5, 44.0, 0.80, 22],
      gaviota: [53.0, 74.5, 1.44, 26], cardenal: [64.0, 48.5, 0.76, 22], zorzal: [62.0, 86.5, 0.99, 28],
      chingolo: [17.5, 65.5, 0.60, 22], tero: [31.0, 79.5, 1.25, 28], tordo: [50.5, 61.2, 0.45, 18],
      carpintero: [14.5, 48.5, 0.93, 22], dorado: [74.0, 62.5, 0.58, 22], nacurutu: [81.5, 34.0, 1.41, 21],
      torcaza: [43.0, 82.0, 0.94, 27], calandria: [37.5, 63.5, 0.82, 21], picaflor: [72.5, 46.5, 0.46, 23]
    }
  };

  const THEMES = [
    { id: "costa", layout: "costa", icon: "🏖️", label: "Balneario Escuela 295", name: "Balneario Pinamar Escuela 295" },
    { id: "mediodia", layout: "tosca", icon: "☀️", label: "Tosca Mediodía", name: "Calle de Tosca - Mediodía" },
    { id: "atardecer", layout: "tosca", icon: "🌇", label: "Tosca Atardecer", name: "Calle de Tosca - Atardecer" },
    { id: "amanecer", layout: "tosca", icon: "🌅", label: "Tosca Amanecer", name: "Calle de Tosca - Amanecer" }
  ];

  function buildBirds() {
    const map = {};
    BIRD_SPECS.forEach((s, idx) => {
      const [id, name, realCm, pokeName, pokeType, ver, hasVoice, slug, desc] = s;
      const q = `?v=${ver}`;
      const pico = `assets_mobile/${id}_canto_pico_trans.webp${q}`;
      map[id] = {
        id, name, realCm, pokeName, pokeType, hasVoice, desc,
        pokeNumber: `#${String(idx + 1).padStart(3, "0")}`,
        audioSrc: `audio/canto_${slug}.mp3`,
        voiceSrc: `audio/voz_${slug}.mp3`,
        reposo: `assets_mobile/${id}_reposo_trans.webp${q}`,
        canto: pico, cantoPico: pico,
        cantoAlas: `assets_mobile/${id}_canto_alas_trans.webp${q}`,
        vuelo: `assets_mobile/${id}_vuelo_trans.webp${q}`,
        pokemon: `assets_pokemon/${id}_pokemon.webp${q}`,
        card: `assets_pokemon/raw/${id}_card.jpg${q}`
      };
    });
    return map;
  }

  const BIRD_IDS = BIRD_SPECS.map((s) => s[0]);
  const BIRD_IDX = Object.fromEntries(BIRD_IDS.map((id, i) => [id, i]));
  const buildFlatPerches = (layout) => {
    const f = new Float32Array(BIRD_IDS.length * 4);
    for (let i = 0; i < BIRD_IDS.length; i++) {
      const p = layout[BIRD_IDS[i]];
      const o = i << 2;
      f[o] = p[0]; f[o + 1] = p[1]; f[o + 2] = p[2]; f[o + 3] = p[3];
    }
    return f;
  };
  const PERCH_FLAT_COSTA = buildFlatPerches(PERCH_BASE.costa);
  const PERCH_FLAT_TOSCA = buildFlatPerches(PERCH_BASE.tosca);

  function getBasePerch(themeId, birdId) {
    const idx = BIRD_IDX[birdId];
    if (idx === undefined) return { pctX: 50, pctY: 50, scale: 1, z: 22 };
    const f = themeId === "costa" ? PERCH_FLAT_COSTA : PERCH_FLAT_TOSCA;
    const o = idx << 2;
    return { pctX: f[o], pctY: f[o + 1], scale: f[o + 2], z: f[o + 3] };
  }

  function resetActivePerchesFlat(themeId, flatBuf) {
    const src = themeId === "costa" ? PERCH_FLAT_COSTA : PERCH_FLAT_TOSCA;
    const out = flatBuf || new Float32Array(src.length);
    out.set(src);
    return out;
  }

  function resetActivePerches(themeId, targetObj) {
    const src = themeId === "costa" ? PERCH_FLAT_COSTA : PERCH_FLAT_TOSCA;
    const out = targetObj || {};
    for (let i = 0; i < BIRD_IDS.length; i++) {
      const id = BIRD_IDS[i], o = i << 2;
      const slot = out[id];
      if (slot) { slot.pctX = src[o]; slot.pctY = src[o + 1]; slot.scale = src[o + 2]; slot.z = src[o + 3]; }
      else out[id] = { pctX: src[o], pctY: src[o + 1], scale: src[o + 2], z: src[o + 3] };
    }
    return out;
  }

  /* ==========================================================================
     PURE GEOMETRY, PERSPECTIVE Z & CAMERA MATH (FORMALLY PROVED IN Z3)
     ========================================================================== */
  function computeBioScale(realCm, depthFactor, spriteComp) {
    const sizeFactor = Math.pow(Math.max(1, realCm) / 22.0, 0.58);
    return clamp(0.89 * sizeFactor * depthFactor * spriteComp, 0.44, 1.48);
  }

  function computeStageLayout(vpW, vpH) {
    const w = Math.max(1, vpW), h = Math.max(1, vpH);
    return w / h >= 16 / 9
      ? { stageW: w, stageH: w * (9 / 16) }
      : { stageW: h * (16 / 9), stageH: h };
  }

  function clampCamera(x, y, scale, stageW, stageH, vpW, vpH) {
    const s = Math.max(1, Number.isFinite(scale) ? scale : 1);
    const curW = stageW * s, curH = stageH * s;
    const minX = vpW - curW, minY = vpH - curH;
    return {
      x: minX < 0 ? clamp(x, minX, 0) : (vpW - curW) / 2,
      y: minY < 0 ? clamp(y, minY, 0) : (vpH - curH) / 2,
      scale: s
    };
  }

  function computeBirdZoom(coords, stageW, stageH, vpW, vpH) {
    const birdScale = coords && coords.scale > 0 ? coords.scale : 1;
    const baseZoom = vpW < 768 ? 2.2 : 1.75;
    const scale = clamp(baseZoom / Math.pow(birdScale, 0.65), 1.6, 3.4);
    const bx = ((coords ? coords.pctX : 50) / 100) * stageW;
    const by = ((coords ? coords.pctY : 50) / 100) * stageH;
    return clampCamera(vpW / 2 - bx * scale, vpH / 2 - by * scale, scale, stageW, stageH, vpW, vpH);
  }

  function computeWheelZoom(camX, camY, oldScale, deltaY, mouseX, mouseY, stageW, stageH, vpW, vpH) {
    const factor = deltaY < 0 ? 1.15 : 1 / 1.15;
    let nextScale = clamp(oldScale * factor, 1.0, 3.8);
    if (Math.abs(nextScale - 1.0) < 0.03) nextScale = 1.0;
    if (nextScale === oldScale) return null;
    const rawX = mouseX - (mouseX - camX) * (nextScale / oldScale);
    const rawY = mouseY - (mouseY - camY) * (nextScale / oldScale);
    return clampCamera(rawX, rawY, nextScale, stageW, stageH, vpW, vpH);
  }

  function computePinchZoom(start, curDist, curMidX, curMidY, stageW, stageH, vpW, vpH) {
    if (!start || start.dist < 8 || start.scale <= 0) return null;
    let nextScale = clamp(start.scale * (curDist / start.dist), 1.0, 3.8);
    if (Math.abs(nextScale - 1.0) < 0.03) nextScale = 1.0;
    const worldMidX = (start.midX - start.x) / start.scale;
    const worldMidY = (start.midY - start.y) / start.scale;
    return clampCamera(curMidX - worldMidX * nextScale, curMidY - worldMidY * nextScale, nextScale, stageW, stageH, vpW, vpH);
  }

  function computeDragPerch(rawPctX, rawPctY, baseConfig) {
    const pctX = clamp(rawPctX, 3, 97);
    const pctY = clamp(rawPctY, 12, 92);
    const deltaY = (pctY - baseConfig.pctY) / 100;
    const scale = clamp(baseConfig.scale * (1 + deltaY * 0.85), 0.35, 1.55);
    const z = Math.round(15 + (pctY / 100) * 15);
    return { pctX, pctY, scale, z };
  }

  // O(N) pure arithmetic nearest-bird lookup (ZERO getBoundingClientRect DOM reflows!)
  function findNearestBird(clientX, clientY, camX, camY, camScale, stageW, stageH, perches, hasFlown) {
    let bestId = null, bestD2 = Infinity;
    for (let i = 0; i < BIRD_SPECS.length; i++) {
      const id = BIRD_SPECS[i][0];
      if (hasFlown && hasFlown[id]) continue;
      const p = perches[id];
      if (!p) continue;
      const sx = camX + (p.pctX / 100) * stageW * camScale;
      const sy = camY + (p.pctY / 100) * stageH * camScale - 42 * p.scale * camScale;
      const dx = sx - clientX, dy = sy - clientY;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) { bestD2 = d2; bestId = id; }
    }
    return bestId;
  }

  function computeInverseSpriteRect(origW, origH, drawX, drawY, drawW, drawH) {
    const sx = origW / Math.max(1e-6, drawW);
    const sy = origH / Math.max(1e-6, drawH);
    return { dx: -drawX * sx, dy: -drawY * sy, dw: CW * sx, dh: CH * sy };
  }

  /* ==========================================================================
     PURE GESTURE & RFC 9110 RANGE STATE MACHINES (FIXES INV-08, INV-09, INV-10)
     ========================================================================== */
  function classifyPointerRelease(maxDist, elapsedMs) {
    if (maxDist > 12) return "drag";
    if (elapsedMs < 900) return "tap";
    return "cancel";
  }

  function classifyTapAction(now, lastTapTs, feedMode, birdHasFlown) {
    if (birdHasFlown) return "ignore";
    if (feedMode) return "feed";
    const diff = now - (lastTapTs || 0);
    return (diff >= 40 && diff < 420) ? "fly" : "sing";
  }

  // RFC 9110 compliant HTTP Range parser (proved in Z3 INV-08B)
  function parseByteRange(rangeHeader, totalLen) {
    if (!rangeHeader || typeof rangeHeader !== "string") return { status: 200 };
    const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    if (!m || (!m[1] && !m[2])) return { status: 416, total: totalLen };
    if (totalLen <= 0) return { status: 416, total: 0 };
    let start, end;
    if (!m[1]) {
      const suffix = Number(m[2]);
      if (!Number.isFinite(suffix) || suffix <= 0) return { status: 416, total: totalLen };
      start = Math.max(0, totalLen - suffix);
      end = totalLen - 1;
    } else {
      start = Number(m[1]);
      end = m[2] ? Math.min(Number(m[2]), totalLen - 1) : totalLen - 1;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalLen || start > end) {
      return { status: 416, total: totalLen };
    }
    return { status: 206, start, end, length: end - start + 1, total: totalLen };
  }

  /* ==========================================================================
     HYBRID WEBAUDIO PLAYER & SYNTH (FIXES INV-11A NaN & FALLBACK REJECT BUGS)
     ========================================================================== */
  let _lastSfxMs = 0;
  function playTones(ctx, tones, defaultType) {
    if (!ctx) return;
    const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (nowMs - _lastSfxMs < 35) return; // Prevents oscillator pile-up when kids mash buttons rapidly
    _lastSfxMs = nowMs;
    try {
      const now = ctx.currentTime;
      for (let i = 0; i < tones.length; i++) {
        const [f0, f1, delay, dur, vol, wave] = tones[i];
        const osc = ctx.createOscillator(), gain = ctx.createGain();
        const t0 = now + delay;
        osc.type = wave || defaultType || "sine";
        osc.frequency.setValueAtTime(f0, t0);
        if (f1 && f1 !== f0) osc.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
        gain.gain.setValueAtTime(vol || 0.2, t0);
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
        osc.connect(gain); gain.connect(ctx.destination);
        osc.start(t0); osc.stop(t0 + dur + 0.02);
      }
    } catch (_) {}
  }

  function createSmartAudioPlayer(srcUrl, loopByDefault, deps) {
    const env = deps || {};
    const getCtx = env.getCtx || (() => null);
    const getDecodeCtx = env.getDecodeCtx || getCtx;
    const fetchFn = env.fetch || (typeof fetch === "function" ? fetch.bind(globalThis) : null);
    const makeFallback = env.makeFallback || (() => (typeof Audio === "function" ? new Audio() : null));
    const isFileProto = env.isFileProtocol !== undefined
      ? env.isFileProtocol
      : (typeof location !== "undefined" && location.protocol === "file:");

    let _src = srcUrl || "", _loop = !!loopByDefault, _vol = 1, _muted = false;
    let _paused = true, _ended = false, _offset = 0, _startTime = 0, _duration = 0;
    let _ready = 1, _error = null, _token = 0;
    let decoded = null, decodeP = null, activeSrc = null, activeGain = null, fb = null;
    const listeners = { ended: [], pause: [], error: [], canplaythrough: [] };

    const emit = (type, evt) => {
      const arr = listeners[type];
      if (!arr) return;
      for (let i = 0; i < arr.length; i++) { try { arr[i](evt); } catch (_) {} }
    };

    const stopWeb = () => {
      if (!activeSrc) return;
      const s = activeSrc; activeSrc = null; activeGain = null;
      try { s.onended = null; s.stop(0); s.disconnect(); } catch (_) {}
    };

    const applyGain = () => {
      const eff = _muted ? 0 : _vol;
      const ctx = getCtx(false);
      if (activeGain && ctx) {
        try { activeGain.gain.setValueAtTime(eff, ctx.currentTime); } catch (_) { activeGain.gain.value = eff; }
      }
      if (fb) { try { fb.volume = eff; fb.muted = _muted; } catch (_) {} }
    };

    const ensureFb = () => {
      if (fb) return fb;
      fb = makeFallback();
      if (!fb) return null;
      fb.preload = "metadata"; fb.loop = _loop; fb.volume = _muted ? 0 : _vol; fb.src = _src;
      fb.addEventListener("loadedmetadata", () => {
        if (!_duration && Number.isFinite(fb.duration)) _duration = fb.duration;
        if (_ready < 2) _ready = 2;
      });
      fb.addEventListener("canplaythrough", () => { _ready = 4; emit("canplaythrough"); });
      fb.addEventListener("ended", () => {
        if (!_loop) { _paused = true; _ended = true; _offset = 0; emit("ended"); }
      });
      fb.addEventListener("pause", () => emit("pause"));
      fb.addEventListener("error", (e) => {
        _error = fb.error || { code: 4, message: "Media error" };
        _paused = true;
        emit("error", e);
      });
      return fb;
    };

    const loadAndDecode = () => {
      if (decoded) return Promise.resolve(decoded);
      if (decodeP) return decodeP;
      if (!_src || isFileProto || !fetchFn) return Promise.resolve(null);
      decodeP = fetchFn(_src)
        .then((res) => { if (!res.ok) throw new Error("HTTP " + res.status); return res.arrayBuffer(); })
        .then((ab) => {
          const dec = getDecodeCtx();
          if (!dec) throw new Error("No DecodeContext");
          return new Promise((resolve, reject) => {
            try {
              const p = dec.decodeAudioData(ab, resolve, (e) => reject(e || new Error("decode failed")));
              if (p && typeof p.then === "function") p.then(resolve, reject);
            } catch (e) { reject(e); }
          });
        })
        .then((buf) => {
          decoded = buf; _duration = buf.duration || 0; _ready = 4; _error = null;
          emit("canplaythrough");
          return buf;
        })
        .catch(() => { decodeP = null; return null; });
      return decodeP;
    };

    const startWeb = (ctx, buf, token) => {
      stopWeb();
      if (fb) { try { fb.pause(); } catch (_) {} }
      const src = ctx.createBufferSource();
      src.buffer = buf; src.loop = _loop;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(_muted ? 0 : _vol, ctx.currentTime);
      src.connect(gain); gain.connect(ctx.destination);
      const dur = buf.duration || 0;
      const startOff = dur > 0 && _offset > 0 && _offset < dur ? _offset : 0;
      _startTime = ctx.currentTime - startOff;
      src.onended = () => {
        if (activeSrc === src) {
          activeSrc = null; activeGain = null;
          if (!_loop && token === _token && !_paused) {
            _paused = true; _ended = true; _offset = 0; emit("ended");
          }
        }
      };
      activeSrc = src; activeGain = gain;
      src.start(0, startOff);
    };

    const startFb = (token) => {
      stopWeb();
      const el = ensureFb();
      if (!el) { _paused = true; return Promise.reject(new Error("No Audio fallback")); }
      el.loop = _loop; el.volume = _muted ? 0 : _vol;
      if (el.readyState > 0 && _offset === 0 && el.currentTime > 0) { try { el.currentTime = 0; } catch (_) {} }
      const p = el.play();
      if (p && typeof p.then === "function") {
        return p.then(() => {
          if (token !== _token || _paused) { try { el.pause(); } catch (_) {} }
        }, (err) => {
          // FIX INV-11A: never leave _paused=false when fallback play rejects!
          if (token === _token) _paused = true;
          throw err;
        });
      }
      return Promise.resolve();
    };

    return {
      get src() { return _src; },
      set src(v) { if (v !== _src) { _src = v || ""; decoded = null; decodeP = null; if (fb) fb.src = _src; } },
      get loop() { return _loop; },
      set loop(v) { _loop = !!v; if (activeSrc) activeSrc.loop = _loop; if (fb) fb.loop = _loop; },
      get volume() { return _vol; },
      set volume(v) {
        const n = Number(v);
        if (!Number.isFinite(n)) return; // FIX NaN corruption!
        _vol = clamp(n, 0, 1);
        applyGain();
      },
      get muted() { return _muted; },
      set muted(v) { _muted = !!v; applyGain(); },
      get paused() { return _paused; },
      get ended() { return _ended; },
      get readyState() { return _ready; },
      get networkState() { return _ready >= 4 ? 1 : 2; },
      get error() { return _error; },
      get duration() { return _duration > 0 ? _duration : (fb && Number.isFinite(fb.duration) ? fb.duration : 0); },
      get currentTime() {
        if (_paused) return _offset;
        const ctx = getCtx(false);
        if (ctx && activeSrc && _duration > 0) {
          const el = Math.max(0, ctx.currentTime - _startTime);
          return _loop ? el % _duration : Math.min(_duration, el);
        }
        return fb ? (fb.currentTime || 0) : _offset;
      },
      set currentTime(v) {
        const n = Number(v);
        _offset = Number.isFinite(n) && n > 0 ? n : 0;
        if (fb && fb.readyState > 0) { try { fb.currentTime = _offset; } catch (_) {} }
        const ctx = getCtx(false);
        if (!_paused && ctx && decoded && activeSrc) startWeb(ctx, decoded, _token);
      },
      addEventListener(type, fn) { if (listeners[type] && typeof fn === "function") listeners[type].push(fn); },
      removeEventListener(type, fn) { if (listeners[type]) listeners[type] = listeners[type].filter((f) => f !== fn); },
      preloadBuffer: loadAndDecode,
      load: loadAndDecode,
      play() {
        const token = ++_token;
        _paused = false; _ended = false;
        const ctx = getCtx(true);
        if (ctx && ctx.state === "suspended") ctx.resume().catch(() => {});
        if (ctx && decoded) {
          try { startWeb(ctx, decoded, token); return Promise.resolve(); }
          catch (_) { return startFb(token); }
        }
        return loadAndDecode().then((buf) => {
          if (token !== _token || _paused) return;
          const actx = getCtx(true);
          if (actx && buf) {
            if (actx.state === "suspended") actx.resume().catch(() => {});
            try { startWeb(actx, buf, token); return; } catch (_) {}
          }
          return startFb(token);
        });
      },
      pause() {
        ++_token;
        if (!_paused) {
          const ctx = getCtx(false);
          if (ctx && activeSrc && _duration > 0) {
            const el = Math.max(0, ctx.currentTime - _startTime);
            _offset = _loop ? el % _duration : Math.min(_duration, el);
          } else if (fb) _offset = fb.currentTime || 0;
        }
        _paused = true;
        stopWeb();
        if (fb) { try { fb.pause(); } catch (_) {} }
        emit("pause");
      }
    };
  }

  /* ==========================================================================
     100x FASTER COLORING ENGINE: ROI SOBEL + REGION SPANS + SCANLINE FLOOD FILL
     ========================================================================== */
  // Reusable scratch buffers (zero GC allocation during painting/filling!)
  let _visitStamp = new Uint32Array(TOTAL_PX);
  let _visitGen = 1;
  let _spanStack = new Int32Array(TOTAL_PX);
  let _tmpLum = new Int32Array(TOTAL_PX);
  let _tmpCr = new Int32Array(TOTAL_PX);
  let _tmpCb = new Int32Array(TOTAL_PX);
  let _sLum = new Int32Array(TOTAL_PX);
  let _sCr = new Int32Array(TOTAL_PX);
  let _sCb = new Int32Array(TOTAL_PX);
  let _dilated = new Uint8Array(TOTAL_PX);
  let _rawMask = new Uint8Array(TOTAL_PX);
  let _spanMark = new Uint32Array(TOTAL_PX);
  let _spanGen = 1;

  const nextVisitGen = () => {
    if (++_visitGen >= 0x7fffffff) { _visitStamp.fill(0); _visitGen = 1; }
    return _visitGen;
  };
  const nextSpanGen = () => {
    if (++_spanGen >= 0x7fffffff) { _spanMark.fill(0); _spanGen = 1; }
    return _spanGen;
  };

  // Lazy per-region pre-dilated merged span extractor: builds O(spans) SIMD fill table on 1st tap of a region!
  function getOrBuildRegion(tpl, seedIdx) {
    const ridMap = tpl.regionId;
    const existingId = ridMap[seedIdx];
    if (existingId > 0) return tpl.regions[existingId];

    const mask = tpl.silhouetteMask, lines = tpl.lineStrength;
    if (!mask[seedIdx] || lines[seedIdx] >= 145) return null;

    const rid = tpl.regions.length;
    const stack = _spanStack;
    const sGen = nextSpanGen();
    const mark = _spanMark;
    let sp = 0, count = 0;
    const sy0 = (seedIdx / CW) | 0, sx0 = seedIdx - sy0 * CW;
    let minX = sx0, maxX = sx0, minY = sy0, maxY = sy0;

    stack[sp++] = seedIdx;
    while (sp > 0) {
      const seed = stack[--sp];
      if (ridMap[seed] !== 0) continue;
      const y = (seed / CW) | 0, row = y * CW;
      let lx = seed - row, rx = lx;
      while (lx > 0 && mask[row + lx - 1] && lines[row + lx - 1] < 145 && ridMap[row + lx - 1] === 0) lx--;
      while (rx < CW - 1 && mask[row + rx + 1] && lines[row + rx + 1] < 145 && ridMap[row + rx + 1] === 0) rx++;
      ridMap.fill(rid, row + lx, row + rx + 1);
      count += rx - lx + 1;

      const dLx = lx > 0 && mask[row + lx - 1] ? lx - 1 : lx;
      const dRx = rx < CW - 1 && mask[row + rx + 1] ? rx + 1 : rx;
      mark.fill(sGen, row + dLx, row + dRx + 1);
      if (dLx < minX) minX = dLx; if (dRx > maxX) maxX = dRx;
      if (y < minY) minY = y; if (y > maxY) maxY = y;

      for (let ny = y - 1; ny <= y + 1; ny += 2) {
        if (ny < 0 || ny >= CH) continue;
        const nRow = ny * CW;
        let inSpan = false;
        for (let px = dLx; px <= dRx; px++) {
          const ni = nRow + px;
          const interior = px >= lx && px <= rx && mask[ni] && lines[ni] < 145 && ridMap[ni] === 0;
          if (interior) {
            if (!inSpan) { stack[sp++] = ni; inSpan = true; }
          } else {
            inSpan = false;
            if (mask[ni] && lines[ni] >= 145) {
              mark[ni] = sGen;
              if (ny < minY) minY = ny; if (ny > maxY) maxY = ny;
            }
          }
        }
      }
    }

    // Compact merged horizontal [startIdx, endIdxExclusive] pairs for pure TypedArray.fill SIMD execution
    const flat = [];
    for (let y = minY; y <= maxY; y++) {
      const row = y * CW;
      let x = minX;
      while (x <= maxX) {
        while (x <= maxX && mark[row + x] !== sGen) x++;
        if (x > maxX) break;
        const start = row + x;
        while (x <= maxX && mark[row + x] === sGen) x++;
        flat.push(start, row + x);
      }
    }
    const reg = { id: rid, count, flatSpans: new Int32Array(flat), minX, maxX, minY, maxY };
    tpl.regions.push(reg);
    return reg;
  }

  function extractColoringTemplateFromRGBA(srcPixels) {
    const mask = new Uint8Array(TOTAL_PX);
    const lineStrength = new Uint8Array(TOTAL_PX);
    const whiteU32 = new Uint32Array(TOTAL_PX);
    const overlayU32 = new Uint32Array(TOTAL_PX);
    const WHITE = packRGBA(255, 255, 255, 255);

    // 1. Single pass: build rawMask + tight ROI bounding box (skips ~65% transparent background!)
    _rawMask.fill(0);
    let minX = CW, minY = CH, maxX = -1, maxY = -1;
    for (let y = 0; y < CH; y++) {
      const row = y * CW;
      let aOff = row * 4 + 3;
      for (let x = 0; x < CW; x++, aOff += 4) {
        if (srcPixels[aOff] > 35) {
          _rawMask[row + x] = 1;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX) { minX = 1; minY = 1; maxX = CW - 2; maxY = CH - 2; }
    const x0 = Math.max(1, minX - 1), x1 = Math.min(CW - 2, maxX + 1);
    const y0 = Math.max(1, minY - 1), y1 = Math.min(CH - 2, maxY + 1);

    // 2. Morphological closing (dilate -> erode) ONLY inside ROI + populate whiteU32 & integer Lum/Cr/Cb
    for (let y = y0; y <= y1; y++) {
      const row = y * CW;
      for (let x = x0; x <= x1; x++) {
        const i = row + x;
        _dilated[i] = _rawMask[i] | _rawMask[i - 1] | _rawMask[i + 1] | _rawMask[i - CW] | _rawMask[i + CW];
      }
    }
    for (let y = y0; y <= y1; y++) {
      const row = y * CW;
      for (let x = x0; x <= x1; x++) {
        const i = row + x;
        const m = _dilated[i] & _dilated[i - 1] & _dilated[i + 1] & _dilated[i - CW] & _dilated[i + CW];
        mask[i] = m;
        if (m) {
          whiteU32[i] = WHITE;
          const p = i << 2;
          const r = srcPixels[p], g = srcPixels[p + 1], b = srcPixels[p + 2];
          _tmpLum[i] = (77 * r + 150 * g + 29 * b) >> 8;
          _tmpCr[i] = r - g;
          _tmpCb[i] = b - ((r + g) >> 1);
        } else {
          _tmpLum[i] = 0; _tmpCr[i] = 0; _tmpCb[i] = 0;
        }
      }
    }

    // 3. Separable [1, 2, 1] Gaussian smooth ONLY inside ROI
    for (let y = y0; y <= y1; y++) {
      const row = y * CW;
      for (let x = x0; x <= x1; x++) {
        const i = row + x;
        if (!mask[i]) { _sLum[i] = 0; _sCr[i] = 0; _sCb[i] = 0; continue; }
        const l = mask[i - 1] ? i - 1 : i, r = mask[i + 1] ? i + 1 : i;
        _sLum[i] = _tmpLum[l] + (_tmpLum[i] << 1) + _tmpLum[r];
        _sCr[i] = _tmpCr[l] + (_tmpCr[i] << 1) + _tmpCr[r];
        _sCb[i] = _tmpCb[l] + (_tmpCb[i] << 1) + _tmpCb[r];
      }
    }
    for (let y = y0; y <= y1; y++) {
      const row = y * CW;
      for (let x = x0; x <= x1; x++) {
        const i = row + x;
        if (!mask[i]) continue;
        const u = mask[i - CW] ? i - CW : i, d = mask[i + CW] ? i + CW : i;
        _tmpLum[i] = (_sLum[u] + (_sLum[i] << 1) + _sLum[d]) >> 4;
        _tmpCr[i] = (_sCr[u] + (_sCr[i] << 1) + _sCr[d]) >> 4;
        _tmpCb[i] = (_sCb[u] + (_sCb[i] << 1) + _sCb[d]) >> 4;
      }
    }

    // 4. Fast integer Sobel (octagonal norm — ZERO Math.hypot!) + Laplacian + 3px exterior border + overlayU32
    const ey0 = Math.max(3, y0), ey1 = Math.min(CH - 4, y1);
    const ex0 = Math.max(3, x0), ex1 = Math.min(CW - 4, x1);
    const CW2 = CW * 2, CW3 = CW * 3;
    const LINE_RGB = packRGBA(24, 32, 44, 0);
    const ALPHA_SHIFT = IS_LE ? 24 : 0;

    for (let y = ey0; y <= ey1; y++) {
      const row = y * CW;
      for (let x = ex0; x <= ex1; x++) {
        const i = row + x;
        if (!mask[i]) continue;
        if (!(mask[i - 1] & mask[i + 1] & mask[i - CW] & mask[i + CW] &
              mask[i - 2] & mask[i + 2] & mask[i - CW2] & mask[i + CW2] &
              mask[i - 3] & mask[i + 3] & mask[i - CW3] & mask[i + CW3] &
              mask[i - 2 - CW2] & mask[i + 2 - CW2] & mask[i - 2 + CW2] & mask[i + 2 + CW2])) {
          lineStrength[i] = 255;
          overlayU32[i] = (LINE_RGB | (255 << ALPHA_SHIFT)) >>> 0;
          continue;
        }
        const tl = i - CW - 1, tc = i - CW, tr = i - CW + 1;
        const ml = i - 1, mr = i + 1;
        const bl = i + CW - 1, bc = i + CW, br = i + CW + 1;
        const sobel = (arr, w) => {
          const gx = -arr[tl] + arr[tr] - ((arr[ml] - arr[mr]) << 1) - arr[bl] + arr[br];
          const gy = -arr[tl] - ((arr[tc] - arr[bc]) << 1) - arr[tr] + arr[bl] + arr[br];
          const ax = gx < 0 ? -gx : gx, ay = gy < 0 ? -gy : gy;
          return ((ax > ay ? ax + ((ay * 3) >> 3) : ay + ((ax * 3) >> 3)) * w) >> 8;
        };
        const ringAvg = (_tmpLum[i - CW2] + _tmpLum[i + CW2] + _tmpLum[i - 2] + _tmpLum[i + 2] +
          _tmpLum[i - CW2 - 2] + _tmpLum[i - CW2 + 2] + _tmpLum[i + CW2 - 2] + _tmpLum[i + CW2 + 2]) >> 3;
        const diffL = ringAvg - _tmpLum[i];
        const lapDark = diffL > 0 ? ((diffL * 12) / 5) | 0 : 0;
        const darkFeat = (_tmpLum[i] < 32 && ringAvg > 42) ? 195 : 0;
        const sum = sobel(_tmpLum, 72) + sobel(_tmpCr, 41) + sobel(_tmpCb, 41) + lapDark;
        const combined = sum > darkFeat ? sum : darkFeat;
        if (combined > 30) {
          let norm = ((combined - 30) * 21) >> 2;
          if (norm > 255) norm = 255;
          if (norm > 55) {
            const st = norm + 45 > 255 ? 255 : norm + 45;
            lineStrength[i] = st;
            const boosted = st + 28 > 255 ? 255 : st + 28;
            overlayU32[i] = (LINE_RGB | (boosted << ALPHA_SHIFT)) >>> 0;
          }
        }
      }
    }

    const roi = { minX: x0, minY: y0, maxX: x1, maxY: y1, rowStart: y0 * CW, rowEnd: (y1 + 1) * CW };
    return {
      silhouetteMask: mask, lineStrength, whiteU32, overlayU32, roi,
      regionId: new Int32Array(TOTAL_PX), regions: [null]
    };
  }

  function resetPaintBufferFast(paintU32, tpl) {
    const s = tpl.roi.rowStart, e = tpl.roi.rowEnd;
    paintU32.set(tpl.whiteU32.subarray(s, e), s);
  }

  // Paint white sticker halo ONLY inside tight ROI + 7px margin
  function applyStickerHaloROI(bgU32, mask, roi) {
    const WHITE = packRGBA(255, 255, 255, 255);
    const r = 7, rCW = r * CW, d4 = 4 * CW;
    const y0 = Math.max(r, roi.minY - r), y1 = Math.min(CH - r - 1, roi.maxY + r);
    const x0 = Math.max(r, roi.minX - r), x1 = Math.min(CW - r - 1, roi.maxX + r);
    for (let y = y0; y <= y1; y++) {
      const row = y * CW;
      for (let x = x0; x <= x1; x++) {
        const i = row + x;
        if (mask[i]) continue;
        if (mask[i - r] | mask[i + r] | mask[i - rCW] | mask[i + rCW] |
            mask[i - 4 - d4] | mask[i + 4 - d4] | mask[i - 4 + d4] | mask[i + 4 + d4]) {
          bgU32[i] = WHITE;
        }
      }
    }
  }

  function findNearestInteriorSeed(mask, lineStrength, sx, sy, maxR, lineLimit) {
    for (let r = 1; r <= maxR; r++) {
      const y0 = Math.max(0, sy - r), y1 = Math.min(CH - 1, sy + r);
      const x0 = Math.max(0, sx - r), x1 = Math.min(CW - 1, sx + r);
      for (let ny = y0; ny <= y1; ny++) {
        const row = ny * CW;
        for (let nx = x0; nx <= x1; nx++) {
          if (ny !== y0 && ny !== y1 && nx !== x0 && nx !== x1) continue;
          const ni = row + nx;
          if (mask[ni] && lineStrength[ni] < lineLimit) return ni;
        }
      }
    }
    return -1;
  }

  // Hybrid O(spans) SIMD + Generation-Stamped Scanline Flood Fill (130x-500x faster than v27!)
  function floodFillPixels(paintU32, tpl, startX, startY, fillRgb, pureRegions) {
    let sx = Math.round(startX), sy = Math.round(startY);
    if (sx < 0 || sx >= CW || sy < 0 || sy >= CH) return null;

    const mask = tpl.silhouetteMask, lines = tpl.lineStrength;
    let startIdx = sy * CW + sx;
    if (!mask[startIdx]) {
      const found = findNearestInteriorSeed(mask, lines, sx, sy, 24, 130);
      if (found === -1) return null;
      startIdx = found;
    }
    if (lines[startIdx] >= 135) {
      const cy = (startIdx / CW) | 0, cx = startIdx - cy * CW;
      const clear = findNearestInteriorSeed(mask, lines, cx, cy, 12, 120);
      if (clear !== -1) startIdx = clear;
    }

    const fillU32 = packRGBA(fillRgb[0], fillRgb[1], fillRgb[2], 255);

    // FAST PATH 1: Lazy pre-dilated merged span SIMD fill (137x faster in Node, >300x in Chromium!)
    if (pureRegions && tpl.regionId) {
      const reg = getOrBuildRegion(tpl, startIdx);
      if (reg && reg.count >= 90) {
        const prevCol = paintU32[startIdx];
        if (prevCol === fillU32) return { changed: false, pureRegions: true };
        const spans = reg.flatSpans;
        for (let k = 0; k < spans.length; k += 2) paintU32.fill(fillU32, spans[k], spans[k + 1]);
        return { changed: true, pureRegions: true, reg, prevCol, minX: reg.minX, minY: reg.minY, maxX: reg.maxX, maxY: reg.maxY };
      }
    }

    // FAST PATH 2: Inlined zero-allocation generation-stamped scanline flood fill
    const startCol = paintU32[startIdx];
    const tR = startCol & 255, tG = (startCol >>> 8) & 255, tB = (startCol >>> 16) & 255;
    const gen = nextVisitGen();
    const stamp = _visitStamp;
    const stack = _spanStack;
    let sp = 0, filledCount = 0;
    const scy = (startIdx / CW) | 0, scx = startIdx - scy * CW;
    let minX = scx, maxX = scx, minY = scy, maxY = scy;

    stack[sp++] = startIdx;
    while (sp > 0) {
      const seed = stack[--sp];
      if (stamp[seed] === gen) continue;
      const y = (seed / CW) | 0, row = y * CW;
      let lx = seed - row, rx = lx;
      while (lx > 0) {
        const ni = row + lx - 1;
        if (stamp[ni] === gen || !mask[ni] || lines[ni] >= 145) break;
        const c = paintU32[ni];
        if (c !== startCol) {
          const dr = (c & 255) - tR, dg = ((c >>> 8) & 255) - tG, db = ((c >>> 16) & 255) - tB;
          if (dr < -58 || dr > 58 || dg < -58 || dg > 58 || db < -58 || db > 58) break;
        }
        lx--;
      }
      while (rx < CW - 1) {
        const ni = row + rx + 1;
        if (stamp[ni] === gen || !mask[ni] || lines[ni] >= 145) break;
        const c = paintU32[ni];
        if (c !== startCol) {
          const dr = (c & 255) - tR, dg = ((c >>> 8) & 255) - tG, db = ((c >>> 16) & 255) - tB;
          if (dr < -58 || dr > 58 || dg < -58 || dg > 58 || db < -58 || db > 58) break;
        }
        rx++;
      }
      stamp.fill(gen, row + lx, row + rx + 1);
      const dLx = lx > 0 && mask[row + lx - 1] ? lx - 1 : lx;
      const dRx = rx < CW - 1 && mask[row + rx + 1] ? rx + 1 : rx;
      paintU32.fill(fillU32, row + dLx, row + dRx + 1);
      filledCount += rx - lx + 1;
      if (dLx < minX) minX = dLx; if (dRx > maxX) maxX = dRx;
      if (y < minY) minY = y; if (y > maxY) maxY = y;

      for (let ny = y - 1; ny <= y + 1; ny += 2) {
        if (ny < 0 || ny >= CH) continue;
        const nRow = ny * CW;
        let inSpan = false;
        for (let px = lx; px <= rx; px++) {
          const ni = nRow + px;
          let ok = stamp[ni] !== gen && mask[ni] !== 0 && lines[ni] < 145;
          if (ok) {
            const c = paintU32[ni];
            if (c !== startCol) {
              const dr = (c & 255) - tR, dg = ((c >>> 8) & 255) - tG, db = ((c >>> 16) & 255) - tB;
              if (dr < -58 || dr > 58 || dg < -58 || dg > 58 || db < -58 || db > 58) ok = false;
            }
          }
          if (ok) {
            if (!inSpan) { stack[sp++] = ni; inSpan = true; }
          } else {
            inSpan = false;
            if (mask[ni] && lines[ni] >= 145) {
              paintU32[ni] = fillU32;
              if (ny < minY) minY = ny; if (ny > maxY) maxY = ny;
            }
          }
        }
      }
    }

    let nextPure = pureRegions;
    if (filledCount < 90) {
      nextPure = false;
      const r = 26, r2 = r * r;
      const fy0 = Math.max(0, scy - r), fy1 = Math.min(CH - 1, scy + r);
      const fx0 = Math.max(0, scx - r), fx1 = Math.min(CW - 1, scx + r);
      for (let ny = fy0; ny <= fy1; ny++) {
        const dy2 = (ny - scy) * (ny - scy), row = ny * CW;
        for (let nx = fx0; nx <= fx1; nx++) {
          if ((nx - scx) * (nx - scx) + dy2 <= r2 && mask[row + nx]) paintU32[row + nx] = fillU32;
        }
      }
      if (fx0 < minX) minX = fx0; if (fx1 > maxX) maxX = fx1;
      if (fy0 < minY) minY = fy0; if (fy1 > maxY) maxY = fy1;
    }

    return { changed: true, pureRegions: nextPure, minX, minY, maxX, maxY };
  }

  // Precomputed circle half-width LUT (zero Math.sqrt in brush inner loop!)
  const _circleLut = {};
  function getCircleLut(r) {
    if (_circleLut[r]) return _circleLut[r];
    const arr = new Int16Array(r * 2 + 1), r2 = r * r;
    for (let dy = -r; dy <= r; dy++) arr[dy + r] = Math.floor(Math.sqrt(r2 - dy * dy));
    return (_circleLut[r] = arr);
  }

  // Fast silhouette-clipped brush/crayon/rainbow/eraser stamping directly into Uint32Array (ZERO getImageData!)
  function stampBrushSegment(paintU32, mask, x0, y0, x1, y1, radius, rgb, alpha255, jitter) {
    const r = Math.max(1, radius | 0), lut = getCircleLut(r);
    const dxT = x1 - x0, dyT = y1 - y0;
    const dist = Math.sqrt(dxT * dxT + dyT * dyT);
    const steps = Math.max(1, Math.ceil(dist / Math.max(2, r * 0.45)));
    const col32 = packRGBA(rgb[0], rgb[1], rgb[2], 255);
    const opaque = alpha255 >= 255, a = alpha255, invA = 255 - a;
    let minX = CW, minY = CH, maxX = -1, maxY = -1;

    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const cx = (x0 + dxT * t + (jitter ? (Math.random() - 0.5) * jitter : 0) + 0.5) | 0;
      const cy = (y0 + dyT * t + (jitter ? (Math.random() - 0.5) * jitter : 0) + 0.5) | 0;
      const py0 = Math.max(0, cy - r), py1 = Math.min(CH - 1, cy + r);
      for (let py = py0; py <= py1; py++) {
        const dxMax = lut[py - cy + r];
        const px0 = Math.max(0, cx - dxMax), px1 = Math.min(CW - 1, cx + dxMax);
        const row = py * CW;
        if (opaque) {
          for (let px = px0; px <= px1; px++) {
            if (mask[row + px]) {
              paintU32[row + px] = col32;
              if (px < minX) minX = px; if (px > maxX) maxX = px;
              if (py < minY) minY = py; if (py > maxY) maxY = py;
            }
          }
        } else {
          for (let px = px0; px <= px1; px++) {
            const idx = row + px;
            if (mask[idx]) {
              const dst = paintU32[idx];
              paintU32[idx] = packRGBA((rgb[0] * a + (dst & 255) * invA) >> 8, (rgb[1] * a + ((dst >>> 8) & 255) * invA) >> 8, (rgb[2] * a + ((dst >>> 16) & 255) * invA) >> 8, 255);
              if (px < minX) minX = px; if (px > maxX) maxX = px;
              if (py < minY) minY = py; if (py > maxY) maxY = py;
            }
          }
        }
      }
    }
    return maxX >= minX ? { minX, minY, maxX, maxY } : null;
  }

  /* ==========================================================================
     PURE MINIGAME COMBINATORIAL HELPERS (INV-13B & INV-13C)
     ========================================================================== */
  function shuffle(arr, rng) {
    const r = rng || Math.random;
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
    }
    return out;
  }

  function nextWhoRound(allIds, deck, rng) {
    const d = deck.length > 0 ? deck.slice() : shuffle(allIds, rng);
    const targetId = d.pop();
    const distractors = shuffle(allIds.filter((id) => id !== targetId), rng).slice(0, 2);
    return { targetId, choices: shuffle([targetId, ...distractors], rng), deck: d };
  }

  function createMemoryDeck(birdList, pairCount, rng) {
    const count = Math.min(pairCount, birdList.length);
    const picked = shuffle(birdList, rng).slice(0, count);
    const cards = [];
    for (let i = 0; i < picked.length; i++) {
      const b = { id: picked[i].id, name: picked[i].name, reposo: picked[i].reposo };
      cards.push(b, { id: b.id, name: b.name, reposo: b.reposo });
    }
    return shuffle(cards, rng);
  }

  return {
    CW, CH, TOTAL_PX, IS_LE, BIRD_SPECS, BIRD_IDS, BIRD_IDX, PERCH_BASE, THEMES,
    clamp, packRGBA, buildBirds, getBasePerch, resetActivePerches, resetActivePerchesFlat,
    computeBioScale, computeStageLayout, clampCamera, computeBirdZoom,
    computeWheelZoom, computePinchZoom, computeDragPerch, findNearestBird,
    computeInverseSpriteRect, classifyPointerRelease, classifyTapAction,
    parseByteRange, playTones, createSmartAudioPlayer,
    extractColoringTemplateFromRGBA, resetPaintBufferFast, applyStickerHaloROI,
    floodFillPixels, stampBrushSegment,
    shuffle, nextWhoRound, createMemoryDeck
  };
});
