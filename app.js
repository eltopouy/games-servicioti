/* ============================================================================
   PAJARITOS DE PINAMAR — MAIN LANDSCAPE CONTROLLER (v28)
   Zero idle rAF, cached DOM refs, zero forced reflows, fixed gesture & audio.
   ============================================================================ */
(function () {
  "use strict";
  const E = window.PajaritosEngine;
  const BIRDS = E.buildBirds();
  const BIRD_IDS = E.BIRD_IDS;
  const THEMES = E.THEMES;

  const $ = (id) => document.getElementById(id);
  const viewport = $("viewport");
  const stage = $("world-stage");
  const btnZoomOut = $("btn-zoom-out");
  const menuModal = $("menu-modal");
  const btnQuickRecall = $("btn-quick-recall");
  const recallCountText = $("recall-count-text");
  const btnRecallBirds = $("btn-recall-birds");
  const masterIcon = $("master-icon");
  const masterText = $("master-text");
  const themeDescText = $("theme-desc-text");
  const btnSkin = $("btn-skin");
  const skinIcon = $("skin-icon");
  const skinText = $("skin-text");
  const pokedexModal = $("pokedex-modal");
  const pokedexGrid = $("pokedex-grid");
  const btnFeedMode = $("btn-feed-mode");
  const feedBtnText = $("feed-btn-text");
  const feedBtnIcon = $("feed-btn-icon");
  const feedHud = $("feed-hud");
  const feedCounter = $("feed-counter");
  const winModal = $("win-modal");
  const globalToast = $("global-toast");
  const globalToastText = $("global-toast-text");
  const themeBtns = Array.from(document.querySelectorAll(".theme-select-btn"));

  let currentSkin = "classic";
  let themeIndex = 0;
  let feedMode = false;
  let stageW = 1920, stageH = 1080, vpW = 1280, vpH = 720;
  let camera = { x: 0, y: 0, scale: 1, isZoomed: false, focusedBird: null };
  let drag = { active: false, sx: 0, sy: 0, ox: 0, oy: 0 };
  let pinch = { active: false, dist: 0, midX: 0, midY: 0, scale: 1, x: 0, y: 0 };

  const activePerches = E.resetActivePerches("costa");
  const isSinging = {};
  const hasFlown = {};
  const audioElements = {};
  const voiceElements = {};
  const voiceAvailable = {};
  const domBirds = {};
  const toastTimers = {};
  const feedSongTimers = {};
  const lastTapTime = {};
  const fedBirds = new Set();
  const singingSet = new Set();
  const draggedBirds = new Set();
  let lastTapScreen = { id: null, time: 0, x: 0, y: 0 };
  let voiceEndTimer = null, globalToastTimer = null, winModalTimer = null;
  let activeVoiceId = null, songsDucked = false;

  // Generate single-source-of-truth perch CSS rules ONCE from PERCH_BASE for O(1) data-layout switching!
  const perchCss = document.createElement("style");
  perchCss.textContent = ["costa", "tosca"].map((ly) =>
    BIRD_IDS.map((id) => {
      const p = E.PERCH_BASE[ly][id];
      return `#world-stage[data-layout="${ly}"] #perch-${id}{left:${p[0]}%;top:${p[1]}%;--bird-scale:${p[2]};z-index:${p[3]}}`;
    }).join("")
  ).join("");
  document.head.appendChild(perchCss);
  stage.dataset.layout = "costa";

  // Build 15 bird perches dynamically from BIRDS (eliminates 120 lines of static HTML + 34 CSS rules)
  const frag = document.createDocumentFragment();
  for (let i = 0; i < BIRD_IDS.length; i++) {
    const id = BIRD_IDS[i], b = BIRDS[id];
    const perch = document.createElement("div");
    perch.id = `perch-${id}`;
    perch.className = "bird-perch is-muted";
    perch.dataset.bird = id;
    perch.innerHTML = `<div class="sound-aura"></div><div class="note-spawner"></div>` +
      `<img id="img-${id}" class="bird-sprite" src="${b.reposo}" alt="${b.name}">` +
      `<div class="bird-toast">¡${b.name}!</div>`;
    frag.appendChild(perch);
    domBirds[id] = {
      perch,
      img: perch.querySelector(".bird-sprite"),
      toast: perch.querySelector(".bird-toast"),
      spawner: perch.querySelector(".note-spawner"),
      bubble: null,
      badge: null,
      frameState: "reposo",
      eatTimer: null,
      bubbleTimer: null
    };
  }
  stage.appendChild(frag);

  /* ==========================================================================
     AUDIO CONTEXT (OfflineAudioContext pre-decode without autoplay warnings)
     ========================================================================== */
  let sharedAudioCtx = null, sharedDecodeCtx = null, resumePending = false;

  function getSharedAudioCtx(createIfMissing = true) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
      if (!createIfMissing) return null;
      sharedAudioCtx = new Ctx();
      resumePending = false;
    }
    if (createIfMissing && sharedAudioCtx.state === "suspended" && !resumePending) {
      resumePending = true;
      sharedAudioCtx.resume().catch(() => {}).finally(() => { resumePending = false; });
    }
    return sharedAudioCtx;
  }

  function getDecodeContext() {
    if (sharedAudioCtx && sharedAudioCtx.state !== "closed") return sharedAudioCtx;
    if (!sharedDecodeCtx) {
      const Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (Off) { try { sharedDecodeCtx = new Off(2, 1, 44100); } catch (_) {} }
    }
    return sharedDecodeCtx || getSharedAudioCtx(true);
  }

  const unlockEvents = ["pointerdown", "touchstart", "mousedown", "click", "keydown"];
  const unlockAudio = () => {
    const ctx = getSharedAudioCtx(true);
    if (ctx && ctx.state === "running") {
      unlockEvents.forEach((ev) => window.removeEventListener(ev, unlockAudio, true));
    }
  };
  unlockEvents.forEach((ev) => window.addEventListener(ev, unlockAudio, { capture: true, passive: true }));

  const audioDeps = { getCtx: getSharedAudioCtx, getDecodeCtx: getDecodeContext };
  const songList = [], voiceList = [];

  function restoreSongVolume() {
    if (activeVoiceId) {
      const av = voiceElements[activeVoiceId];
      if (av && !av.paused && !av.ended) return;
      activeVoiceId = null;
    }
    if (!songsDucked) return;
    songsDucked = false;
    for (let i = 0; i < songList.length; i++) songList[i].volume = 1;
  }

  function playBirdVoice(id) {
    const v = voiceElements[id];
    if (!v || voiceAvailable[id] === false) return;
    try {
      if (voiceEndTimer) clearTimeout(voiceEndTimer);
      if (activeVoiceId && activeVoiceId !== id) {
        const prev = voiceElements[activeVoiceId];
        if (prev && !prev.paused) { prev.pause(); prev.currentTime = 0; }
      }
      activeVoiceId = id;
      if (!songsDucked) {
        songsDucked = true;
        for (let i = 0; i < songList.length; i++) songList[i].volume = 0.65;
      }
      v.currentTime = 0;
      const p = v.play();
      if (p && p.catch) p.catch(() => restoreSongVolume());
      const durMs = v.duration && Number.isFinite(v.duration) && v.duration > 0 ? v.duration * 1000 + 150 : 1600;
      voiceEndTimer = setTimeout(restoreSongVolume, durMs);
    } catch (_) {
      restoreSongVolume();
    }
  }

  for (let i = 0; i < BIRD_IDS.length; i++) {
    const id = BIRD_IDS[i], b = BIRDS[id];
    const song = E.createSmartAudioPlayer(b.audioSrc, true, audioDeps);
    audioElements[id] = song;
    songList.push(song);
    isSinging[id] = false;
    hasFlown[id] = false;
    voiceAvailable[id] = !!b.hasVoice;

    if (b.voiceSrc && b.hasVoice) {
      const v = E.createSmartAudioPlayer(b.voiceSrc, false, audioDeps);
      v.addEventListener("ended", restoreSongVolume);
      v.addEventListener("pause", restoreSongVolume);
      v.addEventListener("error", () => {
        voiceAvailable[id] = false;
        restoreSongVolume();
        document.querySelectorAll(`.poke-voice-btn[data-id="${id}"]`).forEach((btn) => {
          btn.disabled = true; btn.title = "Locución aún no grabada";
        });
      });
      voiceElements[id] = v;
      voiceList.push(v);
    }
  }

  // Bounded concurrent preload pool (songs first, then voices, then sprites)
  (async function preloadPool() {
    const runPool = async (items, fn, limit = 6) => {
      let idx = 0;
      const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (idx < items.length) await fn(items[idx++]);
      });
      await Promise.all(workers);
    };
    await runPool(songList, (s) => s.preloadBuffer());
    await runPool(voiceList, (v) => v.preloadBuffer());
    setTimeout(() => {
      for (let i = 0; i < BIRD_IDS.length; i++) {
        const b = BIRDS[BIRD_IDS[i]];
        [b.cantoPico, b.vuelo, b.pokemon].forEach((u) => { if (u) new Image().src = u; });
      }
    }, 600);
  })();

  /* ==========================================================================
     CAMERA, LAYOUT, PAN, WHEEL ZOOM & 2-FINGER PINCH ZOOM
     ========================================================================== */
  function applyCamera(immediate) {
    const c = E.clampCamera(camera.x, camera.y, camera.scale, stageW, stageH, vpW, vpH);
    camera.x = c.x; camera.y = c.y; camera.scale = c.scale;
    stage.style.transition = immediate ? "none" : "transform 0.65s cubic-bezier(0.2, 0.9, 0.3, 1)";
    stage.style.transform = `translate3d(${c.x}px, ${c.y}px, 0) scale(${c.scale})`;
  }

  function layoutStage() {
    vpW = viewport.clientWidth || window.innerWidth || 1280;
    vpH = viewport.clientHeight || window.innerHeight || 720;
    const dim = E.computeStageLayout(vpW, vpH);
    stageW = dim.stageW; stageH = dim.stageH;
    stage.style.width = `${stageW}px`;
    stage.style.height = `${stageH}px`;
    applyCamera(true);
  }

  function zoomToBird(id) {
    if (!BIRDS[id]) return;
    camera.isZoomed = true;
    camera.focusedBird = id;
    const z = E.computeBirdZoom(activePerches[id], stageW, stageH, vpW, vpH);
    camera.x = z.x; camera.y = z.y; camera.scale = z.scale;
    applyCamera(false);
    btnZoomOut.classList.add("show");
  }

  function resetZoom() {
    camera.isZoomed = false;
    camera.focusedBird = null;
    camera.scale = 1;
    camera.x = stageW > vpW ? (vpW - stageW) / 2 : 0;
    camera.y = 0;
    applyCamera(false);
    btnZoomOut.classList.remove("show");
  }

  function accommodateCameraToBirdFlight(id) {
    camera.isZoomed = false;
    camera.focusedBird = null;
    camera.scale = 1;
    const p = activePerches[id] || { pctX: 50 };
    camera.x = vpW / 2 - ((p.pctX / 100) * stageW + 100);
    camera.y = 0;
    applyCamera(false);
    btnZoomOut.classList.remove("show");
  }

  function isInsideModal(t) {
    return !!(t && t.closest && t.closest("#menu-modal,#pokedex-modal,#win-modal,#coloring-modal,#kids-games-modal,#kids-where-hud"));
  }

  btnZoomOut.addEventListener("click", resetZoom);
  window.addEventListener("resize", layoutStage);

  viewport.addEventListener("wheel", (e) => {
    if (isInsideModal(e.target)) return;
    e.preventDefault();
    const res = E.computeWheelZoom(camera.x, camera.y, camera.scale, e.deltaY, e.clientX, e.clientY, stageW, stageH, vpW, vpH);
    if (!res) return;
    camera.x = res.x; camera.y = res.y; camera.scale = res.scale;
    camera.isZoomed = res.scale > 1.05;
    if (!camera.isZoomed) camera.focusedBird = null;
    btnZoomOut.classList.toggle("show", camera.isZoomed);
    stage.style.transition = "transform 0.09s ease-out";
    stage.style.transform = `translate3d(${res.x}px, ${res.y}px, 0) scale(${res.scale})`;
  }, { passive: false });

  window.addEventListener("touchstart", (e) => {
    if (!e.touches || e.touches.length !== 2 || isInsideModal(e.target)) return;
    clearHoldTimer();
    if (isBirdDragging && draggedBirdId) finishBirdDrag(draggedBirdId);
    draggedBirdId = null; isBirdDragging = false; drag.active = false;
    const t0 = e.touches[0], t1 = e.touches[1];
    pinch = {
      active: true,
      dist: Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY),
      midX: (t0.clientX + t1.clientX) / 2, midY: (t0.clientY + t1.clientY) / 2,
      scale: camera.scale, x: camera.x, y: camera.y
    };
    stage.style.transition = "none";
  }, { passive: false });

  window.addEventListener("touchmove", (e) => {
    if (!pinch.active || !e.touches || e.touches.length !== 2) return;
    if (e.cancelable) e.preventDefault();
    const t0 = e.touches[0], t1 = e.touches[1];
    const dist = Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
    const res = E.computePinchZoom(pinch, dist, (t0.clientX + t1.clientX) / 2, (t0.clientY + t1.clientY) / 2, stageW, stageH, vpW, vpH);
    if (!res) return;
    camera.x = res.x; camera.y = res.y; camera.scale = res.scale;
    camera.isZoomed = res.scale > 1.05;
    if (!camera.isZoomed) camera.focusedBird = null;
    btnZoomOut.classList.toggle("show", camera.isZoomed);
    stage.style.transform = `translate3d(${res.x}px, ${res.y}px, 0) scale(${res.scale})`;
  }, { passive: false });

  const endPinch = (e) => {
    if (!pinch.active || (e.touches && e.touches.length >= 2)) return;
    pinch.active = false;
    suppressClickUntil = Date.now() + 450; // FIX INV-09C: exact 450ms deadline (no double-add!)
    drag.active = false;
    applyCamera(false);
  };
  window.addEventListener("touchend", endPinch);
  window.addEventListener("touchcancel", endPinch);

  /* ==========================================================================
     VISUAL FEEDBACK, TOAST (SINGLE REUSED NODE) & DEMAND-DRIVEN 24FPS LIP-SYNC
     ========================================================================== */
  const NOTES = ["♪", "♫", "♬", "♩", "𝅘𝅥𝅯"];
  const NOTE_COLORS = ["#fffa65", "#ff9ff3", "#54a0ff", "#5f27cd", "#00d2d3", "#ff6b6b"];

  function showGlobalToast(msg) {
    if (!globalToast) return;
    globalToastText.textContent = msg;
    globalToast.classList.add("show");
    if (globalToastTimer) clearTimeout(globalToastTimer);
    globalToastTimer = setTimeout(() => globalToast.classList.remove("show"), 2200);
  }

  function showBirdToast(id) {
    const d = domBirds[id];
    if (!d) return;
    d.toast.textContent = currentSkin === "pokemon" ? `¡${BIRDS[id].pokeName}! ⚡` : `¡${BIRDS[id].name}!`;
    if (toastTimers[id]) clearTimeout(toastTimers[id]);
    d.toast.classList.add("show");
    toastTimers[id] = setTimeout(() => d.toast.classList.remove("show"), 2000);
  }

  function spawnMusicNote(id) {
    const d = domBirds[id];
    if (!d) return;
    const note = document.createElement("span");
    note.className = "music-note";
    note.textContent = NOTES[(Math.random() * NOTES.length) | 0];
    note.style.setProperty("--tx", `${(Math.random() - 0.5) * 60}px`);
    note.style.setProperty("--rot", `${(Math.random() - 0.5) * 50}deg`);
    note.style.color = NOTE_COLORS[(Math.random() * NOTE_COLORS.length) | 0];
    d.spawner.appendChild(note);
    setTimeout(() => note.remove(), 1500);
  }

  function playChime(freq = 660) {
    E.playTones(getSharedAudioCtx(true), [[freq, freq, 0, 0.4, 0.2, "sine"]]);
  }

  function playWingFlapSound() {
    try {
      const ctx = getSharedAudioCtx(true);
      if (!ctx) return;
      const len = (ctx.sampleRate * 0.35) | 0;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.1));
      const src = ctx.createBufferSource(); src.buffer = buf;
      const flt = ctx.createBiquadFilter(); flt.type = "bandpass";
      flt.frequency.setValueAtTime(400, ctx.currentTime);
      flt.frequency.exponentialRampToValueAtTime(100, ctx.currentTime + 0.3);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.4, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.32);
      src.connect(flt); flt.connect(g); g.connect(ctx.destination); src.start();
    } catch (_) {}
  }

  function updateMasterButtonState() {
    const any = singingSet.size > 0;
    masterIcon.textContent = any ? "🤫" : "🎶";
    masterText.textContent = any ? "Silencio" : "Cantar Todos";
  }

  // DEMAND-DRIVEN 24fps Lip-Sync: ZERO rAF ticks when 0 birds sing!
  let lipRafId = 0, lastLipTick = 0;
  function lipSyncLoop(now) {
    if (singingSet.size === 0) { lipRafId = 0; return; }
    if (now - lastLipTick >= 41.667) {
      lastLipTick = now;
      singingSet.forEach((id) => {
        if (hasFlown[id] || currentSkin === "pokemon") return;
        const d = domBirds[id], b = BIRDS[id];
        if (!d || !b.cantoPico) return;
        const t = audioElements[id].currentTime || now * 0.001;
        const target = Math.sin(t * 5.5) > -0.2 ? "pico" : "reposo";
        if (d.frameState !== target) {
          d.frameState = target;
          d.img.src = target === "pico" ? b.cantoPico : b.reposo;
          d.img.dataset.frameState = target;
          d.img.dataset.beak = target === "pico" ? "open" : "closed";
        }
      });
    }
    lipRafId = requestAnimationFrame(lipSyncLoop);
  }
  function ensureLipSyncRunning() {
    if (!lipRafId && singingSet.size > 0) lipRafId = requestAnimationFrame(lipSyncLoop);
  }

  /* ==========================================================================
     SINGING, FLIGHT, RECALL, DRAG & UNIFIED GESTURE STATE MACHINE
     ========================================================================== */
  function toggleBird(id, triggeredByClick = true) {
    const hint = $("help-hint");
    if (hint) { hint.style.opacity = "0"; setTimeout(() => hint.remove(), 500); }
    const d = domBirds[id], b = BIRDS[id], audio = audioElements[id];
    if (!d || !b) return;
    showBirdToast(id);

    if (isSinging[id]) {
      isSinging[id] = false;
      singingSet.delete(id);
      if (audio) { audio.pause(); audio.currentTime = 0; audio.volume = 1; }
      if (voiceElements[id] && !voiceElements[id].paused) {
        voiceElements[id].pause(); voiceElements[id].currentTime = 0; restoreSongVolume();
      }
      d.perch.classList.remove("is-singing");
      d.perch.classList.add("is-muted");
      d.img.src = currentSkin === "pokemon" ? b.pokemon : b.reposo;
      d.frameState = "reposo";
      d.img.dataset.beak = "closed"; d.img.dataset.frameState = "reposo";
      if (camera.focusedBird === id) resetZoom();
    } else {
      isSinging[id] = true;
      singingSet.add(id);
      d.perch.classList.remove("is-muted");
      d.perch.classList.add("is-singing");
      if (audio) {
        audio.volume = 1;
        if (audio.currentTime > 0) audio.currentTime = 0;
        const p = audio.play();
        if (p && p.catch) p.catch(() => {});
      }
      spawnMusicNote(id);
      if (currentSkin !== "pokemon") {
        d.img.src = b.cantoPico || b.canto;
        d.frameState = "pico";
        d.img.dataset.beak = "open"; d.img.dataset.frameState = "pico";
      }
      if (triggeredByClick) { playBirdVoice(id); zoomToBird(id); }
      ensureLipSyncRunning();
    }
    updateMasterButtonState();
  }

  function updateRecallButton() {
    let n = 0;
    for (let i = 0; i < BIRD_IDS.length; i++) if (hasFlown[BIRD_IDS[i]]) n++;
    btnQuickRecall.style.display = n > 0 ? "inline-flex" : "none";
    if (n > 0) recallCountText.textContent = `Llamar Aves (${n})`;
    btnRecallBirds.textContent = n > 0 ? `Llamar (${n})` : "Llamar Aves";
  }

  function flyBirdAway(id) {
    const d = domBirds[id], b = BIRDS[id];
    if (!d || hasFlown[id]) return;
    hasFlown[id] = true;
    if (isSinging[id]) {
      isSinging[id] = false; singingSet.delete(id);
      audioElements[id].pause(); audioElements[id].currentTime = 0; audioElements[id].volume = 1;
      d.perch.classList.remove("is-singing"); d.perch.classList.add("is-muted");
    }
    if (voiceElements[id] && !voiceElements[id].paused) {
      voiceElements[id].pause(); voiceElements[id].currentTime = 0; restoreSongVolume();
    }
    accommodateCameraToBirdFlight(id);
    if (currentSkin !== "pokemon") {
      d.img.src = b.vuelo || b.cantoAlas || b.canto;
      d.frameState = "alas"; d.img.dataset.frameState = "alas";
    }
    playWingFlapSound();
    d.perch.style.transition = ""; d.perch.style.transform = "";
    d.perch.classList.remove("is-landing");
    requestAnimationFrame(() => d.perch.classList.add("is-flying-away"));
    showGlobalToast(`¡${b.name} levantó vuelo con sus alas hacia el cielo! 🕊️💨`);
    updateRecallButton(); updateMasterButtonState();
  }

  function recallAllBirds() {
    let count = 0;
    for (let i = 0; i < BIRD_IDS.length; i++) {
      const id = BIRD_IDS[i], d = domBirds[id], b = BIRDS[id];
      if (!hasFlown[id]) continue;
      hasFlown[id] = false; count++;
      d.perch.classList.remove("is-flying-away");
      d.img.src = currentSkin === "pokemon" ? b.pokemon : b.reposo;
      d.frameState = "reposo"; d.img.dataset.frameState = "reposo"; d.img.dataset.beak = "closed";
      d.perch.classList.add("is-landing");
      setTimeout(() => d.perch.classList.remove("is-landing"), 850);
    }
    if (count > 0) { playChime(660); showGlobalToast("🕊️ ¡Todas las aves regresaron a sus perchas!"); }
    else showGlobalToast("¡Todas las aves ya están posadas en el paisaje!");
    updateRecallButton(); closeMenu();
  }

  let suppressClickUntil = 0;
  let draggedBirdId = null, isBirdDragging = false, birdMaxMove = 0;
  let birdDragStart = { x: 0, y: 0, time: 0 }, birdHoldTimer = null;
  const clearHoldTimer = () => { if (birdHoldTimer) { clearTimeout(birdHoldTimer); birdHoldTimer = null; } };

  function startBirdDrag(id, cx, cy, moveNow) {
    if (isBirdDragging || hasFlown[id] || feedMode) return;
    isBirdDragging = true;
    const d = domBirds[id];
    if (!d) return;
    d.perch.classList.add("is-dragging");
    d.perch.style.zIndex = "100"; d.perch.style.cursor = "grabbing"; d.perch.style.transition = "none";
    if (navigator.vibrate) { try { navigator.vibrate(25); } catch (_) {} }
    if (moveNow) updateBirdDragPosition(id, cx, cy);
  }

  function updateBirdDragPosition(id, cx, cy) {
    const d = domBirds[id];
    if (!d || stageW <= 0 || stageH <= 0) return;
    // Pure arithmetic mapping (ZERO getBoundingClientRect reflows!)
    const rawPctX = ((cx - camera.x) / (stageW * camera.scale)) * 100;
    const rawPctY = ((cy - camera.y) / (stageH * camera.scale)) * 100;
    const base = E.getBasePerch(THEMES[themeIndex].id, id);
    const next = E.computeDragPerch(rawPctX, rawPctY, base);
    d.perch.style.left = next.pctX.toFixed(2) + "%";
    d.perch.style.top = next.pctY.toFixed(2) + "%";
    d.perch.style.setProperty("--bird-scale", next.scale.toFixed(3));
    activePerches[id] = next;
    draggedBirds.add(id);
  }

  function cancelStationaryDrag(id) {
    isBirdDragging = false;
    const d = domBirds[id], p = activePerches[id];
    if (!d) return;
    d.perch.classList.remove("is-dragging");
    d.perch.style.zIndex = String(p ? p.z : 22);
    d.perch.style.cursor = "grab"; d.perch.style.transition = ""; d.perch.style.transform = "";
  }

  function finishBirdDrag(id) {
    if (!isBirdDragging) return;
    isBirdDragging = false;
    const d = domBirds[id], p = activePerches[id];
    if (!d) return;
    d.perch.classList.remove("is-dragging");
    d.perch.style.zIndex = String(p ? p.z : 22);
    d.perch.style.cursor = "grab";
    d.perch.style.transition = "transform 0.2s cubic-bezier(0.18, 0.89, 0.32, 1.28)";
    d.perch.style.transform = "";
    setTimeout(() => { if (!d.perch.classList.contains("is-dragging")) d.perch.style.transition = ""; }, 220);
    E.playTones(getSharedAudioCtx(true), [[460, 290, 0, 0.14, 0.2, "sine"]]);
    showGlobalToast(`¡${BIRDS[id].name} colocado en su nueva posición! 📍`);
    suppressClickUntil = Date.now() + 450; // FIX INV-09C: exact 450ms deadline
  }

  function handleBirdInteraction(id, e) {
    unlockAudio();
    const action = E.classifyTapAction(Date.now(), lastTapTime[id], feedMode, hasFlown[id]);
    if (action === "ignore") return;
    if (action === "feed") {
      const p = activePerches[id];
      const cx = e && e.clientX > 0 ? e.clientX : camera.x + (p.pctX / 100) * stageW * camera.scale;
      const cy = e && e.clientY > 0 ? e.clientY : camera.y + (p.pctY / 100) * stageH * camera.scale;
      feedBird(id, cx, cy);
      return;
    }
    const now = Date.now();
    if (action === "fly") {
      lastTapTime[id] = 0;
      lastTapScreen = { id: null, time: 0, x: 0, y: 0 };
      flyBirdAway(id);
    } else {
      lastTapTime[id] = now;
      lastTapScreen = { id, time: now, x: e ? e.clientX : 0, y: e ? e.clientY : 0 };
      toggleBird(id, true);
    }
  }

  // Event delegation on stage (replaces 30 per-bird listeners!)
  stage.addEventListener("pointerdown", (e) => {
    const perch = e.target.closest && e.target.closest(".bird-perch");
    if (!perch) return;
    const id = perch.dataset.bird;
    if (!id || hasFlown[id] || pinch.active) return;
    unlockAudio();
    e.stopPropagation();
    drag.active = false;
    if (feedMode) {
      suppressClickUntil = Date.now() + 350;
      handleBirdInteraction(id, e);
      return;
    }
    draggedBirdId = id; isBirdDragging = false; birdMaxMove = 0;
    birdDragStart = { x: e.clientX, y: e.clientY, time: Date.now() };
    clearHoldTimer();
    birdHoldTimer = setTimeout(() => {
      if (draggedBirdId === id && !isBirdDragging) startBirdDrag(id, e.clientX, e.clientY, false);
    }, 450);
  });

  stage.addEventListener("click", (e) => {
    const perch = e.target.closest && e.target.closest(".bird-perch");
    if (!perch) return;
    e.stopPropagation(); e.preventDefault();
    if (Date.now() < suppressClickUntil) return; // FIX INV-09B/C: synthetic clicks blocked, keyboard/a11y double-click works!
    handleBirdInteraction(perch.dataset.bird, e);
  });

  viewport.addEventListener("pointerdown", (e) => {
    if (e.target.closest(".hud-btn,#btn-zoom-out,#win-modal,#pokedex-modal") || pinch.active) return;
    if (feedMode) {
      if (e.target.closest(".bird-perch")) return;
      const nearest = E.findNearestBird(e.clientX, e.clientY, camera.x, camera.y, camera.scale, stageW, stageH, activePerches, hasFlown);
      if (nearest) feedBird(nearest, e.clientX, e.clientY);
      return;
    }
    if (lastTapScreen.id && !hasFlown[lastTapScreen.id]) {
      const dt = Date.now() - lastTapScreen.time;
      if (dt >= 40 && dt < 420 && Math.hypot(e.clientX - lastTapScreen.x, e.clientY - lastTapScreen.y) < 65) {
        const tid = lastTapScreen.id;
        lastTapTime[tid] = 0; lastTapScreen = { id: null, time: 0, x: 0, y: 0 };
        flyBirdAway(tid);
        return;
      }
    }
    drag = { active: true, sx: e.clientX, sy: e.clientY, ox: camera.x, oy: camera.y };
    stage.style.transition = "none";
  });

  window.addEventListener("pointermove", (e) => {
    if (draggedBirdId) {
      const dist = Math.hypot(e.clientX - birdDragStart.x, e.clientY - birdDragStart.y);
      if (dist > birdMaxMove) birdMaxMove = dist;
      if (birdMaxMove > 12 && !isBirdDragging) { clearHoldTimer(); startBirdDrag(draggedBirdId, e.clientX, e.clientY, true); }
      if (isBirdDragging && birdMaxMove > 12) updateBirdDragPosition(draggedBirdId, e.clientX, e.clientY);
      return;
    }
    if (!drag.active || pinch.active) return;
    const c = E.clampCamera(drag.ox + (e.clientX - drag.sx), drag.oy + (e.clientY - drag.sy), camera.scale, stageW, stageH, vpW, vpH);
    camera.x = c.x; camera.y = c.y;
    stage.style.transform = `translate3d(${c.x}px, ${c.y}px, 0) scale(${c.scale})`;
  });

  window.addEventListener("pointerup", (e) => {
    clearHoldTimer();
    if (draggedBirdId) {
      const id = draggedBirdId, wasDrag = isBirdDragging;
      const maxD = Math.max(birdMaxMove, Math.hypot(e.clientX - birdDragStart.x, e.clientY - birdDragStart.y));
      const elapsed = Date.now() - birdDragStart.time;
      draggedBirdId = null; birdMaxMove = 0;
      const cls = E.classifyPointerRelease(maxD, elapsed);
      if (cls === "drag" && wasDrag) { finishBirdDrag(id); return; }
      if (wasDrag) cancelStationaryDrag(id);
      if (cls === "tap") { suppressClickUntil = Date.now() + 350; handleBirdInteraction(id, e); }
      return;
    }
    if (drag.active) { drag.active = false; applyCamera(false); }
  });

  window.addEventListener("pointercancel", () => {
    clearHoldTimer();
    if (draggedBirdId && isBirdDragging) {
      if (birdMaxMove > 12) finishBirdDrag(draggedBirdId);
      else cancelStationaryDrag(draggedBirdId);
    }
    draggedBirdId = null; isBirdDragging = false; birdMaxMove = 0; drag.active = false;
  });

  /* ==========================================================================
     THEMES, MENU, POKÉAVES & POKÉDEX
     ========================================================================== */
  const openMenu = () => menuModal.classList.add("open");
  const closeMenu = () => menuModal.classList.remove("open");
  $("btn-hamburger").addEventListener("click", openMenu);
  $("btn-menu-close").addEventListener("click", closeMenu);
  $("menu-backdrop").addEventListener("click", closeMenu);
  $("btn-menu-coloring").addEventListener("click", () => { closeMenu(); window.openColoringGame && window.openColoringGame(); });
  $("btn-menu-games").addEventListener("click", () => { closeMenu(); window.openKidsGamesModal && window.openKidsGamesModal(); });
  btnRecallBirds.addEventListener("click", recallAllBirds);
  btnQuickRecall.addEventListener("click", recallAllBirds);

  let activeThemeBtn = themeBtns[0] || null;
  function switchThemeTo(themeId) {
    const prev = THEMES[themeIndex];
    const idx = THEMES.findIndex((t) => t.id === themeId);
    themeIndex = idx >= 0 ? idx : 0;
    const cur = THEMES[themeIndex];
    if (prev.id !== cur.id) {
      stage.className = `theme-${cur.id}`;
      if (prev.layout !== cur.layout) stage.dataset.layout = cur.layout;
    }
    E.resetActivePerches(cur.id, activePerches);
    if (draggedBirds.size > 0) {
      draggedBirds.forEach((id) => {
        const st = domBirds[id].perch.style;
        st.left = ""; st.top = ""; st.removeProperty("--bird-scale"); st.zIndex = ""; st.transition = "";
      });
      draggedBirds.clear();
    }
    const nextBtn = themeBtns[themeIndex];
    if (activeThemeBtn && activeThemeBtn !== nextBtn) activeThemeBtn.classList.remove("active");
    if (nextBtn) { nextBtn.classList.add("active"); activeThemeBtn = nextBtn; }
    themeDescText.textContent = `Actual: ${cur.name}`;
    showGlobalToast(`Escenario: ${cur.name} ✨`);
    if (camera.isZoomed && camera.focusedBird) setTimeout(() => zoomToBird(camera.focusedBird), 120);
  }
  themeBtns.forEach((btn) => btn.addEventListener("click", () => switchThemeTo(btn.dataset.themeId)));

  $("btn-master").addEventListener("click", () => {
    if (singingSet.size > 0) {
      BIRD_IDS.forEach((id) => { if (isSinging[id]) toggleBird(id, false); });
      resetZoom();
    } else {
      if (BIRD_IDS.every((id) => hasFlown[id])) recallAllBirds();
      BIRD_IDS.forEach((id) => { if (!hasFlown[id] && !isSinging[id]) toggleBird(id, false); });
    }
  });

  function setSkin(skin) {
    currentSkin = skin;
    const isPoke = skin === "pokemon";
    BIRD_IDS.forEach((id) => {
      const d = domBirds[id], b = BIRDS[id];
      d.img.src = isPoke ? b.pokemon : hasFlown[id] ? b.vuelo : isSinging[id] ? b.canto : b.reposo;
      d.frameState = isPoke ? "pokemon" : hasFlown[id] ? "alas" : isSinging[id] ? "pico" : "reposo";
      d.toast.textContent = isPoke ? `¡${b.pokeName}! ⚡` : `¡${b.name}!`;
    });
    skinIcon.textContent = isPoke ? "⚡" : "🎨";
    skinText.textContent = isPoke ? "PokéAves ON" : "PokéAves";
    btnSkin.classList.toggle("skin-on", isPoke);
  }
  btnSkin.addEventListener("click", () => setSkin(currentSkin === "classic" ? "pokemon" : "classic"));

  function renderPokedex() {
    pokedexGrid.innerHTML = BIRD_IDS.map((id) => {
      const b = BIRDS[id], sing = isSinging[id], noV = !voiceAvailable[id];
      return `<div class="poke-card">
        <div class="poke-card-img-wrap"><span class="poke-num">${b.pokeNumber}</span>
          <span class="poke-size-badge" title="Tamaño real aproximado en Uruguay">📏 ${b.realCm} cm</span>
          <img class="poke-card-img" src="${b.pokemon}" alt="${b.pokeName}" loading="lazy"></div>
        <div class="poke-name">${b.pokeName}</div><div class="poke-species">${b.name}</div>
        <div class="poke-types">${b.pokeType.map((t) => `<span class="type-badge type-${t}">${t}</span>`).join("")}</div>
        <div class="poke-desc">${b.desc}</div>
        <div class="poke-actions-row">
          <button class="poke-play-btn" type="button" data-id="${id}"><span>${sing ? "⏹️" : "🔊"}</span><span>${sing ? "Detener" : "Canto"}</span></button>
          <button class="poke-voice-btn" type="button" data-id="${id}" title="${noV ? "Locución aún no grabada" : "Escuchar locución con voz de Andrés"}" ${noV ? "disabled" : ""}><span>🎙️</span><span>Voz</span></button>
        </div></div>`;
    }).join("");
  }
  pokedexGrid.addEventListener("click", (e) => {
    const playBtn = e.target.closest(".poke-play-btn");
    if (playBtn) {
      e.stopPropagation();
      const id = playBtn.dataset.id;
      toggleBird(id, false);
      playBtn.innerHTML = `<span>${isSinging[id] ? "⏹️" : "🔊"}</span><span>${isSinging[id] ? "Detener" : "Canto"}</span>`;
      return;
    }
    const vBtn = e.target.closest(".poke-voice-btn");
    if (vBtn && !vBtn.disabled) { e.stopPropagation(); playBirdVoice(vBtn.dataset.id); }
  });
  $("btn-pokedex").addEventListener("click", () => { closeMenu(); renderPokedex(); pokedexModal.classList.add("open"); });
  $("pokedex-close").addEventListener("click", () => pokedexModal.classList.remove("open"));
  pokedexModal.addEventListener("click", (e) => { if (e.target === pokedexModal) pokedexModal.classList.remove("open"); });

  /* ==========================================================================
     FEEDING MINIGAME (ZERO REFLOWS + POOLED CRUMB PARTICLES)
     ========================================================================== */
  const FEED_PHRASES = ["¡Ñam ñam! ¡Qué rico!", "¡Pío pío feliz! ❤️", "¡Mmm, semillitas!", "¡Gracias amigo!", "¡Qué delicia! ✨", "¡Pancita llena! 🌾"];
  const CRUMBS = ["🌾", "🍞", "🍓", "✨", "🌽"];
  const crumbPool = Array.from({ length: 12 }, () => {
    const el = document.createElement("div");
    el.className = "feed-crumb"; el.style.display = "none";
    viewport.appendChild(el);
    return { el, timer: null };
  });
  let crumbIdx = 0, crumbBatchRaf = false;
  const pendingCrumbEls = [];
  function flushCrumbAnims() {
    crumbBatchRaf = false;
    for (let i = 0; i < pendingCrumbEls.length; i++) pendingCrumbEls[i].classList.add("anim");
    pendingCrumbEls.length = 0;
  }

  function toggleFeedMode() {
    feedMode = !feedMode;
    window.feedMode = feedMode;
    if (feedMode && BIRD_IDS.some((id) => hasFlown[id])) recallAllBirds();
    feedHud.classList.toggle("active", feedMode);
    btnFeedMode.classList.toggle("feed-active", feedMode);
    feedBtnText.textContent = feedMode ? "Salir del Juego" : "Dar de Comer";
    feedBtnIcon.textContent = feedMode ? "❌" : "🌾";
    viewport.style.cursor = feedMode ? "crosshair" : "grab";
    if (!feedMode && winModalTimer) { clearTimeout(winModalTimer); winModalTimer = null; }
  }
  btnFeedMode.addEventListener("click", (e) => { e.stopPropagation(); toggleFeedMode(); });

  function feedBird(id, cx, cy) {
    const d = domBirds[id];
    if (!d) return;
    E.playTones(getSharedAudioCtx(true), [[320, 140, 0, 0.12, 0.3, "triangle"], [659.25, 659.25, 0.08, 0.18, 0.25, "sine"], [880, 880, 0.16, 0.34, 0.25, "sine"]]);
    playBirdVoice(id);
    if (!fedBirds.has(id)) {
      fedBirds.add(id);
      feedCounter.textContent = String(fedBirds.size);
    }

    for (let i = 0; i < 4; i++) {
      const slot = crumbPool[crumbIdx++ % crumbPool.length];
      if (slot.timer) clearTimeout(slot.timer);
      const el = slot.el;
      el.textContent = CRUMBS[(Math.random() * CRUMBS.length) | 0];
      el.style.left = `${cx}px`; el.style.top = `${cy}px`;
      el.style.setProperty("--dx", `${(Math.random() - 0.5) * 50}px`);
      el.style.setProperty("--rot", `${(Math.random() - 0.5) * 60}deg`);
      el.style.display = "block";
      el.classList.remove("anim");
      pendingCrumbEls.push(el);
      slot.timer = setTimeout(() => { el.style.display = "none"; el.classList.remove("anim"); }, 900);
    }
    if (!crumbBatchRaf) { crumbBatchRaf = true; requestAnimationFrame(flushCrumbAnims); }

    d.perch.classList.add("is-eating");
    if (d.eatTimer) clearTimeout(d.eatTimer);
    d.eatTimer = setTimeout(() => d.perch.classList.remove("is-eating"), 900);

    if (!d.bubble) {
      d.bubble = document.createElement("div");
      d.bubble.className = "feed-bubble";
      d.perch.appendChild(d.bubble);
    }
    d.bubble.textContent = FEED_PHRASES[(Math.random() * FEED_PHRASES.length) | 0];
    d.bubble.classList.add("show");
    if (d.bubbleTimer) clearTimeout(d.bubbleTimer);
    d.bubbleTimer = setTimeout(() => d.bubble.classList.remove("show"), 1800);

    if (!d.badge) {
      d.badge = document.createElement("div");
      d.badge.className = "fed-badge"; d.badge.textContent = "⭐"; d.badge.title = "¡Alimentado!";
      d.perch.appendChild(d.badge);
    }

    const audio = audioElements[id];
    if (audio && !isSinging[id]) {
      if (feedSongTimers[id]) clearTimeout(feedSongTimers[id]);
      audio.volume = 1;
      if (audio.currentTime > 0) audio.currentTime = 0;
      audio.play().catch(() => {});
      feedSongTimers[id] = setTimeout(() => {
        if (!isSinging[id]) { audio.pause(); audio.currentTime = 0; }
        delete feedSongTimers[id];
      }, 2200);
    }
    if (fedBirds.size >= BIRD_IDS.length && !winModalTimer) {
      winModalTimer = setTimeout(() => { winModalTimer = null; if (feedMode) winModal.classList.add("open"); }, 1200);
    }
  }

  $("win-restart-btn").addEventListener("click", () => {
    winModal.classList.remove("open");
    fedBirds.clear(); feedCounter.textContent = "0";
    BIRD_IDS.forEach((id) => { if (domBirds[id].badge) { domBirds[id].badge.remove(); domBirds[id].badge = null; } });
  });

  /* ==========================================================================
     LIFECYCLE (ANDROID / CHROME BACKGROUND SILENCE) & PWA UPDATES
     ========================================================================== */
  function silenceAllAudio() {
    if (voiceEndTimer) { clearTimeout(voiceEndTimer); voiceEndTimer = null; }
    activeVoiceId = null; songsDucked = false;
    if (window.stopWorkshopPreviewSong) window.stopWorkshopPreviewSong();
    if (window.stopActiveQuizSong) window.stopActiveQuizSong();
    singingSet.clear();
    for (let i = 0; i < BIRD_IDS.length; i++) {
      const id = BIRD_IDS[i], d = domBirds[id], b = BIRDS[id];
      if (isSinging[id]) {
        isSinging[id] = false;
        d.perch.classList.remove("is-singing"); d.perch.classList.add("is-muted");
        d.img.src = currentSkin === "pokemon" ? b.pokemon : hasFlown[id] ? b.vuelo : b.reposo;
        d.frameState = hasFlown[id] ? "alas" : "reposo";
        d.img.dataset.frameState = d.frameState; d.img.dataset.beak = "closed";
      }
      audioElements[id].pause(); audioElements[id].currentTime = 0; audioElements[id].volume = 1;
      if (voiceElements[id]) { voiceElements[id].pause(); voiceElements[id].currentTime = 0; }
      if (feedSongTimers[id]) { clearTimeout(feedSongTimers[id]); delete feedSongTimers[id]; }
    }
    if (sharedAudioCtx && sharedAudioCtx.state === "running") sharedAudioCtx.suspend().catch(() => {});
    if ("mediaSession" in navigator) { try { navigator.mediaSession.playbackState = "none"; } catch (_) {} }
    updateMasterButtonState();
  }

  document.addEventListener("visibilitychange", () => { if (document.hidden) silenceAllAudio(); });
  window.addEventListener("pagehide", silenceAllAudio);
  window.addEventListener("beforeunload", silenceAllAudio);
  document.addEventListener("freeze", silenceAllAudio);
  if ("mediaSession" in navigator) {
    try { navigator.mediaSession.setActionHandler("pause", silenceAllAudio); navigator.mediaSession.setActionHandler("stop", silenceAllAudio); } catch (_) {}
  }

  // Initial camera center
  layoutStage();
  if (stageW > vpW) { camera.x = (vpW - stageW) / 2; applyCamera(true); }

  // Public globals for Coloring Workshop & Kids Mini-Games
  Object.assign(window, {
    BIRDS, isSinging, hasFlown, feedMode, audioElements, voiceElements, voiceAvailable,
    playBirdVoice, toggleBird, zoomToBird, resetZoom, recallAllBirds, toggleFeedMode,
    getSharedAudioCtx, playChime, isInsideModal, showBirdToast, spawnMusicNote,
    showGlobalToast, closeMenu, silenceAllAudio, switchThemeTo
  });

  // PWA cache purge & SW registration
  const APP_VER = "2026.11.30.v28.fast_verified";
  if (localStorage.getItem("pajaritos_app_version") !== APP_VER) {
    localStorage.setItem("pajaritos_app_version", APP_VER);
    if ("caches" in window) {
      caches.keys().then((ks) => Promise.all(ks.filter((k) => !k.startsWith("pajaritos-cache-v28")).map((k) => caches.delete(k)))).catch(() => {});
    }
  }
  const btnForce = $("btn-force-update");
  if (btnForce) {
    btnForce.addEventListener("click", () => {
      btnForce.style.transform = "rotate(360deg)"; btnForce.style.transition = "transform 0.5s ease";
      const reload = () => { window.location.href = window.location.origin + window.location.pathname + "?reload=" + Date.now(); };
      const p = "caches" in window ? caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k)))) : Promise.resolve();
      p.then(() => "serviceWorker" in navigator ? navigator.serviceWorker.getRegistrations().then((rs) => { rs.forEach((r) => r.unregister()); reload(); }) : reload());
    });
  }
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      const had = Boolean(navigator.serviceWorker.controller);
      navigator.serviceWorker.register("./sw.js?v=28").then((r) => r.update()).catch(() => {});
      let reloading = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => { if (had && !reloading) { reloading = true; window.location.reload(); } });
    });
  }
})();
