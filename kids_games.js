/* ============================================================================
   PAJARITOS DE PINAMAR — SALA DE MINIJUEGOS INFANTILES 3+ (v28)
   3 minigames (¿Quién Canta?, Memoria, ¿Dónde Está?) with monotonic sessionGen
   timer isolation (proved in Z3 INV-13B) and zero duplicated data/CSS/synth.
   ============================================================================ */
(function () {
  "use strict";
  const E = window.PajaritosEngine;
  const getBirds = () => window.BIRDS || E.buildBirds();
  const playSfx = (notes, wave) => E.playTones(window.getSharedAudioCtx && window.getSharedAudioCtx(true), notes, wave);
  const sfxError = () => playSfx([[310, 220, 0, 0.25, 0.18, "sine"]]);
  const sfxFlip = () => playSfx([[440, 620, 0, 0.1, 0.14, "sine"]]);
  const sfxSuccess = () => playSfx([[523.25, 523.25, 0, 0.35, 0.22], [659.25, 659.25, 0.075, 0.35, 0.22], [783.99, 783.99, 0.15, 0.35, 0.22], [1046.5, 1046.5, 0.225, 0.35, 0.22]], "triangle");
  const sfxTrophy = () => playSfx([[523.25, 523.25, 0, 0.14, 0.26], [659.25, 659.25, 0.12, 0.14, 0.26], [783.99, 783.99, 0.24, 0.14, 0.26], [1046.5, 1046.5, 0.38, 0.45, 0.26]], "triangle");

  let activeAudio = null, activeAudioId = null, activeStopTimer = null;
  let currentTab = "who", whereBound = false;

  // Monotonic session generation counters (INV-13B: stale timers can NEVER mutate a restarted game!)
  const who = { gen: 0, maxRounds: 5, stars: 0, targetId: null, choices: [], answered: false, deck: [] };
  const mem = { gen: 0, pairCount: 3, cards: [], flipped: [], matched: new Set(), locked: false };
  const where = { gen: 0, active: false, stars: 0, maxRounds: 5, targetId: null, deck: [], waitingNext: false };

  function stopActiveQuizSong() {
    if (activeStopTimer) { clearTimeout(activeStopTimer); activeStopTimer = null; }
    if (activeAudio) {
      if (!window.isSinging || !activeAudioId || !window.isSinging[activeAudioId]) {
        try { activeAudio.pause(); activeAudio.currentTime = 0; } catch (_) {}
      }
      activeAudio = null; activeAudioId = null;
    }
    const btn = document.getElementById("kg-who-speaker-btn");
    if (btn) btn.classList.remove("is-playing");
  }

  function playSongSnippet(birdId, ms = 4200) {
    stopActiveQuizSong();
    if (window.getSharedAudioCtx) window.getSharedAudioCtx(true);
    const bird = getBirds()[birdId];
    if (!bird) return;
    if (window.isSinging && window.toggleBird) {
      E.BIRD_IDS.forEach((id) => { if (window.isSinging[id]) window.toggleBird(id, false); });
    }
    const audio = (window.audioElements && window.audioElements[birdId]) || (bird.audioSrc ? new Audio(bird.audioSrc) : null);
    if (!audio) return;
    activeAudio = audio; activeAudioId = birdId;
    const btn = document.getElementById("kg-who-speaker-btn");
    if (btn) btn.classList.add("is-playing");
    try {
      audio.volume = 1; audio.currentTime = 0;
      const p = audio.play();
      if (p && p.catch) p.catch(() => btn && btn.classList.remove("is-playing"));
    } catch (_) {}
    if (ms > 0) activeStopTimer = setTimeout(stopActiveQuizSong, ms);
  }

  const speakSafe = (id) => { if (window.playBirdVoice) { try { window.playBirdVoice(id); } catch (_) {} } };

  const SHORTCUTS_HTML = `
    <div class="kg-shortcuts-bar">
      <button type="button" class="kg-shortcut-card kg-shortcut-paint" id="kg-goto-paint"><span class="kg-shortcut-icon">🎨</span><div><span class="kg-shortcut-title">Pintar Pajaritos</span><span class="kg-shortcut-desc">Coloreá sin salirte de la raya</span></div></button>
      <button type="button" class="kg-shortcut-card kg-shortcut-feed" id="kg-goto-feed"><span class="kg-shortcut-icon">🌾</span><div><span class="kg-shortcut-title">Dar de Comer</span><span class="kg-shortcut-desc">Alimentá a las 15 aves en el mapa</span></div></button>
      <button type="button" class="kg-shortcut-card kg-shortcut-where" id="kg-goto-where"><span class="kg-shortcut-icon">🕵️</span><div><span class="kg-shortcut-title">¿Dónde Está?</span><span class="kg-shortcut-desc">Buscá al pajarito en el paisaje</span></div></button>
    </div>`;

  function bindShortcuts(box) {
    const bp = box.querySelector("#kg-goto-paint");
    if (bp) bp.addEventListener("click", () => { closeKidsGamesModal(); window.openColoringGame && window.openColoringGame(); });
    const bf = box.querySelector("#kg-goto-feed");
    if (bf) bf.addEventListener("click", () => {
      closeKidsGamesModal(); stopWhereIsGame();
      if (window.toggleFeedMode && !window.feedMode) window.toggleFeedMode();
    });
    const bw = box.querySelector("#kg-goto-where");
    if (bw) bw.addEventListener("click", startWhereIsGame);
  }

  /* ==========================================================================
     GAME 1: 👂 ¿QUIÉN CANTA?
     ========================================================================== */
  function startWhoSingsGame() {
    who.gen++; who.stars = 0; who.deck = E.shuffle(E.BIRD_IDS);
    nextWhoRound();
  }

  function nextWhoRound() {
    const body = document.getElementById("kg-body-content");
    if (!body) return;
    const gen = who.gen;
    if (who.stars >= who.maxRounds) {
      stopActiveQuizSong(); sfxTrophy();
      body.innerHTML = `<div class="kg-trophy-box"><div class="kg-trophy-icon">🏆🌟</div><div class="kg-trophy-title">¡Súper Oído Musical!</div><div class="kg-trophy-sub">¡Adivinaste los 5 cantos de los pajaritos de Pinamar! 🐦🎶</div><div style="font-size:2rem;letter-spacing:6px">⭐⭐⭐⭐⭐</div><button type="button" class="kg-play-again-btn" id="kg-who-restart">🌟 ¡Jugar Otra Vez!</button></div>${SHORTCUTS_HTML}`;
      body.querySelector("#kg-who-restart").addEventListener("click", startWhoSingsGame);
      bindShortcuts(body);
      return;
    }
    who.answered = false;
    const birds = getBirds();
    const round = E.nextWhoRound(Object.keys(birds), who.deck);
    who.targetId = round.targetId; who.choices = round.choices; who.deck = round.deck;
    const starsStr = "⭐".repeat(who.stars) + "☆".repeat(Math.max(0, who.maxRounds - who.stars));
    body.innerHTML = `
      <div class="kg-status-bar">
        <div class="kg-stars-pill" id="kg-who-stars-pill"><span>${starsStr}</span><span>(${who.stars}/${who.maxRounds})</span></div>
        <div class="kg-feedback-msg" id="kg-who-feedback">👂 ¡Escuchá el canto y tocá el pajarito que canta!</div>
      </div>
      <div class="kg-speaker-zone"><button type="button" class="kg-speaker-btn" id="kg-who-speaker-btn"><span style="font-size:1.6rem">🔊</span><span>Escuchar de nuevo</span></button></div>
      <div class="kg-choices-grid" id="kg-who-choices">${who.choices.map((cid) => {
        const b = birds[cid];
        return `<div class="kg-bird-card" data-bird-id="${b.id}" role="button" tabindex="0"><div class="kg-bird-card-img-wrap"><img class="kg-bird-card-img" src="${b.reposo}" alt="${b.name}"></div><div class="kg-bird-card-name">${b.name}</div></div>`;
      }).join("")}</div>${SHORTCUTS_HTML}`;

    document.getElementById("kg-who-speaker-btn").addEventListener("click", () => playSongSnippet(who.targetId, 4500));
    body.querySelectorAll(".kg-bird-card").forEach((card) => card.addEventListener("click", () => handleWhoTap(card, gen)));
    bindShortcuts(body);
    setTimeout(() => {
      const m = document.getElementById("kids-games-modal");
      if (who.gen === gen && m && m.classList.contains("open") && currentTab === "who") playSongSnippet(who.targetId, 4500);
    }, 30);
  }

  function handleWhoTap(card, gen) {
    if (who.answered || who.gen !== gen) return;
    const cid = card.dataset.birdId, fb = document.getElementById("kg-who-feedback");
    if (cid === who.targetId) {
      who.answered = true; who.stars++;
      card.classList.add("kg-card-correct");
      sfxSuccess(); playSongSnippet(cid, 1650); speakSafe(cid);
      const b = getBirds()[cid];
      if (fb) { fb.textContent = `🎉 ¡Muy bien! ¡Es el ${b ? b.name : "Pajarito"}! ⭐`; fb.style.color = "#15803d"; }
      const pill = document.getElementById("kg-who-stars-pill");
      if (pill) pill.innerHTML = `<span>${"⭐".repeat(who.stars) + "☆".repeat(Math.max(0, who.maxRounds - who.stars))}</span><span>(${who.stars}/${who.maxRounds})</span>`;
      setTimeout(() => {
        const m = document.getElementById("kids-games-modal");
        if (who.gen === gen && m && m.classList.contains("open") && currentTab === "who") nextWhoRound();
      }, 1900);
    } else {
      card.classList.remove("kg-card-wrong");
      requestAnimationFrame(() => card.classList.add("kg-card-wrong"));
      sfxError();
      if (fb) { fb.textContent = "¡Casi! Probá con otro pajarito 🐦"; fb.style.color = "#c2410c"; }
    }
  }

  /* ==========================================================================
     GAME 2: 🃏 MEMORIA DE PAJARITOS (INV-13B SESSION-GEN GUARDED!)
     ========================================================================== */
  function startMemoryGame(pairCount) {
    stopActiveQuizSong();
    mem.gen++;
    if (pairCount) mem.pairCount = pairCount;
    mem.flipped = []; mem.matched = new Set(); mem.locked = false;
    mem.cards = E.createMemoryDeck(Object.values(getBirds()), mem.pairCount);
    renderMemoryBoard();
  }

  function renderMemoryBoard() {
    const body = document.getElementById("kg-body-content");
    if (!body) return;
    const gen = mem.gen, done = mem.matched.size, total = mem.pairCount;
    if (done >= total) {
      sfxTrophy();
      body.innerHTML = `<div class="kg-trophy-box"><div class="kg-trophy-icon">🏆🃏</div><div class="kg-trophy-title">¡Memoria de Campeón!</div><div class="kg-trophy-sub">¡Encontraste todas las ${total} parejas de pajaritos! 🎉</div><div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center"><button type="button" class="kg-play-again-btn" id="kg-mem-again-3">🐣 Jugar 6 Cartas (3+)</button><button type="button" class="kg-play-again-btn" id="kg-mem-again-6" style="background:linear-gradient(135deg,#8b5cf6,#6d28d9)">🦅 Jugar 12 Cartas (5+)</button></div></div>${SHORTCUTS_HTML}`;
      body.querySelector("#kg-mem-again-3").addEventListener("click", () => startMemoryGame(3));
      body.querySelector("#kg-mem-again-6").addEventListener("click", () => startMemoryGame(6));
      bindShortcuts(body);
      return;
    }
    body.innerHTML = `
      <div class="kg-status-bar">
        <div class="kg-memory-controls">
          <button type="button" class="kg-diff-btn ${total === 3 ? "active" : ""}" id="kg-diff-3">🐣 Pequeños (3+ años · 6 cartas)</button>
          <button type="button" class="kg-diff-btn ${total === 6 ? "active" : ""}" id="kg-diff-6">🦅 Exploradores (5+ años · 12 cartas)</button>
        </div>
        <div class="kg-stars-pill" id="kg-mem-score">⭐ Parejas: ${done} / ${total}</div>
      </div>
      <div class="kg-memory-grid pairs-${total}" id="kg-mem-grid">${mem.cards.map((c, idx) =>
        `<div class="kg-mem-card ${mem.flipped.includes(idx) ? "flipped" : ""} ${mem.matched.has(c.id) ? "matched" : ""}" data-idx="${idx}"><div class="kg-mem-inner"><div class="kg-mem-face kg-mem-front">🐣</div><div class="kg-mem-face kg-mem-back"><img class="kg-mem-img" src="${c.reposo}" alt="${c.name}"><div class="kg-mem-name">${c.name}</div></div></div></div>`
      ).join("")}</div>${SHORTCUTS_HTML}`;
    body.querySelector("#kg-diff-3").addEventListener("click", () => startMemoryGame(3));
    body.querySelector("#kg-diff-6").addEventListener("click", () => startMemoryGame(6));
    body.querySelector("#kg-mem-grid").addEventListener("click", (e) => {
      const cardEl = e.target.closest(".kg-mem-card");
      if (cardEl) handleMemoryTap(parseInt(cardEl.dataset.idx, 10), cardEl, gen);
    });
    bindShortcuts(body);
  }

  function handleMemoryTap(idx, cardEl, gen) {
    if (mem.locked || mem.gen !== gen) return;
    const card = mem.cards[idx];
    if (!card || mem.matched.has(card.id) || mem.flipped.includes(idx)) return;
    sfxFlip(); mem.flipped.push(idx); cardEl.classList.add("flipped");
    if (mem.flipped.length === 1) { playSongSnippet(card.id, 1400); return; }
    mem.locked = true;
    const [i1, i2] = mem.flipped, c1 = mem.cards[i1], c2 = mem.cards[i2];
    if (c1.id === c2.id) {
      mem.matched.add(c1.id); mem.flipped = []; mem.locked = false;
      sfxSuccess(); playSongSnippet(c1.id, 2600); speakSafe(c1.id);
      const grid = document.getElementById("kg-mem-grid");
      if (grid) grid.querySelectorAll(`.kg-mem-card[data-idx="${i1}"],.kg-mem-card[data-idx="${i2}"]`).forEach((el) => el.classList.add("matched"));
      const sc = document.getElementById("kg-mem-score");
      if (sc) sc.textContent = `⭐ Parejas: ${mem.matched.size} / ${mem.pairCount}`;
      if (mem.matched.size >= mem.pairCount) {
        setTimeout(() => {
          const m = document.getElementById("kids-games-modal");
          if (mem.gen === gen && m && m.classList.contains("open") && currentTab === "memory") renderMemoryBoard();
        }, 1400);
      }
    } else {
      setTimeout(() => {
        if (mem.gen !== gen) return; // FIX INV-13B: stale mismatch timer ignored on restarted games!
        const grid = document.getElementById("kg-mem-grid");
        if (grid) grid.querySelectorAll(`.kg-mem-card[data-idx="${i1}"],.kg-mem-card[data-idx="${i2}"]`).forEach((el) => el.classList.remove("flipped"));
        mem.flipped = []; mem.locked = false;
      }, 950);
    }
  }

  /* ==========================================================================
     GAME 3: 🕵️ ¿DÓNDE ESTÁ?
     ========================================================================== */
  const clearHints = () => document.querySelectorAll(".bird-perch.kg-target-hint-ring").forEach((el) => el.classList.remove("kg-target-hint-ring"));

  function startWhereIsGame() {
    ensureDomCreated(); stopActiveQuizSong();
    const m = document.getElementById("kids-games-modal"); if (m) m.classList.remove("open");
    if (window.feedMode && window.toggleFeedMode) window.toggleFeedMode();
    if (window.hasFlown && window.recallAllBirds && E.BIRD_IDS.some((id) => window.hasFlown[id])) window.recallAllBirds();
    if (window.resetZoom) window.resetZoom();
    where.gen++; where.active = true; where.stars = 0; where.waitingNext = false;
    where.deck = E.shuffle(E.BIRD_IDS);
    document.getElementById("kids-where-hud").classList.add("active");
    pickNextWhereBird();
  }

  function stopWhereIsGame() {
    where.gen++; where.active = false; where.waitingNext = false;
    clearHints();
    const hud = document.getElementById("kids-where-hud"); if (hud) hud.classList.remove("active");
    if (window.resetZoom) window.resetZoom();
  }

  function pickNextWhereBird() {
    clearHints(); where.waitingNext = false;
    const birds = getBirds();
    if (!where.deck.length) where.deck = E.shuffle(Object.keys(birds));
    where.targetId = where.deck.pop();
    const b = birds[where.targetId];
    if (!b) return;
    const img = document.getElementById("kg-where-img"), pr = document.getElementById("kg-where-prompt"), st = document.getElementById("kg-where-stars");
    if (img) { img.src = b.reposo; img.alt = b.name; }
    if (pr) { pr.textContent = `🔍 ¡Buscá y tocá al ${b.name} en el paisaje!`; pr.style.color = "#1e293b"; }
    if (st) st.textContent = `⭐ ${where.stars} / ${where.maxRounds} encontrados`;
    playSongSnippet(where.targetId, 2400); speakSafe(where.targetId);
  }

  function giveWhereHint() {
    if (!where.active || !where.targetId) return;
    clearHints();
    const p = document.getElementById(`perch-${where.targetId}`); if (p) p.classList.add("kg-target-hint-ring");
    if (window.zoomToBird) window.zoomToBird(where.targetId);
    playSongSnippet(where.targetId, 2800);
    const b = getBirds()[where.targetId], pr = document.getElementById("kg-where-prompt");
    if (pr && b) { pr.textContent = `💡 ¡Miralo ahí brillando! ¡Tocá al ${b.name}!`; pr.style.color = "#d97706"; }
  }

  function bindWhereListener() {
    if (whereBound) return; whereBound = true;
    const stageEl = document.getElementById("world-stage") || document;
    stageEl.addEventListener("pointerdown", (e) => {
      if (!where.active) return;
      const perch = e.target.closest && e.target.closest(".bird-perch");
      if (!perch) return;
      const bid = perch.dataset.bird || (perch.id || "").replace("perch-", "");
      if (!bid) return;
      e.stopPropagation();
      if (where.waitingNext) return;
      const birds = getBirds(), pr = document.getElementById("kg-where-prompt"), st = document.getElementById("kg-where-stars");
      if (bid === where.targetId) {
        const gen = where.gen;
        where.waitingNext = true; where.stars++; clearHints();
        sfxSuccess(); playSongSnippet(bid, 2300); speakSafe(bid);
        window.zoomToBird && window.zoomToBird(bid);
        window.showBirdToast && window.showBirdToast(bid);
        if (window.spawnMusicNote) { window.spawnMusicNote(bid); setTimeout(() => window.spawnMusicNote(bid), 250); }
        if (pr && birds[bid]) { pr.textContent = `🎉 ¡Excelente! ¡Encontraste al ${birds[bid].name}! ⭐`; pr.style.color = "#15803d"; }
        if (st) st.textContent = `⭐ ${where.stars} / ${where.maxRounds} encontrados`;
        setTimeout(() => {
          if (!where.active || where.gen !== gen) return;
          if (where.stars >= where.maxRounds) { stopWhereIsGame(); openKidsGamesModal("where-win"); }
          else {
            window.resetZoom && window.resetZoom();
            setTimeout(() => { if (where.active && where.gen === gen) pickNextWhereBird(); }, 450);
          }
        }, 2100);
      } else {
        sfxError();
        if (pr && birds[bid] && birds[where.targetId]) {
          pr.textContent = `¡Ese es el ${birds[bid].name}! Buscá al ${birds[where.targetId].name} 🔍`;
          pr.style.color = "#c2410c";
        }
      }
    }, true);
    stageEl.addEventListener("click", (e) => {
      if (where.active && e.target.closest && e.target.closest(".bird-perch")) { e.stopPropagation(); e.preventDefault(); }
    }, true);
  }

  /* ==========================================================================
     MODAL DOM, NAVIGATION & PUBLIC API
     ========================================================================== */
  function ensureDomCreated() {
    if (!document.getElementById("kids-games-modal")) {
      const m = document.createElement("div");
      m.id = "kids-games-modal"; m.className = "app-modal";
      m.setAttribute("role", "dialog"); m.setAttribute("aria-modal", "true");
      m.setAttribute("aria-label", "Sala de Minijuegos Infantiles 3+");
      m.innerHTML = `<div class="kg-container"><div class="kg-header"><div class="kg-title-wrap"><span class="kg-title-icon">🎮</span><h2 class="kg-title">Juegos de Pajaritos (3+ Años)</h2></div><button type="button" class="kg-close-btn" id="kg-close-btn" aria-label="Cerrar juegos">✕</button></div><div class="kg-tabs"><button type="button" class="kg-tab-btn active" data-tab="who"><span>👂</span><span>¿Quién Canta?</span></button><button type="button" class="kg-tab-btn" data-tab="memory"><span>🃏</span><span>Memoria</span></button><button type="button" class="kg-tab-btn" data-tab="where"><span>🕵️</span><span>¿Dónde Está?</span></button></div><div class="kg-body" id="kg-body-content"></div></div>`;
      ["pointerdown", "pointermove", "pointerup", "wheel", "touchstart", "touchmove", "touchend"].forEach((ev) => m.addEventListener(ev, (e) => e.stopPropagation(), { passive: false }));
      m.addEventListener("click", (e) => { e.stopPropagation(); if (e.target === m) closeKidsGamesModal(); });
      document.body.appendChild(m);
      document.getElementById("kg-close-btn").addEventListener("click", closeKidsGamesModal);
      m.querySelectorAll(".kg-tab-btn").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
    }
    if (!document.getElementById("kids-where-hud")) {
      const hud = document.createElement("div");
      hud.id = "kids-where-hud";
      hud.innerHTML = `<div class="kg-where-avatar-wrap" id="kg-where-avatar-btn" title="Tocar para escuchar su canto"><img class="kg-where-avatar" id="kg-where-img" src="" alt="Pajarito a buscar"></div><div class="kg-where-info"><div class="kg-where-prompt" id="kg-where-prompt">🔍 ¡Buscá al pajarito!</div><div class="kg-where-sub" id="kg-where-stars">⭐ 0 / 5 encontrados</div></div><div class="kg-where-actions"><button type="button" class="kg-where-btn kg-btn-hint" id="kg-where-hint-btn"><span>💡</span><span>Pista</span></button><button type="button" class="kg-where-btn kg-btn-exit" id="kg-where-exit-btn"><span>❌</span><span>Salir</span></button></div>`;
      ["pointerdown", "pointermove", "pointerup", "wheel", "touchstart", "touchmove", "click"].forEach((ev) => hud.addEventListener(ev, (e) => e.stopPropagation(), { passive: false }));
      document.body.appendChild(hud);
      document.getElementById("kg-where-avatar-btn").addEventListener("click", () => { if (where.active && where.targetId) { playSongSnippet(where.targetId, 3200); speakSafe(where.targetId); } });
      document.getElementById("kg-where-hint-btn").addEventListener("click", giveWhereHint);
      document.getElementById("kg-where-exit-btn").addEventListener("click", stopWhereIsGame);
    }
    bindWhereListener();
  }

  function switchTab(tab) {
    ensureDomCreated(); stopActiveQuizSong();
    who.gen++; mem.gen++; // Invalidate any pending timer from previous tab!
    if (tab === "where") { startWhereIsGame(); return; }
    const m = document.getElementById("kids-games-modal");
    if (m) m.querySelectorAll(".kg-tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab || (tab === "where-win" && b.dataset.tab === "where")));
    if (tab === "where-win") {
      currentTab = "where"; sfxTrophy();
      const body = document.getElementById("kg-body-content");
      body.innerHTML = `<div class="kg-trophy-box"><div class="kg-trophy-icon">🏆🕵️</div><div class="kg-trophy-title">¡Gran Explorador de Pinamar!</div><div class="kg-trophy-sub">¡Encontraste a los 5 pajaritos escondidos en el paisaje! 🌲🏖️</div><div style="font-size:2rem;letter-spacing:6px">⭐⭐⭐⭐⭐</div><button type="button" class="kg-play-again-btn" id="kg-where-again">🔍 ¡Buscar Más Pajaritos!</button></div>${SHORTCUTS_HTML}`;
      body.querySelector("#kg-where-again").addEventListener("click", startWhereIsGame);
      bindShortcuts(body);
    } else if (tab === "memory" || tab === "memoria") { currentTab = "memory"; startMemoryGame(mem.pairCount || 3); }
    else { currentTab = "who"; startWhoSingsGame(); }
  }

  function openKidsGamesModal(initialTab) {
    ensureDomCreated(); stopWhereIsGame();
    window.closeMenu && window.closeMenu();
    if (initialTab === "where" || initialTab === "donde") { startWhereIsGame(); return; }
    document.getElementById("kids-games-modal").classList.add("open");
    switchTab(initialTab || currentTab || "who");
  }

  function closeKidsGamesModal() {
    who.gen++; mem.gen++; stopActiveQuizSong();
    const m = document.getElementById("kids-games-modal");
    if (m) m.classList.remove("open");
  }

  window.openKidsGamesModal = openKidsGamesModal;
  window.closeKidsGamesModal = closeKidsGamesModal;
  window.stopActiveQuizSong = stopActiveQuizSong;
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ensureDomCreated);
  else ensureDomCreated();
})();
