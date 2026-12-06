/* Cardurile animate din #agenti pe Acasă ([data-ag-team]): chip-ul de stare se schimbă ciclic; respirația/clipirea/mâinile (CSS) rulează doar cu .is-run.
 * Extras din js/home-orbit.js (6 dec 2026), după ce entitatea din hero a fost scoasă din pagini (home-orbit.js rămâne în repo, neîncărcat).
 * Animația rulează doar dacă: fără prefers-reduced-motion, fila e vizibilă, secțiunea e pe ecran (IntersectionObserver) și nu s-a apăsat
 * „Oprește animația” (o stare pentru toată pagina, în sessionStorage). Pornește după primul paint (load + idle). Fără Date(), fără rețea externă
 * (doar SVG-urile personajelor, de pe același domeniu), fără texte în JS. */
(function () {
  'use strict';
  var team = document.querySelector('[data-ag-team]');
  if (!team) { return; }
  var root = document.documentElement;
  var mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var stops = [].slice.call(document.querySelectorAll('[data-anim-stop]'));
  var userOff = false;
  try { userOff = window.sessionStorage.getItem('anim-off') === '1'; } catch (e) { /* fără stocare */ }
  var parts = [];
  function reduced() { return !!(mq && mq.matches); }
  function allowed() { return !reduced() && !userOff && document.visibilityState === 'visible'; }
  function syncAll() {
    root.classList.toggle('anim-off', userOff);
    stops.forEach(function (b) {
      b.hidden = reduced();
      b.textContent = userOff ? b.getAttribute('data-off') : b.getAttribute('data-on');
    });
    parts.forEach(function (p) { p.sync(); });
  }
  /* SVG de pe același domeniu -> element inline (fără script/foreignObject); întoarce null la orice problemă */
  function fetchSvg(src, re, done) {
    if (!window.fetch || !window.DOMParser || !re.test(src)) { done(null); return; }
    window.fetch(src, { credentials: 'same-origin' }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (txt) {
      if (!txt) { done(null); return; }
      var doc = new window.DOMParser().parseFromString(txt, 'image/svg+xml');
      var svg = doc.documentElement;
      if (!svg || svg.nodeName !== 'svg' || doc.querySelector('parsererror,script,foreignObject')) { done(null); return; }
      var node = document.importNode(svg, true);
      node.setAttribute('aria-hidden', 'true');
      node.setAttribute('focusable', 'false');
      done(node);
    }).catch(function () { done(null); });
  }


  /* ---------------- cardurile echipei ---------------- */
  function makeTeam(el) {
    var cards = [].slice.call(el.querySelectorAll('[data-ag-card]')).map(function (c, i) {
      var st = [];
      try { st = JSON.parse(c.getAttribute('data-st')) || []; } catch (e) { st = []; }
      return { st: st, i: 0, chip: c.querySelector('.ag-st'), txt: c.querySelector('[data-ag-st]'), next: 2200 + i * 650 };
    });
    var timer = 0;
    var seen = false;
    var elapsed = 0;
    var STEP = 3200;
    function show(c) {
      var s = c.st[c.i];
      if (!s) { return; }
      c.chip.classList.remove('is-new'); void c.chip.offsetWidth; c.chip.classList.add('is-new');
      c.txt.textContent = s[0];
      c.chip.setAttribute('data-s', s[1]);
    }
    function reset() { cards.forEach(function (c) { if (c.i !== 0) { c.i = 0; show(c); } c.chip.classList.remove('is-new'); }); }
    function tick() {
      elapsed += 400;
      cards.forEach(function (c) {
        if (c.st.length > 1 && elapsed >= c.next) { c.i = (c.i + 1) % c.st.length; c.next = elapsed + STEP + (c.st[c.i][1] === 'lucru' ? 0 : 1200); show(c); }
      });
    }
    /* <img> -> SVG inline (același fișier, de pe același domeniu), o singură dată, doar când animația poate rula; dimensiunea rămâne aceeași (CLS 0) */
    var injected = false;
    function inject() {
      if (injected) { return; }
      injected = true;
      [].slice.call(el.querySelectorAll('img[data-ag-svg]')).forEach(function (img) {
        fetchSvg(img.getAttribute('src') || '', /^\/img\/personaje\/[a-z-]+\.[0-9a-f]+\.svg$/, function (node) {
          if (!node || !img.parentNode) { return; }
          node.setAttribute('class', 'ag-svg');
          img.parentNode.replaceChild(node, img);
        });
      });
    }
    function sync() {
      var run = seen && allowed();
      if (run) { inject(); }
      el.classList.toggle('is-run', run);
      if (run && !timer) { timer = window.setInterval(tick, 400); }
      if (!run && timer) { window.clearInterval(timer); timer = 0; }
      if (reduced()) { reset(); }
    }
    cards.forEach(function (c) { c.chip.setAttribute('data-s', (c.st[0] && c.st[0][1]) || 'lucru'); });
    return { el: el, sync: sync, see: function (v) { seen = v; sync(); } };
  }

  function boot() {
    if (team) { parts.push(makeTeam(team)); }
    stops.forEach(function (b) {
      b.addEventListener('click', function () {
        userOff = !userOff;
        try { if (userOff) { window.sessionStorage.setItem('anim-off', '1'); } else { window.sessionStorage.removeItem('anim-off'); } } catch (e) { /* ignorat */ }
        syncAll();
      });
    });
    document.addEventListener('visibilitychange', syncAll);
    if (mq && mq.addEventListener) { mq.addEventListener('change', syncAll); }
    if ('IntersectionObserver' in window) {
      parts.forEach(function (p) {
        new window.IntersectionObserver(function (es) { p.see(es[es.length - 1].isIntersecting); }, { threshold: 0.15 }).observe(p.el);
      });
    } else {
      parts.forEach(function (p) { p.see(true); });
    }
    syncAll();
  }
  /* după primul paint: load, apoi un cadru liber (nu concurează cu LCP) */
  function later() {
    var go = function () { window.requestAnimationFrame(boot); };
    if ('requestIdleCallback' in window) { window.requestIdleCallback(go, { timeout: 800 }); } else { window.setTimeout(go, 200); }
  }
  if (document.readyState === 'complete') { later(); } else { window.addEventListener('load', later); }
}());
