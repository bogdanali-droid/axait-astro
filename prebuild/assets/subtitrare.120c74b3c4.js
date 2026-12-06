/**
 * subtitrare.js — Subtitrare live, axait.ro /studio-ai/subtitrare-live/
 *
 * CSP: script-src 'self' (fara inline), connect-src 'self'
 *   - Recunoastere vocala: Web Speech API (Chrome/Edge, audio -> Google Speech intern in browser)
 *   - Traducere: 1) Chrome on-device Translator API (nicio cerere externa),
 *                2) /api/translate proxy pe acelasi origin (server face fetch la Google/MyMemory),
 *                3) fallback: se afiseaza textul original
 *
 * Sursa: reconstruita din commit 5a4dd5e al repo-ului axait-astro,
 *        adaptata pentru script-src 'self' si connect-src 'self'.
 */

(() => {
  'use strict';

  /* v4.1: proxul /api/translate (Google Translate / MyMemory) NU e publicat (ToS și date: în așteptarea avizului @sorin/@tudor). Până atunci traducerea merge doar on-device (Chrome 138+); altfel se vede
     „Traducere indisponibilă în acest browser” și textul original. Pentru a reactiva proxul: PROXY_ENABLED = true + functions/api/translate.js. */
  const PROXY_ENABLED = false;
  const NO_TR = 'Traducere indisponibilă în acest browser: apare textul original';

  /* ---- Referinte DOM ---- */
  const $ = (id) => document.getElementById(id);
  const el = {
    src:     $('srcLang'),
    dst:     $('dstLang'),
    size:    $('subSize'),
    lines:   $('subLines'),
    showOrig:$('showOrig'),
    start:   $('startBtn'),
    pip:     $('pipBtn'),
    stop:    $('stopBtn'),
    test:    $('testBtn'),
    fs:      $('fsBtn'),
    save:    $('saveBtn'),
    stage:   $('stage'),
    subs:    $('subs'),
    micDot:  $('micDot'),
    micTxt:  $('micTxt'),
    trDot:   $('trDot'),
    trTxt:   $('trTxt'),
    status:  $('statusBox'),
    banner:  $('browserBanner'),
    bannerTxt: $('browserBannerText'),
  };

  /* ---- Constante ---- */
  const SpeechRec       = window.SpeechRecognition || window.webkitSpeechRecognition;
  const IS_ANDROID      = /Android/i.test(navigator.userAgent);
  const REVISION_WIN_MS = 6000;
  const MAX_SEGMENTS    = 6;
  const WATCHDOG_MS     = 30000;
  const CLEAR_AFTER_MS  = 10000;
  const TR_TIMEOUT_MS   = 5000;
  const INTERIM_GAP_MS  = 2000;
  const INTERIM_GAP_DEV = 300;
  const INTERIM_MIN_GROW = 8;
  const COOLDOWNS       = [5000, 10000, 20000, 60000];

  /* ---- Stare globala ---- */
  const state = {
    running:        false,
    rec:            null,
    recWin:         window,
    movedAt:        0,
    pipWin:         null,
    pipOpening:     false,
    translator:     null,   // Chrome on-device Translator
    trKey:          '',
    segments:       [],
    interim:        { orig: '', tr: '' },
    interimGen:     0,
    log:            [],
    restart:        null,
    ticker:         null,
    lastActivity:   0,
    lastResultAt:   0,
    failStreak:     0,
    lastError:      '',
    mic:            { kind: '', text: 'oprit' },
    tr:             { kind: '', text: 'nepornita' },
    engine:         null,
    trFailedAll:    false,
    finalFailStreak:0,
    wakeLocks:      [],
  };

  /* ---- Utilitare limbaj ---- */
  const srcCode  = () => el.src.value.split('-')[0];
  const dstCode  = () => (el.dst.value === 'same' ? srcCode() : el.dst.value);
  const pairKey  = () => srcCode() + '>' + dstCode();
  const needsTr  = () => dstCode() !== srcCode();
  const apiCode  = (c) => (c === 'zh' ? 'zh-CN' : c);
  const isCJK    = (c) => c === 'zh' || c === 'ja';
  const trReady  = () => !!state.translator && state.trKey === pairKey();
  const optText  = (sel) => (sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex].text.toLowerCase() : sel.value);

  /* ---- Detectie browser ---- */
  function checkBrowserSupport() {
    if (!SpeechRec) {
      el.banner.classList.add('visible');
      const isFF  = /Firefox/i.test(navigator.userAgent);
      const isSaf = /^((?!chrome|android).)*safari/i.test(navigator.userAgent);
      if (isFF)       el.bannerTxt.textContent = 'Firefox nu suporta Web Speech API. Deschideti pagina in Chrome sau Edge pentru a folosi subtitrarea live.';
      else if (isSaf) el.bannerTxt.textContent = 'Safari nu suporta Web Speech API. Deschideti pagina in Chrome sau Edge.';
      else            el.bannerTxt.textContent = 'Browserul vostru nu suporta recunoasterea vocala. Folositi Google Chrome sau Microsoft Edge.';
      el.start.disabled = true;
      el.test.disabled  = true;
    } else if (!('documentPictureInPicture' in window)) {
      el.pip.title = 'Bara peste prezentare necesita Chrome 116+ sau Edge 116+ pe calculator.';
    }
  }

  /* ---- Setari persistente ---- */
  const SETTINGS_KEY = 'axait:subtitrare:v2';
  function setIfValid(sel, val) {
    if (val && [...sel.options].some((o) => o.value === String(val))) sel.value = String(val);
  }
  function loadSettings() {
    try {
      const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      setIfValid(el.src,   s.src);
      setIfValid(el.dst,   s.dst);
      setIfValid(el.lines, s.lines);
      const sz = parseInt(s.size, 10);
      if (sz >= 22 && sz <= 72) el.size.value = String(sz);
      if (typeof s.showOrig === 'boolean') el.showOrig.checked = s.showOrig;
    } catch { /* prima vizita */ }
  }
  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({
        src: el.src.value, dst: el.dst.value,
        size: el.size.value, lines: el.lines.value,
        showOrig: el.showOrig.checked,
      }));
    } catch { /* stocare indisponibila */ }
  }

  /* ---- Aspect bara ---- */
  function rootsToStyle() {
    const r = [document.documentElement];
    if (pipOpen()) r.push(state.pipWin.document.documentElement);
    return r;
  }
  function applyLook() {
    for (const root of rootsToStyle()) {
      root.style.setProperty('--sub-size',  el.size.value  + 'px');
      root.style.setProperty('--sub-lines', el.lines.value);
    }
    render();
  }
  const pipOpen = () => !!(state.pipWin && !state.pipWin.closed);

  /* ---- Stare vizuala ---- */
  function setMic(kind, text) {
    state.mic = { kind, text };
    el.micDot.className = 'dot ' + kind;
    el.micTxt.textContent = 'Microfon: ' + text;
    el.status.classList.toggle('live', kind === 'ok');
    renderBarStatus();
  }
  function setTr(kind, text) {
    state.tr = { kind, text };
    el.trDot.className = 'dot ' + kind;
    el.trTxt.textContent = 'Traducere: ' + text;
    renderBarStatus();
  }
  function barStatusMsg() {
    if (!state.running) return null;
    if (state.mic.kind === 'err')  return { kind: 'err',  text: 'Microfon: ' + state.mic.text };
    if (state.mic.kind === 'warn') return { kind: 'warn', text: 'Microfon: ' + state.mic.text };
    if (needsTr() && state.trFailedAll) return { kind: 'err', text: PROXY_ENABLED ? 'Fara traducere (internet?): apare textul original' : NO_TR };
    return null;
  }
  function renderBarStatus() {
    const s = barStatusMsg();
    const boxes = [document.getElementById('barstatus')];
    if (pipOpen()) boxes.push(state.pipWin.document.getElementById('barstatus'));
    for (const b of boxes) {
      if (!b) continue;
      b.hidden = !s;
      if (s) {
        b.querySelector('.dot').className = 'dot ' + s.kind;
        b.querySelector('.t').textContent  = s.text;
      }
    }
  }

  /* ---- Timere ---- */
  function clearRestart() {
    if (state.restart) { try { state.restart.win.clearTimeout(state.restart.id); } catch {} state.restart = null; }
  }
  function scheduleRestart(rec, delay) {
    clearRestart();
    const win = state.recWin;
    const id  = win.setTimeout(() => { state.restart = null; if (state.running && state.rec === rec) safeStart(rec); }, delay);
    state.restart = { win, id };
  }
  function startTicker() {
    stopTicker();
    const win = state.recWin;
    const id  = win.setInterval(tick, 1000);
    state.ticker = { win, id };
  }
  function stopTicker() {
    if (state.ticker) { try { state.ticker.win.clearInterval(state.ticker.id); } catch {} state.ticker = null; }
  }
  function tick() {
    if (!state.running) return;
    const now = Date.now();
    if (now - state.lastActivity > WATCHDOG_MS) {
      setMic('warn', 'repornesc ascultarea…');
      startRecognitionIn(state.recWin);
      return;
    }
    if (state.segments.length && !state.interim.orig && now - state.lastResultAt > CLEAR_AFTER_MS) {
      state.segments = [];
      render();
    }
  }

  /* ---- Traducere ---- */
  /*
   * Strategie (in ordine prioritate):
   *   1. Chrome on-device Translator API (window.Translator) — nicio cerere externa, CSP OK
   *   2. /api/translate?engine=google&... — proxy Pages Function, connect-src 'self' OK
   *   3. /api/translate?engine=mymemory&... — acelasi proxy, rezerva
   *   4. text original
   *
   * NOTA pentru @cosmin: Pages Function necesara la functions/api/translate.js
   * (spec in README.md din acelasi folder).
   */

  function onTimeout(ms, fn) {
    const wins = [window];
    if (pipOpen() && state.recWin === state.pipWin) wins.push(state.pipWin);
    const ids = [];
    for (const w of wins) {
      try { ids.push([w, w.setTimeout(fn, ms)]); } catch { /* fereastra inchisa */ }
    }
    return () => { for (const [w, id] of ids) { try { w.clearTimeout(id); } catch {} } };
  }

  async function fetchJson(url) {
    const ctl    = new AbortController();
    const cancel = onTimeout(TR_TIMEOUT_MS, () => ctl.abort());
    try {
      const r = await fetch(url, { signal: ctl.signal, credentials: 'same-origin', referrerPolicy: 'same-origin' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } finally { cancel(); }
  }

  function withTimeout(p, ms) {
    let cancel = () => {};
    const t = new Promise((_, rej) => { cancel = onTimeout(ms, () => rej(new Error('timeout'))); });
    return Promise.race([p, t]).finally(() => cancel());
  }

  /*
   * Motoare de traducere.
   * 'device'   — Chrome Translator API, nicio cerere la server
   * 'google'   — /api/translate?engine=google (proxy same-origin -> translate.googleapis.com)
   * 'mymemory' — /api/translate?engine=mymemory (proxy same-origin -> api.mymemory.translated.net)
   */
  const engines = [
    {
      id: 'device', label: 'Chrome, pe dispozitiv (local)',
      until: 0, fails: 0, level: 0,
      usable: () => trReady(),
      run:    (text) => withTimeout(state.translator.translate(text), TR_TIMEOUT_MS),
    },
    {
      id: 'google', label: 'Google Translate (online, prin proxy)',
      until: 0, fails: 0, level: 0,
      usable: () => PROXY_ENABLED,
      run: async (text, sl, tl) => {
        const j = await fetchJson(
          '/api/translate?engine=google'
          + '&sl=' + encodeURIComponent(apiCode(sl))
          + '&tl=' + encodeURIComponent(apiCode(tl))
          + '&q='  + encodeURIComponent(text)
        );
        /* raspunsul Google: [[["translated","original",null,null,10],...],null,"ro"] */
        const out = (Array.isArray(j) && Array.isArray(j[0])
          ? j[0].map((x) => (Array.isArray(x) && x[0]) || '').join('')
          : ''
        ).trim();
        if (!out) throw new Error('raspuns gol');
        return out;
      },
    },
    {
      id: 'mymemory', label: 'MyMemory (online, rezerva)',
      until: 0, fails: 0, level: 0,
      usable: (text) => PROXY_ENABLED && text.length <= 450,
      run: async (text, sl, tl) => {
        const j = await fetchJson(
          '/api/translate?engine=mymemory'
          + '&sl=' + encodeURIComponent(apiCode(sl))
          + '&tl=' + encodeURIComponent(apiCode(tl))
          + '&q='  + encodeURIComponent(text)
        );
        const out = j && +j.responseStatus === 200 && j.responseData
          ? String(j.responseData.translatedText || '').trim()
          : '';
        if (!out) throw new Error('MyMemory ' + (j && j.responseStatus));
        return out;
      },
    },
  ];

  const engineById   = (id) => engines.find((e) => e.id === id);
  function resetEngines() {
    for (const e of engines) { e.until = 0; e.fails = 0; e.level = 0; }
    state.engine = null;
    state.trFailedAll    = false;
    state.finalFailStreak = 0;
  }
  window.addEventListener('online', () => { for (const e of engines) { e.until = 0; e.fails = 0; } });
  function penalize(e) {
    if (++e.fails >= 2) {
      e.until = Date.now() + COOLDOWNS[Math.min(e.level, COOLDOWNS.length - 1)];
      e.level++;
      e.fails = 0;
    }
  }
  function updateTrStatus() {
    if (!needsTr()) { setTr('ok', 'nu e necesara (aceeasi limba)'); return; }
    if (!PROXY_ENABLED && !trReady()) { setTr('err', NO_TR); return; }
    if (state.trFailedAll) { setTr('err', 'niciun serviciu nu raspunde (internet?). Apare textul original; reincerce automat.'); return; }
    const e = engineById(state.engine);
    if (e) setTr('ok', 'activa in ' + optText(el.dst) + ', prin ' + e.label);
    else   setTr('', 'porneste la primul text');
  }

  async function translateFinal(text) {
    if (!needsTr()) return text;
    const sl = srcCode(), tl = dstCode();
    let candidates = engines.filter((e) => e.usable(text) && Date.now() >= e.until);
    if (!candidates.length) {
      const next = engines.filter((e) => e.usable(text)).sort((a, b) => a.until - b.until)[0];
      candidates = next ? [next] : [];
    }
    let lastErr = null;
    for (const e of candidates) {
      try {
        const out = await e.run(text, sl, tl);
        e.fails = 0; e.level = 0; e.until = 0;
        state.finalFailStreak = 0;
        if (state.engine !== e.id || state.trFailedAll) {
          state.engine = e.id;
          state.trFailedAll = false;
          updateTrStatus();
          render();
        }
        return out;
      } catch (err) { lastErr = err; penalize(e); }
    }
    if (++state.finalFailStreak >= 2 && !state.trFailedAll) {
      state.trFailedAll = true;
      updateTrStatus();
      render();
    }
    throw lastErr || new Error('nicio traducere disponibila');
  }

  /* Traducere intermediara (text in curs, se schimba continuu) */
  let interimBusy       = false;
  let lastInterimSentAt = 0;
  let lastInterimSentTx = '';
  function maybeTranslateInterim(text) {
    if (interimBusy || !needsTr()) return;
    const device = trReady();
    if (!device && !PROXY_ENABLED) return;
    const e      = device ? engineById('device') : engineById('google');
    if (!e || Date.now() < e.until) return;
    if (Date.now() - lastInterimSentAt < (device ? INTERIM_GAP_DEV : INTERIM_GAP_MS)) return;
    const minGrow = isCJK(srcCode()) ? 3 : INTERIM_MIN_GROW;
    if (!device && text.startsWith(lastInterimSentTx) && text.length - lastInterimSentTx.length < minGrow) return;
    interimBusy       = true;
    lastInterimSentAt = Date.now();
    lastInterimSentTx = text;
    const gen = state.interimGen;
    e.run(text, srcCode(), dstCode())
      .then((out) => { if (out && gen === state.interimGen && state.interim.orig) { state.interim.tr = out; render(); } })
      .catch(() => { /* erorile la text intermediar nu penalizeaza motorul */ })
      .finally(() => { interimBusy = false; });
  }

  /* Chrome on-device Translator (Chrome 138+) */
  let trInFlight    = null;
  let trInFlightKey = '';
  function ensureTranslator() {
    const key = pairKey();
    if (trInFlight && trInFlightKey === key) return trInFlight;
    trInFlightKey = key;
    trInFlight = prepareTranslator(key).finally(() => { if (trInFlightKey === key) trInFlight = null; });
    return trInFlight;
  }
  async function prepareTranslator(key) {
    if (!needsTr()) return true;
    if (trReady())  return true;
    if (state.translator) { try { state.translator.destroy(); } catch {} state.translator = null; state.trKey = ''; }
    if (!('Translator' in self)) return false;
    try {
      const opts = { sourceLanguage: srcCode(), targetLanguage: dstCode() };
      if ((await Translator.availability(opts)) === 'unavailable') return false;
      const tr = await Translator.create(opts);
      if (key !== pairKey()) { try { tr.destroy(); } catch {} return false; }
      state.translator = tr;
      state.trKey = key;
      return true;
    } catch { return false; }
  }

  /* ---- Logica de fraze (Android vs desktop) ---- */
  const norm = (s) =>
    s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  function relation(prev, next) {
    if (!prev || !prev.at || Date.now() - prev.at > REVISION_WIN_MS) return 'new';
    const a = norm(prev.orig), b = norm(next);
    if (!b || a === b)        return 'skip';
    if (!IS_ANDROID)          return 'new';
    if (a.startsWith(b + ' '))  return 'skip';
    if (b.startsWith(a + ' '))  return 'replace';
    return 'new';
  }

  async function addFinal(orig) {
    orig = (orig || '').trim();
    if (!orig) return;
    const carried = state.interim.tr;
    const prev    = state.segments[state.segments.length - 1];
    const rel     = relation(prev, orig);
    state.interim = { orig: '', tr: '' };
    state.interimGen++;
    lastInterimSentTx = '';
    state.lastResultAt = Date.now();
    if (rel === 'skip') { render(); return; }
    let seg;
    if (rel === 'replace') {
      seg = prev;
      seg.orig = orig; seg.pending = true; seg.failed = false; seg.at = Date.now();
      if (carried) seg.tr = carried;
    } else {
      seg = { orig, tr: carried || null, pending: true, failed: false, at: Date.now(), logIdx: -1 };
      state.segments.push(seg);
      if (state.segments.length > MAX_SEGMENTS) state.segments.shift();
    }
    render();
    let out = null;
    try { out = await translateFinal(orig); } catch { out = null; }
    if (seg.orig !== orig) return;
    seg.pending = false;
    if (out) { seg.tr = out; seg.failed = false; }
    else     { seg.tr = null; seg.failed = true; }
    const entry = { t: new Date(), orig, tr: out || '' };
    if (seg.logIdx >= 0) state.log[seg.logIdx] = entry;
    else { seg.logIdx = state.log.length; state.log.push(entry); }
    el.save.disabled = false;
    render();
  }

  /* ---- Randare bara ---- */
  function subsTargets() {
    const t = [el.subs];
    if (pipOpen()) {
      const p = state.pipWin.document.getElementById('subs');
      if (p) t.push(p);
    }
    return t;
  }
  function render() {
    const parts      = [...state.segments];
    if (state.interim.orig) parts.push({ orig: state.interim.orig, tr: state.interim.tr, pending: true });
    const translating = needsTr() && !state.trFailedAll;
    for (const box of subsTargets()) {
      const doc = box.ownerDocument;
      box.replaceChildren();
      if (!parts.length) {
        const p = doc.createElement('p');
        p.className   = 'placeholder';
        p.textContent = state.running ? '' : 'Subtitrarea apare aici.';
        box.append(p);
        continue;
      }
      for (const part of parts) {
        if (el.showOrig.checked && needsTr()) {
          const o = doc.createElement('p');
          o.className   = 'orig';
          o.lang        = srcCode();
          o.textContent = part.orig;
          box.append(o);
        }
        const shownTr = !part.failed && !!part.tr;
        const text    = part.failed
          ? part.orig
          : translating ? (part.tr || '') : (part.tr || part.orig);
        if (!text) continue;
        const p = doc.createElement('p');
        if (part.pending) p.className = 'pending';
        p.lang        = shownTr ? dstCode() : srcCode();
        p.textContent = text;
        box.append(p);
      }
    }
  }

  /* ---- Recunoastere vocala ---- */
  function createRecognizer(win) {
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    const rec  = new Ctor();
    rec.lang           = el.src.value;
    rec.continuous     = !IS_ANDROID;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    const mine  = () => state.rec === rec;
    const touch = () => { state.lastActivity = Date.now(); };
    rec.onstart      = () => { if (!mine()) return; touch(); setMic('ok', 'asculta (' + optText(el.src) + ')'); };
    rec.onaudiostart = () => { if (mine()) touch(); };
    rec.onspeechstart= () => { if (mine()) touch(); };
    rec.onresult     = (ev) => {
      if (!mine()) return;
      touch();
      state.failStreak = 0;
      state.lastError  = '';
      if (state.mic.kind !== 'ok') setMic('ok', 'asculta (' + optText(el.src) + ')');
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) addFinal(r[0].transcript);
        else           interim += r[0].transcript;
      }
      interim = interim.trim();
      if (interim) state.lastResultAt = Date.now();
      state.interim.orig = interim;
      if (!interim) state.interim.tr = '';
      else          maybeTranslateInterim(interim);
      render();
    };
    rec.onerror = (ev) => {
      if (!mine()) return;
      touch();
      state.lastError = ev.error;
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        if (state.recWin !== window && Date.now() - state.movedAt < 5000) { startRecognitionIn(window); return; }
        stopAll();
        setMic('err', 'accesul la microfon a fost refuzat. Permiteti-l din iconita din bara de adresa si apasati din nou Porneste.');
      } else if (ev.error === 'network') {
        setMic('warn', 'problema de internet, reincerc…');
      } else if (ev.error === 'audio-capture') {
        setMic('err', 'nu gasesc microfonul. Verificati ca e conectat; reincerc…');
      } else if (ev.error === 'language-not-supported') {
        stopAll();
        setMic('err', 'limba aleasa nu e acceptata de recunoasterea vocala din Chrome.');
      } else if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
        setMic('warn', 'eroare "' + ev.error + '", reincerc…');
      }
    };
    rec.onend = () => {
      if (!mine()) return;
      touch();
      if (state.interim.orig) addFinal(state.interim.orig);
      if (!state.running) { setMic('', 'oprit'); return; }
      const quiet = !state.lastError || state.lastError === 'no-speech' || state.lastError === 'aborted';
      if (!quiet) state.failStreak++;
      const delay = quiet ? 150 : Math.min(5000, 500 * 2 ** Math.min(state.failStreak, 4));
      scheduleRestart(rec, delay);
    };
    return rec;
  }
  function safeStart(rec) {
    try { rec.start(); }
    catch (e) {
      if (e && e.name === 'InvalidStateError') return;
      if (state.running && state.rec === rec) scheduleRestart(rec, 1000);
    }
  }
  function startRecognitionIn(win) {
    const old   = state.rec;
    state.rec   = null;
    clearRestart();
    if (state.interim.orig) addFinal(state.interim.orig);
    if (old) { try { old.abort(); } catch {} }
    if (win !== state.recWin) state.movedAt = Date.now();
    state.recWin      = win;
    state.lastActivity = Date.now();
    state.rec = createRecognizer(win);
    startTicker();
    safeStart(state.rec);
  }

  /* ---- Wake lock (ecran nu se stinge) ---- */
  async function keepAwake(win) {
    try { if (win.navigator.wakeLock) state.wakeLocks.push(await win.navigator.wakeLock.request('screen')); } catch {}
  }
  function releaseWake() {
    for (const w of state.wakeLocks) { try { w.release(); } catch {} }
    state.wakeLocks = [];
  }

  /* ---- Start / Stop ---- */
  async function startAll() {
    if (!SpeechRec) {
      setMic('err', 'recunoasterea vocii nu e disponibila in acest browser. Folositi Google Chrome sau Edge.');
      return;
    }
    saveSettings();
    el.start.disabled = true;
    el.test.disabled  = true;
    resetEngines();
    updateTrStatus();
    const trPromise = ensureTranslator();
    state.running   = true;
    state.segments  = []; state.interim = { orig: '', tr: '' }; state.interimGen++;
    state.failStreak = 0; state.lastError = '';
    setMic('warn', 'porneste…');
    startRecognitionIn(pipOpen() ? state.pipWin : window);
    el.stop.disabled = false;
    lockSettings(true);
    keepAwake(window);
    if (pipOpen()) keepAwake(state.pipWin);
    await trPromise;
    render();
  }
  function stopAll() {
    state.running = false;
    clearRestart();
    stopTicker();
    const rec = state.rec; state.rec = null;
    if (state.interim.orig) addFinal(state.interim.orig);
    if (rec) { try { rec.abort(); } catch {} }
    setMic('', 'oprit');
    el.start.disabled = false;
    el.stop.disabled  = true;
    el.test.disabled  = false;
    lockSettings(false);
    state.interim = { orig: '', tr: '' }; state.interimGen++; lastInterimSentTx = '';
    releaseWake();
    render();
  }
  function lockSettings(on) { el.src.disabled = on; el.dst.disabled = on; }

  /* ---- Document Picture-in-Picture (bara peste prezentare) ---- */
  async function openPip() {
    if (!('documentPictureInPicture' in window) || state.pipOpening) return;
    if (pipOpen()) { state.pipWin.focus(); return; }
    state.pipOpening = true;
    try {
      const width  = Math.min(Math.round(screen.availWidth * 0.8), 1400);
      const height = Math.round(parseInt(el.size.value, 10) * 1.3 * parseInt(el.lines.value, 10) + 48);
      const pip    = await documentPictureInPicture.requestWindow({ width, height, disallowReturnToOpener: true });
      state.pipWin = pip;

      /* Injechteaza stiluri in fereastra bara */
      const style = pip.document.createElement('link');
      style.rel  = 'stylesheet';
      style.href = '/studio-ai/subtitrare-live/subtitrare.css';
      pip.document.head.append(style);

      /* Aplica variabilele CSS curente */
      const extraStyle = pip.document.createElement('style');
      extraStyle.textContent = `
        html,body{height:100%;background:#000;margin:0}
        .stage{height:100%;border-radius:0;min-height:0;padding:8px 18px;background:#000}
        .subs{height:100%}
      `;
      pip.document.head.append(extraStyle);

      pip.document.title = 'Subtitrare live';
      const stage  = pip.document.createElement('div'); stage.className  = 'stage';
      const bst    = pip.document.createElement('div'); bst.className    = 'barstatus'; bst.id = 'barstatus'; bst.hidden = true;
      const dot    = pip.document.createElement('span'); dot.className   = 'dot';
      const txt    = pip.document.createElement('span'); txt.className   = 't';
      bst.append(dot, txt);
      const subs   = pip.document.createElement('div'); subs.className   = 'subs'; subs.id = 'subs';
      stage.append(bst, subs);
      pip.document.body.append(stage);
      applyLook();
      renderBarStatus();
      if (state.running) { startRecognitionIn(pip); keepAwake(pip); }
      pip.addEventListener('pagehide', () => {
        if (state.pipWin !== pip) return;
        state.pipWin = null;
        if (state.running && state.recWin === pip) {
          startRecognitionIn(window);
          if (document.visibilityState === 'hidden')
            setMic('warn', 'bara s-a inchis; aduceti Chrome in fata sau redeschideti bara');
        }
      });
    } finally { state.pipOpening = false; }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.running
        && state.recWin === window && Date.now() - state.lastActivity > 3000) {
      startRecognitionIn(window);
    }
  });
  window.addEventListener('beforeunload', (e) => { if (state.running) { e.preventDefault(); e.returnValue = ''; } });

  /* ---- Event listeners butoane ---- */
  el.start.addEventListener('click', startAll);
  el.stop.addEventListener('click',  stopAll);

  if ('documentPictureInPicture' in window) {
    el.pip.disabled = false;
  }
  el.pip.addEventListener('click', () => {
    openPip().catch((e) => setMic('warn', 'bara nu s-a deschis: ' + (e.message || e)));
  });

  el.fs.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else el.stage.requestFullscreen().catch(() => {});
  });

  el.test.addEventListener('click', async () => {
    if (state.running) return;
    saveSettings();
    const samples = {
      ro: 'Buna ziua. Va multumim ca ati venit la prezentarea noastra de astazi.',
      en: 'Hello. Thank you for coming to our presentation today.',
      fr: "Bonjour. Merci d'etre venu a notre presentation aujourd'hui.",
      de: 'Hallo. Vielen Dank, dass Sie heute zu unserer Prasentation gekommen sind.',
      it: 'Ciao. Grazie per essere venuti alla nostra presentazione oggi.',
      es: 'Hola. Gracias por venir a nuestra presentacion de hoy.',
      hu: 'Hello. Koszonjuk, hogy eljott a mai bemutatonkra.',
      nl: 'Hallo. Bedankt dat u vandaag naar onze presentatie bent gekomen.',
      tr: 'Merhaba. Bugunki sunumumuza geldiginiz icin tesekkur ederiz.',
      zh: '你好。感谢您今天参加我们的演讲。',
      ja: 'こんにちは。本日は私たちのプレゼンテーションにお越しいただきありがとうございます。',
    };
    const sample = samples[srcCode()] || 'Test';
    ensureTranslator();
    resetEngines();
    let out = sample, failed = false;
    try { out = await translateFinal(sample); } catch { failed = true; }
    state.segments = [{ orig: sample, tr: out, pending: false, at: 0, logIdx: -1, failed }];
    render();
  });

  el.save.addEventListener('click', () => {
    const lines = state.log.map((l) => {
      const hh = l.t.toLocaleTimeString('ro-RO');
      return needsTr()
        ? `[${hh}] ${l.orig}\n         ${l.tr || '[netradus]'}`
        : `[${hh}] ${l.orig}`;
    });
    const blob = new Blob([lines.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' });
    const a    = document.createElement('a');
    a.href     = URL.createObjectURL(blob);
    a.download = 'subtitrare-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.txt';
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });

  for (const c of [el.size, el.lines, el.showOrig]) c.addEventListener('input', () => { saveSettings(); applyLook(); });
  for (const c of [el.src,  el.dst])                c.addEventListener('change', () => { saveSettings(); resetEngines(); updateTrStatus(); render(); });

  /* ---- Initializare ---- */
  loadSettings();
  applyLook();
  checkBrowserSupport();
  updateTrStatus();

})();
