/* Panoul echipei: simulare cu date ILUSTRATIVE (DESIGN-premium §4.5). Fără rețea, fără Date(): orele afișate vin din datele paginii (#pn-data), nu de la vizitator.
   Pornește doar dacă: fără prefers-reduced-motion, fila e vizibilă, panoul e vizibil ≥ 25 % și utilizatorul nu a apăsat pauza (sessionStorage). Fără aria-live.
   La fiecare 6 s se aplică următorul eveniment (în ordine); după 2 treceri se oprește singur. Fără JS, panoul e o listă statică. */
(function () {
  'use strict';
  var pn = document.querySelector('[data-pn]');
  var dataEl = document.getElementById('pn-data');
  if (!pn || !dataEl) { return; }
  var D;
  try { D = JSON.parse(dataEl.textContent); } catch (e) { return; }
  var ev = D.ev || [];
  if (!ev.length) { return; }
  var rows = pn.querySelector('.pn-rows');
  var ind = pn.querySelector('[data-pn-ind]');
  var day = pn.querySelector('[data-pn-day]');
  var btn = pn.querySelector('[data-pn-pause]');
  var mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var dayOrig = day ? day.textContent : '';
  var dayPre = day ? day.textContent.replace(/\d\d:\d\d.*$/, '') : '';
  var STEP = 6000;
  var PASSES = 2;
  var i = 0;
  var done = 0;
  var timer = 0;
  var seen = false;
  var userOff = false;
  var finished = false; /* oprit singur după 2 treceri: nu repornește la schimbarea filei sau la scroll, doar prin butonul „Pauză” */
  var initial = rows.innerHTML; /* starea statică, pentru reluare fără rânduri dublate */
  try { userOff = window.sessionStorage.getItem('pn-off') === '1'; } catch (e) { /* fără stocare */ }

  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function rowHtml(r, id) {
    return '<p class="pn-who"><span class="pn-mono" aria-hidden="true">' + esc(r.mono) + '</span><span class="pn-dept">' + esc(r.dept) + '</span> <span class="pn-tag">' + esc(D.sr[2]) + '</span></p>' +
      '<p class="pn-task">' + esc(r.task) + '<span class="pn-det">' + esc(r.det) + '</span></p>' +
      '<p class="pn-st"><span class="sr-only">' + esc(D.sr[0]) + ' </span><b>' + esc(D.st[r.s]) + '</b> <span class="pn-om">' + esc(r.om) + '</span></p>' +
      '<p class="pn-t"><span class="sr-only">' + esc(D.sr[1]) + ' </span><time datetime="' + esc(r.t) + '">' + esc(r.t) + '</time></p>';
  }
  function suffix() { return done > 0 ? '-' + (done + 1) : ''; }
  function apply(e) {
    if (e.tip === 'nou' && e.rand) {
      var li = document.createElement('li');
      li.className = 'pn-row is-new';
      li.setAttribute('data-id', e.rand.id + suffix());
      li.setAttribute('data-s', e.rand.s);
      li.innerHTML = rowHtml(Object.assign({ t: e.t }, e.rand)); /* ora e pe eveniment, nu pe rând */
      rows.insertBefore(li, rows.firstChild);
      if (rows.children.length > 6) { rows.removeChild(rows.lastElementChild); }
    } else if (e.tip === 'stare') {
      var row = rows.querySelector('[data-id="' + e.id + '"]') || rows.querySelector('[data-id="' + e.id + suffix() + '"]');
      if (!row) { return; }
      row.setAttribute('data-s', e.s);
      var st = row.querySelector('.pn-st');
      st.querySelector('b').textContent = D.st[e.s];
      st.querySelector('.pn-om').textContent = e.om;
      st.classList.remove('is-new'); void st.offsetWidth; st.classList.add('is-new');
    }
    if (day) { day.textContent = dayPre + e.t; }
  }
  function setOn(on) {
    pn.classList.toggle('is-on', on);
    if (ind) { ind.textContent = on ? D.ind : D.indOff; }
  }
  function stop() { if (timer) { window.clearInterval(timer); timer = 0; } }
  function canRun() { return !(mq && mq.matches) && document.visibilityState === 'visible' && seen && !userOff && !finished; }
  function tick() {
    apply(ev[i]);
    i += 1;
    if (i >= ev.length) { i = 0; done += 1; if (done >= PASSES) { stop(); finished = true; setOn(false); if (btn) { btn.setAttribute('aria-pressed', 'true'); } done = 0; } }
  }
  function start() {
    if (timer || !canRun()) { return; }
    setOn(true);
    if (btn) { btn.hidden = false; btn.setAttribute('aria-pressed', 'false'); }
    timer = window.setInterval(tick, STEP);
  }
  if (mq && mq.matches) { return; }
  if (btn) {
    btn.addEventListener('click', function () {
      if (btn.getAttribute('aria-pressed') === 'true') {
        userOff = false;
        try { window.sessionStorage.removeItem('pn-off'); } catch (e) { /* ignorat */ }
        done = 0; i = 0; finished = false;
        rows.innerHTML = initial; if (day) { day.textContent = dayOrig; }
        btn.setAttribute('aria-pressed', 'false');
        start();
      } else {
        userOff = true;
        try { window.sessionStorage.setItem('pn-off', '1'); } catch (e) { /* ignorat */ }
        stop(); setOn(false);
        btn.setAttribute('aria-pressed', 'true');
      }
    });
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { start(); } else { stop(); } });
  if (mq && mq.addEventListener) { mq.addEventListener('change', function () { if (mq.matches) { stop(); setOn(false); if (btn) { btn.hidden = true; } } }); }
  if ('IntersectionObserver' in window) {
    new window.IntersectionObserver(function (es) {
      seen = es[0].isIntersecting;
      if (seen) { start(); } else { stop(); }
    }, { threshold: 0.25 }).observe(pn);
  }
  if (userOff && btn) { btn.hidden = false; btn.setAttribute('aria-pressed', 'true'); setOn(false); }
}());
