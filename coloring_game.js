/* ============================================================================
   TALLER DE PINTURA INTERACTIVO (3+ AÑOS) — PAJARITOS DE PINAMAR (v28)
   Zero getImageData hot paths, SIMD region flood fill, rAF dirty-rect blit,
   O(1) DOM updates, and activeCanvasBirdId isolation (proved in Z3 INV-12D).
   ============================================================================ */
(function () {
  "use strict";
  const E = window.PajaritosEngine;
  const CW = E.CW, CH = E.CH, MAX_UNDO = 10;

  const COLOR_PALETTE = [
    { id: "rojo", name: "Rojo Cardenal", hex: "#EF233C", rgb: [239, 35, 60] },
    { id: "amarillo", name: "Amarillo Benteveo", hex: "#FFD60A", rgb: [255, 214, 10] },
    { id: "dorado", name: "Dorado Solar", hex: "#F59E0B", rgb: [245, 158, 11] },
    { id: "naranja", name: "Naranja Hornero", hex: "#EA580C", rgb: [234, 88, 12] },
    { id: "verde", name: "Verde Cotorra", hex: "#2ECC71", rgb: [46, 204, 113] },
    { id: "esmeralda", name: "Esmeralda Picaflor", hex: "#06D6A0", rgb: [6, 214, 160] },
    { id: "celeste", name: "Celeste", hex: "#38BDF8", rgb: [56, 189, 248] },
    { id: "azul", name: "Azul Cielo", hex: "#2563EB", rgb: [37, 99, 235] },
    { id: "violeta", name: "Violeta Tordo", hex: "#6D28D9", rgb: [109, 40, 217] },
    { id: "rosa", name: "Rosa Torcaza", hex: "#F472B6", rgb: [244, 114, 182] },
    { id: "marron", name: "Marrón Ñacurutú", hex: "#8B5A2B", rgb: [139, 90, 43] },
    { id: "gris", name: "Gris Calandria", hex: "#94A3B8", rgb: [148, 163, 184] },
    { id: "blanco", name: "Blanco", hex: "#FFFFFF", rgb: [255, 255, 255] },
    { id: "negro", name: "Negro", hex: "#1E293B", rgb: [30, 41, 59] }
  ];

  const BIRD_REAL_COLORS = {
    hornero: ["marron", "naranja", "blanco", "gris"], tero: ["gris", "negro", "blanco", "rojo"],
    benteveo: ["amarillo", "negro", "blanco", "marron"], cotorra: ["verde", "esmeralda", "gris", "amarillo"],
    cardenal: ["rojo", "gris", "blanco", "negro"], zorzal: ["naranja", "marron", "dorado", "gris"],
    chingolo: ["marron", "naranja", "gris", "blanco"], gaviota: ["blanco", "negro", "amarillo", "rojo"],
    tordo: ["violeta", "negro", "azul"], carpintero: ["amarillo", "rojo", "negro", "blanco"],
    dorado: ["amarillo", "dorado", "naranja"], nacurutu: ["marron", "dorado", "blanco", "negro"],
    torcaza: ["rosa", "gris", "marron", "blanco"], calandria: ["gris", "blanco", "marron", "negro"],
    picaflor: ["esmeralda", "verde", "rojo", "dorado"]
  };

  const getBirds = () => window.BIRDS || E.buildBirds();
  const getOrigSprite = (id) => {
    const b = getBirds()[id];
    if (!b) return `assets_mobile/${id}_reposo_trans.webp`;
    if (!b._origReposo) b._origReposo = b.reposo;
    return b._origReposo;
  };
  const playSfx = (notes, wave) => E.playTones(window.getSharedAudioCtx && window.getSharedAudioCtx(true), notes, wave);
  const popTone = (f = 580, d = 0.14, w = "sine") => playSfx([[f, f * 1.25, 0, d, 0.18, w]]);
  const fanfare = () => playSfx([[523.25, 523.25, 0, 0.14, 0.25], [659.25, 659.25, 0.13, 0.14, 0.25], [783.99, 783.99, 0.26, 0.16, 0.25], [1046.5, 1046.5, 0.42, 0.45, 0.25]], "triangle");

  function hslToRgb(h) {
    const s = 0.95, l = 0.54, c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; } else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; } else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
    return [((r + m) * 255) | 0, ((g + m) * 255) | 0, ((b + m) * 255) | 0];
  }

  // Per-bird zero-copy backing ImageData + Uint32Array (switching birds = O(1) pointer swap, 0 bytes copied!)
  const paintCanvas = document.createElement("canvas");
  paintCanvas.width = CW; paintCanvas.height = CH;
  const paintCtx = paintCanvas.getContext("2d");
  let paintImgData = paintCtx.createImageData(CW, CH);
  let paintU32 = new Uint32Array(paintImgData.data.buffer);
  const strokeBackupU32 = new Uint32Array(E.TOTAL_PX);

  // Reusable base sky/clouds sticker canvas (drawn ONCE globally!)
  let baseSkyU32 = null;
  function getBaseSkyU32() {
    if (baseSkyU32) return baseSkyU32;
    const c = document.createElement("canvas"); c.width = CW; c.height = CH;
    const ctx = c.getContext("2d");
    const g = ctx.createLinearGradient(0, 0, 0, CH);
    g.addColorStop(0, "#dbf0ff"); g.addColorStop(0.72, "#f6fbff");
    g.addColorStop(0.73, "#def7e5"); g.addColorStop(1, "#c7f0d2");
    ctx.fillStyle = g; ctx.fillRect(0, 0, CW, CH);
    ctx.fillStyle = "rgba(255,255,255,0.78)";
    [[110, 88, 28], [485, 76, 24]].forEach(([cx, cy, r]) => {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.arc(cx + r * 0.75, cy + r * 0.1, r * 0.78, 0, Math.PI * 2);
      ctx.arc(cx - r * 0.75, cy + r * 0.15, r * 0.72, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.strokeStyle = "#bae6fd"; ctx.lineWidth = 10; ctx.strokeRect(5, 5, CW - 10, CH - 10);
    baseSkyU32 = new Uint32Array(ctx.getImageData(0, 0, CW, CH).data.buffer);
    return baseSkyU32;
  }

  let currentBirdId = "hornero";
  let activeCanvasBirdId = null; // FIX INV-12D: per-bird isolated buffer guarantees zero cross-bird corruption!
  let activeTpl = null;
  let activeSlot = null;
  let currentTool = "brush";
  let currentColor = COLOR_PALETTE[3];
  let rainbowHue = 0;
  let isDrawing = false, lastPt = null, cachedRect = null, strokeDirty = null, strokePrevPure = true, strokePrevBlank = true;
  let undoStack = [];
  let previewSongTimer = null, previewSongBirdId = null;
  let displayCanvas = null, displayCtx = null;
  let rafPending = false, dirtyRect = null;
  let prevActivePill = null, prevActiveSwatchBtn = null;

  const templateCache = {};
  const birdSlots = {};
  const paintedBirdsSet = new Set();
  const pillMap = {};
  const swatchItems = [];
  let toolBtns = [];
  const refreshCanvasRect = () => { if (displayCanvas) cachedRect = displayCanvas.getBoundingClientRect(); };

  /* ==========================================================================
     TEMPLATE EXTRACTION (COLD ONCE PER BIRD) + rAF DIRTY-RECT COMPOSITOR
     ========================================================================== */
  function buildTemplateFromImage(img) {
    const sw = img.naturalWidth || img.width || 400;
    const sh = img.naturalHeight || img.height || 400;
    const raw = document.createElement("canvas"); raw.width = sw; raw.height = sh;
    const rCtx = raw.getContext("2d"); rCtx.drawImage(img, 0, 0);
    const rd = rCtx.getImageData(0, 0, sw, sh).data;
    let minX = sw, minY = sh, maxX = 0, maxY = 0;
    for (let y = 0; y < sh; y++) {
      let off = y * sw * 4 + 3;
      for (let x = 0; x < sw; x++, off += 4) {
        if (rd[off] > 35) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX <= minX || maxY <= minY) { minX = 0; minY = 0; maxX = sw - 1; maxY = sh - 1; }
    const contentW = Math.max(1, maxX - minX + 1), contentH = Math.max(1, maxY - minY + 1);
    const scale = Math.min((CW * 0.78) / contentW, (CW * 0.78) / contentH);
    const drawW = sw * scale, drawH = sh * scale;
    const drawX = (CW - contentW * scale) / 2 - minX * scale;
    const drawY = (CH - contentH * scale) / 2 - minY * scale;

    const srcCan = document.createElement("canvas"); srcCan.width = CW; srcCan.height = CH;
    const sCtx = srcCan.getContext("2d"); sCtx.drawImage(img, drawX, drawY, drawW, drawH);
    const core = E.extractColoringTemplateFromRGBA(sCtx.getImageData(0, 0, CW, CH).data);

    // Pre-build cached overlayCanvas ONCE
    const overlay = document.createElement("canvas"); overlay.width = CW; overlay.height = CH;
    const oCtx = overlay.getContext("2d");
    const oImg = oCtx.createImageData(CW, CH);
    new Uint32Array(oImg.data.buffer).set(core.overlayU32);
    oCtx.putImageData(oImg, 0, 0);

    // Pre-build cached bgFrameCanvas with ROI white sticker halo ONCE (0ms on cached switch!)
    const bgFrame = document.createElement("canvas"); bgFrame.width = CW; bgFrame.height = CH;
    const bCtx = bgFrame.getContext("2d");
    const bImg = bCtx.createImageData(CW, CH);
    const bU32 = new Uint32Array(bImg.data.buffer);
    bU32.set(getBaseSkyU32());
    E.applyStickerHaloROI(bU32, core.silhouetteMask, core.roi);
    bCtx.putImageData(bImg, 0, 0);

    return Object.assign(core, { overlay, bgFrame, spriteTransform: { origW: sw, origH: sh, drawX, drawY, drawW, drawH } });
  }

  function markDirty(minX, minY, maxX, maxY) {
    if (!dirtyRect) dirtyRect = { minX, minY, maxX, maxY };
    else {
      if (minX < dirtyRect.minX) dirtyRect.minX = minX;
      if (minY < dirtyRect.minY) dirtyRect.minY = minY;
      if (maxX > dirtyRect.maxX) dirtyRect.maxX = maxX;
      if (maxY > dirtyRect.maxY) dirtyRect.maxY = maxY;
    }
    if (!rafPending) {
      rafPending = true;
      requestAnimationFrame(flushRender);
    }
  }

  function flushRender() {
    rafPending = false;
    if (!displayCtx || !activeTpl || !dirtyRect) return;
    const x = Math.max(0, dirtyRect.minX | 0);
    const y = Math.max(0, dirtyRect.minY | 0);
    const w = Math.min(CW - x, (dirtyRect.maxX | 0) - x + 1);
    const h = Math.min(CH - y, (dirtyRect.maxY | 0) - y + 1);
    dirtyRect = null;
    if (w <= 0 || h <= 0) return;
    paintCtx.putImageData(paintImgData, 0, 0, x, y, w, h);
    displayCtx.drawImage(activeTpl.bgFrame, x, y, w, h, x, y, w, h);
    displayCtx.drawImage(paintCanvas, x, y, w, h, x, y, w, h);
    displayCtx.drawImage(activeTpl.overlay, x, y, w, h, x, y, w, h);
  }

  function pushUndo(entry) {
    if (!activeTpl || !activeSlot) return;
    if (entry) {
      undoStack.push(entry);
    } else {
      const s = activeTpl.roi.rowStart, e = activeTpl.roi.rowEnd;
      undoStack.push({ type: "roi", s, e, pure: activeSlot.pure, blank: activeSlot.blank, data: paintU32.slice(s, e) });
    }
    if (undoStack.length > MAX_UNDO) undoStack.shift();
  }

  function updateCarouselActiveO1() {
    const item = pillMap[currentBirdId];
    if (prevActivePill && prevActivePill !== item) prevActivePill.pill.classList.remove("active");
    if (item) {
      item.pill.classList.add("active");
      if (paintedBirdsSet.has(currentBirdId)) item.dot.style.display = "inline";
      prevActivePill = item;
    }
  }

  let lastStarBirdId = null;
  function updatePaletteActiveO1() {
    const showSel = currentTool !== "eraser" && currentTool !== "rainbow";
    const nextBtn = showSel ? swatchItems.find((it) => it.swatch.id === currentColor.id)?.btn : null;
    if (prevActiveSwatchBtn && prevActiveSwatchBtn !== nextBtn) prevActiveSwatchBtn.classList.remove("active");
    if (nextBtn) { nextBtn.classList.add("active"); prevActiveSwatchBtn = nextBtn; }
    else prevActiveSwatchBtn = null;
    if (lastStarBirdId !== currentBirdId) {
      lastStarBirdId = currentBirdId;
      const rec = BIRD_REAL_COLORS[currentBirdId] || [];
      for (let i = 0; i < swatchItems.length; i++) {
        swatchItems[i].star.style.display = rec.includes(swatchItems[i].swatch.id) ? "block" : "none";
      }
    }
  }

  function setActiveTool(t) {
    currentTool = t;
    for (let i = 0; i < toolBtns.length; i++) toolBtns[i].classList.toggle("active", toolBtns[i].dataset.tool === t);
    updatePaletteActiveO1();
  }

  // O(1) ZERO-COPY bird buffer pointer swap!
  function applyCachedTemplate(birdId) {
    const tpl = templateCache[birdId];
    if (!tpl) return;
    let slot = birdSlots[birdId];
    if (!slot) {
      const imgData = paintCtx.createImageData(CW, CH);
      const u32 = new Uint32Array(imgData.data.buffer);
      E.resetPaintBufferFast(u32, tpl);
      slot = { imgData, u32, pure: true, blank: true };
      birdSlots[birdId] = slot;
    }
    activeTpl = tpl;
    activeSlot = slot;
    activeCanvasBirdId = birdId;
    paintImgData = slot.imgData;
    paintU32 = slot.u32;
    markDirty(0, 0, CW - 1, CH - 1);
  }

  function loadBirdIntoWorkshop(birdId, playSound = true) {
    const birds = getBirds();
    if (!birds[birdId]) birdId = "hornero";
    currentBirdId = birdId;
    undoStack = [];

    const bird = birds[birdId];
    const titleEl = document.getElementById("cg-current-bird-title");
    if (titleEl) titleEl.textContent = bird.name;
    const refImg = document.getElementById("cg-ref-img");
    const spriteUrl = getOrigSprite(birdId);
    if (refImg && refImg.getAttribute("src") !== spriteUrl) refImg.src = spriteUrl;

    const rec = BIRD_REAL_COLORS[birdId] || ["naranja"];
    const first = COLOR_PALETTE.find((c) => c.id === rec[0]);
    if (first && currentTool !== "eraser" && currentTool !== "rainbow") currentColor = first;

    updateCarouselActiveO1();
    updatePaletteActiveO1();

    if (playSound) { popTone(620, 0.14); playCurrentBirdSongInWorkshop(2500); }
    if (templateCache[birdId]) { applyCachedTemplate(birdId); return; }

    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      templateCache[birdId] = buildTemplateFromImage(img);
      if (currentBirdId === birdId) applyCachedTemplate(birdId);
    };
    img.onerror = () => {
      const fb = document.createElement("canvas"); fb.width = 400; fb.height = 400;
      const fCtx = fb.getContext("2d"); fCtx.fillStyle = "#d97706";
      fCtx.beginPath(); fCtx.arc(200, 200, 130, 0, Math.PI * 2); fCtx.fill();
      templateCache[birdId] = buildTemplateFromImage(fb);
      if (currentBirdId === birdId) applyCachedTemplate(birdId);
    };
    img.src = spriteUrl;
  }

  /* ==========================================================================
     AUDIO PREVIEW, EXPORT & CELEBRATION
     ========================================================================== */
  function stopWorkshopPreviewSong() {
    if (previewSongTimer) { clearTimeout(previewSongTimer); previewSongTimer = null; }
    if (previewSongBirdId && window.audioElements && window.audioElements[previewSongBirdId]) {
      if (!window.isSinging || !window.isSinging[previewSongBirdId]) {
        try { const a = window.audioElements[previewSongBirdId]; a.pause(); a.currentTime = 0; } catch (_) {}
      }
    }
    previewSongBirdId = null;
  }

  function playCurrentBirdSongInWorkshop(durationMs = 3600) {
    const bird = getBirds()[currentBirdId];
    if (!bird) return;
    stopWorkshopPreviewSong();
    if (window.getSharedAudioCtx) window.getSharedAudioCtx(true);
    const tid = currentBirdId;
    previewSongBirdId = tid;
    if (window.audioElements && window.audioElements[tid]) {
      const a = window.audioElements[tid];
      a.volume = 1; a.currentTime = 0;
      const p = a.play(); if (p && p.catch) p.catch(() => {});
      previewSongTimer = setTimeout(() => {
        if (!window.isSinging || !window.isSinging[tid]) { try { a.pause(); a.currentTime = 0; } catch (_) {} }
        if (previewSongBirdId === tid) previewSongBirdId = null;
      }, durationMs);
    }
    if (window.playBirdVoice) window.playBirdVoice(tid);
  }

  function buildPosterDataUrl() {
    flushRender();
    const bird = getBirds()[currentBirdId] || { name: "Pajarito" };
    const out = document.createElement("canvas"); out.width = CW; out.height = CH;
    const ctx = out.getContext("2d");
    if (activeTpl) ctx.drawImage(activeTpl.bgFrame, 0, 0);
    ctx.drawImage(paintCanvas, 0, 0);
    if (activeTpl) ctx.drawImage(activeTpl.overlay, 0, 0);
    ctx.fillStyle = "rgba(255,255,255,0.92)"; ctx.strokeStyle = "#f59e0b"; ctx.lineWidth = 4;
    const bw = 360, bh = 44, bx = (CW - bw) / 2, by = CH - 58;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(bx, by, bw, bh, 22) : ctx.rect(bx, by, bw, bh);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#b45309"; ctx.font = "bold 20px 'Fredoka One','Nunito',sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(`🎨 Mi ${bird.name} — Pajaritos de Pinamar`, CW / 2, by + bh / 2);
    return out.toDataURL("image/png");
  }

  function buildLandscapeSpriteDataUrl() {
    flushRender();
    const birdOnly = document.createElement("canvas"); birdOnly.width = CW; birdOnly.height = CH;
    const bCtx = birdOnly.getContext("2d");
    bCtx.drawImage(paintCanvas, 0, 0);
    if (activeTpl) bCtx.drawImage(activeTpl.overlay, 0, 0);
    const t = activeTpl.spriteTransform;
    const inv = E.computeInverseSpriteRect(t.origW, t.origH, t.drawX, t.drawY, t.drawW, t.drawH);
    const sp = document.createElement("canvas"); sp.width = t.origW; sp.height = t.origH;
    sp.getContext("2d").drawImage(birdOnly, 0, 0, CW, CH, inv.dx, inv.dy, inv.dw, inv.dh);
    return sp.toDataURL("image/png");
  }

  function spawnConfetti() {
    const ws = document.getElementById("cg-workshop");
    if (!ws) return;
    const colors = ["#ef233c", "#ffd60a", "#2ecc71", "#38bdf8", "#f472b6", "#a855f7", "#fb923c"];
    for (let i = 0; i < 36; i++) {
      const p = document.createElement("div"); p.className = "cg-confetti";
      p.style.backgroundColor = colors[i % colors.length];
      p.style.left = `${20 + Math.random() * 60}%`; p.style.top = `${15 + Math.random() * 25}%`;
      p.style.setProperty("--dx", `${(Math.random() - 0.5) * 420}px`);
      p.style.setProperty("--dy", `${160 + Math.random() * 320}px`);
      p.style.setProperty("--rot", `${(Math.random() - 0.5) * 720}deg`);
      ws.appendChild(p); setTimeout(() => p.remove(), 1850);
    }
  }

  /* ==========================================================================
     DOM CONSTRUCTION (BUILT ONCE, O(1) UPDATES) & POINTER PAINTING
     ========================================================================== */
  function ensureInitialized() {
    if (document.getElementById("coloring-modal")) return;
    const modal = document.createElement("div");
    modal.id = "coloring-modal"; modal.className = "app-modal";
    modal.setAttribute("role", "dialog"); modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-label", "Taller de Pintura para Niños");
    modal.innerHTML = `
      <div class="cg-workshop" id="cg-workshop">
        <div class="cg-header">
          <div class="cg-header-title"><span>🎨</span><span class="cg-title-sub">Taller:</span><span id="cg-current-bird-title">Hornero</span></div>
          <div class="cg-header-actions">
            <button type="button" class="cg-hdr-btn cg-btn-sing" id="cg-btn-sing"><span>🔊</span><span>Escuchar Canto</span></button>
            <button type="button" class="cg-hdr-btn cg-btn-finish" id="cg-btn-finish"><span>🎉</span><span>¡Terminé!</span></button>
            <button type="button" class="cg-hdr-btn cg-btn-close" id="cg-btn-close" aria-label="Cerrar Taller">✕</button>
          </div>
        </div>
        <div class="cg-carousel-wrap">
          <button type="button" class="cg-carousel-nav" id="cg-strip-prev" aria-label="Anterior">◀</button>
          <div class="cg-bird-strip" id="cg-bird-strip"></div>
          <button type="button" class="cg-carousel-nav" id="cg-strip-next" aria-label="Siguiente">▶</button>
        </div>
        <div class="cg-workspace">
          <div class="cg-tools-bar" id="cg-tools-bar">
            <button type="button" class="cg-tool-btn active" data-tool="brush"><span class="cg-tool-emoji">🖌️</span><span>Pincel</span></button>
            <button type="button" class="cg-tool-btn" data-tool="crayon"><span class="cg-tool-emoji">🖍️</span><span>Crayón Grueso</span></button>
            <button type="button" class="cg-tool-btn" data-tool="bucket"><span class="cg-tool-emoji">🪣</span><span>Pintar Zona</span></button>
            <button type="button" class="cg-tool-btn" data-tool="rainbow"><span class="cg-tool-emoji">🌈</span><span>Arcoíris</span></button>
            <button type="button" class="cg-tool-btn" data-tool="eraser"><span class="cg-tool-emoji">🧽</span><span>Goma</span></button>
            <button type="button" class="cg-tool-btn" id="cg-btn-undo"><span class="cg-tool-emoji">↩️</span><span>Deshacer</span></button>
            <button type="button" class="cg-tool-btn" id="cg-btn-clear"><span class="cg-tool-emoji">🗑️</span><span>Borrar Todo</span></button>
          </div>
          <div class="cg-stage-wrap" id="cg-stage-wrap">
            <div class="cg-ref-card" id="cg-ref-card" title="Toca para ver más grande el modelo real">
              <img id="cg-ref-img" src="assets_mobile/hornero_reposo_trans.webp?v=20" alt="Modelo de referencia">
              <span>⭐ Modelo Real</span>
            </div>
            <div class="cg-magic-badge" id="cg-magic-badge">✨ No se sale de la raya</div>
            <canvas id="cg-display-canvas" width="600" height="600"></canvas>
          </div>
          <div class="cg-palette-bar" id="cg-palette-bar"></div>
        </div>
        <div class="cg-celebration-overlay" id="cg-celebration-overlay">
          <div class="cg-celebration-card">
            <h3 id="cg-celebration-title">¡Qué lindo te quedó el Hornero! 🎉</h3>
            <img id="cg-celebration-img" class="cg-celebration-preview" alt="Tu pájaro pintado">
            <div class="cg-celebration-actions">
              <button type="button" class="cg-cel-btn cg-cel-landscape" id="cg-btn-use-in-landscape"><span>✨</span><span>Usar mi Pájaro Pintado en el Paisaje</span></button>
              <button type="button" class="cg-cel-btn cg-cel-download" id="cg-btn-save-png"><span>💾</span><span>Guardar Dibujo (PNG)</span></button>
              <button type="button" class="cg-cel-btn cg-cel-back" id="cg-btn-keep-painting"><span>🎨</span><span>Seguir Pintando</span></button>
            </div>
          </div>
        </div>
      </div>`;
    document.body.appendChild(modal);

    const stop = (e) => e.stopPropagation();
    ["pointerdown", "pointermove", "pointerup", "wheel", "touchstart", "touchmove", "touchend", "dblclick"].forEach((ev) =>
      modal.addEventListener(ev, stop, { passive: false })
    );

    // Populate bird carousel ONCE
    const strip = document.getElementById("cg-bird-strip"), birds = getBirds();
    const sFrag = document.createDocumentFragment();
    E.BIRD_IDS.forEach((id) => {
      const b = birds[id];
      const pill = document.createElement("button");
      pill.type = "button"; pill.className = "cg-bird-pill"; pill.dataset.birdId = id;
      pill.innerHTML = `<img src="${getOrigSprite(id)}" alt="${b.name}"><span>${b.name}</span><span class="cg-done-dot" style="display:none">🎨</span>`;
      pill.addEventListener("click", () => {
        if (id !== currentBirdId) loadBirdIntoWorkshop(id, true);
        else { popTone(700, 0.1); playCurrentBirdSongInWorkshop(2500); }
      });
      pillMap[id] = { pill, dot: pill.querySelector(".cg-done-dot") };
      sFrag.appendChild(pill);
    });
    strip.appendChild(sFrag);

    // Populate color palette ONCE
    const bar = document.getElementById("cg-palette-bar");
    const pFrag = document.createDocumentFragment();
    COLOR_PALETTE.forEach((sw, idx) => {
      const btn = document.createElement("button");
      btn.type = "button"; btn.className = "cg-swatch";
      btn.style.backgroundColor = sw.hex; btn.title = sw.name; btn.setAttribute("aria-label", sw.name);
      const star = document.createElement("span"); star.className = "cg-swatch-star"; star.textContent = "⭐"; star.style.display = "none";
      btn.appendChild(star);
      btn.addEventListener("click", () => {
        currentColor = sw;
        if (currentTool === "eraser" || currentTool === "rainbow") setActiveTool("brush");
        else updatePaletteActiveO1();
        popTone(460 + idx * 28, 0.12);
      });
      swatchItems.push({ swatch: sw, btn, star });
      pFrag.appendChild(btn);
    });
    bar.appendChild(pFrag);

    displayCanvas = document.getElementById("cg-display-canvas");
    displayCtx = displayCanvas.getContext("2d");
    toolBtns = Array.from(document.querySelectorAll("#cg-tools-bar .cg-tool-btn[data-tool]"));
    window.addEventListener("resize", () => { cachedRect = null; });
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => { cachedRect = null; }).observe(displayCanvas);
    }

    const getPt = (e) => {
      if (!cachedRect || cachedRect.width <= 0) refreshCanvasRect();
      const r = cachedRect;
      const cx = e.touches && e.touches[0] ? e.touches[0].clientX : e.clientX;
      const cy = e.touches && e.touches[0] ? e.touches[0].clientY : e.clientY;
      return { x: ((cx - r.left) * CW) / Math.max(1, r.width), y: ((cy - r.top) * CH) / Math.max(1, r.height) };
    };

    const drawSeg = (a, b) => {
      if (!activeTpl || !activeSlot) return;
      let rgb = currentColor.rgb, rad = 10, alpha = 255, jitter = 0;
      if (currentTool === "eraser") { rgb = [255, 255, 255]; rad = 17; }
      else if (currentTool === "rainbow") { rainbowHue = (rainbowHue + 9) % 360; rgb = hslToRgb(rainbowHue); rad = 14; }
      else if (currentTool === "crayon") { rad = 21; alpha = 235; jitter = 5; }
      const dirty = E.stampBrushSegment(paintU32, activeTpl.silhouetteMask, a.x, a.y, b.x, b.y, rad, rgb, alpha, jitter);
      if (dirty) {
        activeSlot.pure = false; activeSlot.blank = false;
        if (!strokeDirty) strokeDirty = { minX: dirty.minX, minY: dirty.minY, maxX: dirty.maxX, maxY: dirty.maxY };
        else {
          if (dirty.minX < strokeDirty.minX) strokeDirty.minX = dirty.minX;
          if (dirty.minY < strokeDirty.minY) strokeDirty.minY = dirty.minY;
          if (dirty.maxX > strokeDirty.maxX) strokeDirty.maxX = dirty.maxX;
          if (dirty.maxY > strokeDirty.maxY) strokeDirty.maxY = dirty.maxY;
        }
        if (currentTool !== "eraser") paintedBirdsSet.add(currentBirdId);
        markDirty(dirty.minX, dirty.minY, dirty.maxX, dirty.maxY);
      }
    };

    displayCanvas.addEventListener("pointerdown", (e) => {
      e.preventDefault(); e.stopPropagation();
      const pt = getPt(e);
      if (!activeTpl || !activeSlot) return;
      if (currentTool === "bucket") {
        const res = E.floodFillPixels(paintU32, activeTpl, pt.x, pt.y, currentColor.rgb, activeSlot.pure);
        if (!res) { popTone(260, 0.12, "triangle"); return; }
        if (!res.changed) return;
        if (res.reg) pushUndo({ type: "region", reg: res.reg, prevCol: res.prevCol, blank: activeSlot.blank });
        else pushUndo();
        activeSlot.pure = res.pureRegions; activeSlot.blank = false;
        paintedBirdsSet.add(currentBirdId);
        markDirty(res.minX, res.minY, res.maxX, res.maxY);
        playSfx([[440, 440, 0, 0.18, 0.2], [554.37, 554.37, 0.045, 0.18, 0.2], [659.25, 659.25, 0.09, 0.18, 0.2], [880, 880, 0.135, 0.18, 0.2]], "triangle");
        updateCarouselActiveO1();
        return;
      }
      // Snapshot into reusable pre-allocated strokeBackupU32 (ZERO allocation on pointerdown!)
      const s = activeTpl.roi.rowStart, ev = activeTpl.roi.rowEnd;
      strokeBackupU32.set(paintU32.subarray(s, ev), s);
      strokeDirty = null;
      strokePrevPure = activeSlot.pure; strokePrevBlank = activeSlot.blank;
      isDrawing = true; lastPt = pt;
      drawSeg(pt, pt);
      try { displayCanvas.setPointerCapture && displayCanvas.setPointerCapture(e.pointerId); } catch (_) {}
    });

    displayCanvas.addEventListener("pointermove", (e) => {
      if (!isDrawing || !lastPt) return;
      e.preventDefault(); e.stopPropagation();
      const pt = getPt(e);
      drawSeg(lastPt, pt);
      lastPt = pt;
    });

    const finishStroke = () => {
      if (!isDrawing) return;
      isDrawing = false; lastPt = null;
      if (strokeDirty && activeSlot) {
        // Store compact dirty-rect patch undo (~15 KB instead of 1.44 MB!)
        const x = strokeDirty.minX, y = strokeDirty.minY;
        const w = strokeDirty.maxX - x + 1, h = strokeDirty.maxY - y + 1;
        const patch = new Uint32Array(w * h);
        for (let r = 0; r < h; r++) patch.set(strokeBackupU32.subarray((y + r) * CW + x, (y + r) * CW + x + w), r * w);
        pushUndo({ type: "patch", x, y, w, h, pure: strokePrevPure, blank: strokePrevBlank, data: patch });
        strokeDirty = null;
      }
      updateCarouselActiveO1();
    };
    displayCanvas.addEventListener("pointerup", finishStroke);
    displayCanvas.addEventListener("pointercancel", finishStroke);

    toolBtns.forEach((btn) => btn.addEventListener("click", () => { setActiveTool(btn.dataset.tool); popTone(540, 0.1); }));

    document.getElementById("cg-btn-undo").addEventListener("click", () => {
      if (!undoStack.length || !activeTpl || !activeSlot) { popTone(240, 0.12, "triangle"); return; }
      const prev = undoStack.pop();
      if (prev.type === "region") {
        const spans = prev.reg.flatSpans;
        for (let k = 0; k < spans.length; k += 2) paintU32.fill(prev.prevCol, spans[k], spans[k + 1]);
        activeSlot.blank = prev.blank;
        markDirty(prev.reg.minX, prev.reg.minY, prev.reg.maxX, prev.reg.maxY);
      } else if (prev.type === "patch") {
        for (let r = 0; r < prev.h; r++) paintU32.set(prev.data.subarray(r * prev.w, (r + 1) * prev.w), (prev.y + r) * CW + prev.x);
        activeSlot.pure = prev.pure; activeSlot.blank = prev.blank;
        markDirty(prev.x, prev.y, prev.x + prev.w - 1, prev.y + prev.h - 1);
      } else {
        paintU32.set(prev.data, prev.s);
        activeSlot.pure = prev.pure; activeSlot.blank = prev.blank;
        markDirty(activeTpl.roi.minX, activeTpl.roi.minY, activeTpl.roi.maxX, activeTpl.roi.maxY);
      }
      popTone(420, 0.12);
    });

    document.getElementById("cg-btn-clear").addEventListener("click", () => {
      if (!activeTpl || !activeSlot || activeSlot.blank) { popTone(350, 0.12, "triangle"); return; }
      pushUndo();
      E.resetPaintBufferFast(paintU32, activeTpl);
      activeSlot.pure = true; activeSlot.blank = true;
      markDirty(activeTpl.roi.minX, activeTpl.roi.minY, activeTpl.roi.maxX, activeTpl.roi.maxY);
      popTone(350, 0.18, "triangle");
    });

    document.getElementById("cg-ref-card").addEventListener("click", (e) => { e.currentTarget.classList.toggle("zoomed"); popTone(680, 0.12); });
    document.getElementById("cg-strip-prev").addEventListener("click", () => strip.scrollBy({ left: -220, behavior: "smooth" }));
    document.getElementById("cg-strip-next").addEventListener("click", () => strip.scrollBy({ left: 220, behavior: "smooth" }));
    document.getElementById("cg-btn-sing").addEventListener("click", () => playCurrentBirdSongInWorkshop());
    document.getElementById("cg-btn-close").addEventListener("click", () => window.closeColoringGame());
    document.getElementById("cg-btn-keep-painting").addEventListener("click", () => {
      document.getElementById("cg-celebration-overlay").classList.remove("open"); popTone(520, 0.1);
    });
    document.getElementById("cg-btn-finish").addEventListener("click", () => {
      paintedBirdsSet.add(currentBirdId); updateCarouselActiveO1();
      const b = getBirds()[currentBirdId] || { name: "Pajarito" };
      document.getElementById("cg-celebration-title").textContent = `¡Qué lindo te quedó el ${b.name}! 🎉`;
      document.getElementById("cg-celebration-img").src = buildPosterDataUrl();
      document.getElementById("cg-celebration-overlay").classList.add("open");
      fanfare(); spawnConfetti();
    });
    document.getElementById("cg-btn-save-png").addEventListener("click", () => {
      const a = document.createElement("a"); a.href = buildPosterDataUrl();
      a.download = `pajarito_${currentBirdId}_pintado.png`;
      document.body.appendChild(a); a.click(); a.remove(); fanfare();
    });
    document.getElementById("cg-btn-use-in-landscape").addEventListener("click", () => {
      if (!activeTpl) return;
      const url = buildLandscapeSpriteDataUrl(), b = getBirds()[currentBirdId];
      if (b) { if (!b._origReposo) b._origReposo = b.reposo; b.reposo = url; }
      const img = document.getElementById(`img-${currentBirdId}`);
      if (img) img.src = url;
      document.getElementById("cg-celebration-overlay").classList.remove("open");
      window.closeColoringGame();
      if (window.zoomToBird) setTimeout(() => window.zoomToBird(currentBirdId), 180);
      if (window.showGlobalToast && b) window.showGlobalToast(`✨ ¡Tu ${b.name} pintado ya está posado en el paisaje de Pinamar! 🎨🐦`);
    });
  }

  window.stopWorkshopPreviewSong = stopWorkshopPreviewSong;
  window.openColoringGame = function (initialBirdId) {
    ensureInitialized();
    if (window.closeMenu) window.closeMenu();
    const ov = document.getElementById("cg-celebration-overlay");
    if (ov) ov.classList.remove("open");
    const target = initialBirdId && getBirds()[initialBirdId] ? initialBirdId : currentBirdId || "hornero";
    document.getElementById("coloring-modal").classList.add("open");
    cachedRect = null;
    loadBirdIntoWorkshop(target, true);
    requestAnimationFrame(refreshCanvasRect);
  };
  window.closeColoringGame = function () {
    stopWorkshopPreviewSong();
    const m = document.getElementById("coloring-modal"), ov = document.getElementById("cg-celebration-overlay");
    if (m) m.classList.remove("open");
    if (ov) ov.classList.remove("open");
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ensureInitialized);
  else ensureInitialized();
})();
