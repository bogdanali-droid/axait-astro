/* Povestea de pe Acasă: progres pe scroll, ceas, indicator de capitole, glisoare înainte/după, dock, alegeri.
   Fără rețea, fără cookie, fără stocare, fără eval. Calculatoarele și ghidul sunt ale paginii (tools.js), aici doar deschidem calculatorul ales.
   Scroll-ul nu e deturnat: animația urmează poziția paginii, iar în afara ecranului nu rulează nimic (clasa .on). */
(function () {
  'use strict';
  var root = document.getElementById('story');
  if (!root) { return; }
  var $ = function (s, r) { return (r || root).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || root).querySelectorAll(s)); };
  var clamp = function (x, a, b) { return Math.max(a, Math.min(b, x)); };
  var mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var reduce = !!(mq && mq.matches);
  var animOn = !reduce;
  var simple = false;
  var kb = false; /* navigare cu tastatura: dock-ul nu se mai ascunde la scroll */
  root.classList.add('js');

  /* ---------- geometrie în cache (fără citiri de layout la fiecare scroll) ---------- */
  /* --p se scrie doar pe elementele marcate data-p (scena, calea), nu pe tot capitolul: proprietățile custom se moștenesc și ar reface stilul întregului text */
  var chs = $$('.ch').map(function (el) { return { el: el, id: el.id, top: 0, h: 1, p: -1, on: false, tg: $$('[data-p]', el) }; });
  var moms = $$('.moment').map(function (el) { return { el: el, top: 0, h: 1, on: false }; });
  var dotLinks = $$('.dots a');
  var cur = null;
  var vh = window.innerHeight;
  function measure() {
    var y = window.pageYOffset;
    vh = window.innerHeight;
    chs.concat(moms).forEach(function (g) { var r = g.el.getBoundingClientRect(); g.top = r.top + y; g.h = r.height; });
    req();
  }

  /* ---------- ceas ---------- */
  var clT = $('#cl-t');
  var clS = $('#cl-s');
  var clock = $('#clock');
  var lastT = '07:42';
  var lastS = 'luni';
  var introP = 0;
  var introDone = !animOn;
  function setClock(t, s) {
    if (t === lastT && s === lastS) { return; }
    lastT = t; lastS = s;
    if (!clock) { return; }
    clock.classList.add('sw');
    setTimeout(function () { clT.textContent = t; clS.textContent = s; clock.classList.toggle('lbl', !/^\d\d:\d\d$/.test(t)); clock.classList.remove('sw'); }, animOn ? 160 : 0);
  }
  if (animOn && clT) {
    clT.textContent = '07:40'; lastT = '07:40';
    setTimeout(function () { clT.textContent = '07:41'; }, 900);
    setTimeout(function () { clT.textContent = '07:42'; lastT = '07:42'; }, 1900);
  }

  /* ---------- dock: se ascunde la scroll în jos și în capitolele cu CTA pe pagină, ca să nu acopere text ---------- */
  var dock = $('#dock');
  var chosen = $('#chosen');
  var lastY = window.pageYOffset;
  var down = false;
  function dockUpdate(y, id) {
    var dy = y - lastY;
    if (Math.abs(dy) > 6) { down = dy > 0; lastY = y; }
    var hide = y < vh * 0.7 || id === 'ch10' || id === 'ch11' || (down && !kb);
    if (dock) { dock.classList.toggle('away', hide); }
    if (chosen) { chosen.classList.toggle('away', hide); }
    if (chosen && (id === 'ch10' || id === 'ch11')) { chosen.classList.remove('on'); }
  }

  /* ---------- cadrul: progres pe capitol, capitolul curent, animații doar pe ecran ---------- */
  var ticking = false;
  function req() { if (!ticking) { ticking = true; window.requestAnimationFrame(frame); } }
  function frame() {
    ticking = false;
    var y = window.pageYOffset;
    var mid = vh * 0.5;
    var found = null;
    var foundI = -1;
    chs.forEach(function (g, i) {
      var top = g.top - y;
      var bottom = top + g.h;
      var vis = bottom > 0 && top < vh;
      if (vis) {
        var p = (!animOn || simple) ? 1 : clamp((vh * 0.75 - top) / Math.max(1, g.h - vh * 0.35), 0, 1);
        if (g.id === 'ch0' && animOn) { p = Math.max(p, introP); }
        p = Math.round(p * 1000) / 1000;
        if (p !== g.p) { g.p = p; for (var k = 0; k < g.tg.length; k += 1) { g.tg[k].style.setProperty('--p', String(p)); } }
      }
      var on = vis && animOn;
      if (on !== g.on) { g.on = on; g.el.classList.toggle('on', on); }
      if (top <= mid && bottom > mid) { found = g; foundI = i; }
    });
    moms.forEach(function (g) {
      var top = g.top - y;
      var on = animOn && top + g.h > 0 && top < vh;
      if (on !== g.on) { g.on = on; g.el.classList.toggle('on', on); }
    });
    /* ceasul, punctele și „Oprește animațiile” apar doar în poveste (în hero și în panou sunt ascunse); în afara poveștii tonul e cel crem */
    root.classList.toggle('in-story', !!found);
    if (!found && cur) { cur = null; root.setAttribute('data-tone', 'warm'); }
    if (found && found !== cur) {
      cur = found;
      root.setAttribute('data-tone', found.el.getAttribute('data-tone') || 'warm');
      dotLinks.forEach(function (a, i) {
        a.setAttribute('aria-current', a.getAttribute('data-ch') === found.id ? 'true' : 'false');
        a.classList.toggle('seen', i < foundI);
      });
    }
    if (found) {
      var t = found.el.getAttribute('data-time');
      var s = found.el.getAttribute('data-sub');
      if (found.id === 'ch6') {
        var mm = null;
        moms.forEach(function (m) { var top = m.top - y; if (top <= mid + vh * 0.15 && top + m.h > mid - vh * 0.15) { mm = m; } });
        if (mm) { t = mm.el.getAttribute('data-time'); s = mm.el.getAttribute('data-sub'); }
      }
      if (found.id === 'ch0' && !introDone) { t = lastT; }
      setClock(t || found.el.getAttribute('data-label'), s);
    }
    dockUpdate(y, found ? found.id : '');
  }
  window.addEventListener('scroll', req, { passive: true });
  window.addEventListener('resize', measure);
  if (window.ResizeObserver) {
    var ro = new window.ResizeObserver(function () { measure(); });
    chs.forEach(function (g) { ro.observe(g.el); });
  }
  root.addEventListener('toggle', function () { measure(); }, true);
  if (document.fonts && document.fonts.ready) { document.fonts.ready.then(measure); }
  window.addEventListener('load', measure);
  document.addEventListener('visibilitychange', function () { root.classList.toggle('hid', document.hidden); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Tab') { kb = true; if (dock) { dock.classList.remove('away'); } } });
  document.addEventListener('pointerdown', function () { kb = false; });
  if (animOn) {
    var t0 = performance.now();
    (function tw(t) {
      var k = clamp((t - t0) / 2600, 0, 1);
      introP = k * 0.42;
      req();
      if (k < 1) { window.requestAnimationFrame(tw); } else { introDone = true; }
    })(t0);
  }

  /* ---------- animații pornite / oprite, varianta simplă ---------- */
  var btnA = $('#anim');
  var btnA2 = $('#anim2');
  var btnS = $('#simple');
  function setAnim(on) {
    animOn = on;
    root.classList.toggle('noanim', !on);
    [btnA, btnA2].forEach(function (b) { if (b) { b.setAttribute('aria-pressed', String(!on)); } });
    chs.forEach(function (g) { g.p = -1; });
    req();
  }
  if (btnA) { btnA.addEventListener('click', function () { setAnim(!animOn); }); }
  if (btnA2) { btnA2.hidden = false; btnA2.setAttribute('aria-pressed', String(!animOn)); btnA2.addEventListener('click', function () { setAnim(!animOn); }); }
  if (btnS) {
    btnS.hidden = false;
    btnS.addEventListener('click', function () {
      simple = !simple;
      root.classList.toggle('simple', simple);
      btnS.textContent = simple ? 'Înapoi la varianta cu animații' : 'Vezi varianta simplă';
      if (simple) { setAnim(false); } else { setAnim(!reduce); }
      measure();
    });
  }
  if (reduce) { setAnim(false); }

  /* ---------- puncte active (capitolul 1): întrebarea se citește sub scenă, deci merge și pe telefon ---------- */
  $$('.hs').forEach(function (h) {
    var cap = $('.hs-cap', h.closest('.fig'));
    var say = function () { if (cap) { cap.textContent = h.getAttribute('data-q'); } };
    h.addEventListener('click', say);
    h.addEventListener('focus', say);
    h.addEventListener('mouseenter', say);
  });

  /* ---------- glisor înainte / după ---------- */
  $$('.cmp').forEach(function (c) {
    var hd = $('.hd', c);
    var btns = $$('.cmp-btns button', c.parentNode);
    function setV(v) {
      v = clamp(v, 0, 100);
      c.style.setProperty('--v', v + '%');
      hd.setAttribute('aria-valuenow', String(Math.round(v)));
      hd.setAttribute('aria-valuetext', v > 66 ? 'Înainte' : (v < 34 ? 'După' : 'Înainte și după, ' + Math.round(v) + ' la sută'));
      if (btns.length > 1) { btns[0].setAttribute('aria-pressed', String(v >= 95)); btns[1].setAttribute('aria-pressed', String(v <= 5)); }
    }
    setV(50);
    var drag = false;
    function pos(e) { var r = c.getBoundingClientRect(); setV((e.clientX - r.left) / r.width * 100); }
    hd.addEventListener('pointerdown', function (e) { drag = true; try { hd.setPointerCapture(e.pointerId); } catch (x) { /* fără captură */ } e.preventDefault(); });
    c.addEventListener('pointerdown', function (e) { if (e.target === hd) { return; } drag = true; pos(e); try { c.setPointerCapture(e.pointerId); } catch (x) { /* fără captură */ } });
    c.addEventListener('pointermove', function (e) { if (drag) { pos(e); } });
    window.addEventListener('pointerup', function () { drag = false; });
    window.addEventListener('pointercancel', function () { drag = false; });
    hd.addEventListener('keydown', function (e) {
      var v = Number(hd.getAttribute('aria-valuenow'));
      if (e.key === 'ArrowLeft') { setV(v - 5); e.preventDefault(); } else if (e.key === 'ArrowRight') { setV(v + 5); e.preventDefault(); } else if (e.key === 'Home') { setV(0); e.preventDefault(); } else if (e.key === 'End') { setV(100); e.preventDefault(); }
    });
    if (btns.length > 1) { btns[0].addEventListener('click', function () { setV(100); }); btns[1].addEventListener('click', function () { setV(0); }); }
  });

  /* ---------- fișa de aprobare (15:00): omul decide ---------- */
  var res = $('#fres');
  $$('#fisa [data-f]').forEach(function (b) {
    b.addEventListener('click', function () {
      if (!res) { return; }
      res.textContent = b.getAttribute('data-f') === 'ok' ? 'Aprobat de tine. Răspunsul pleacă acum, cu aprobarea ta.' : 'Trimis înapoi, cu o observație de la tine. Nu pleacă nimic spre client.';
    });
  });

  /* ---------- sertare de stadiu (capitolul 9) ---------- */
  $$('.drawers button').forEach(function (b) {
    b.addEventListener('click', function () { b.setAttribute('aria-expanded', String(b.getAttribute('aria-expanded') !== 'true')); });
  });

  /* ---------- capitolul 8: alege-ți povestea ---------- */
  /* scroll + focus: următorul Tab continuă din capitolul ales (WCAG 2.4.3), nu de la cardul apăsat */
  function goTo(id, openId) {
    var el = document.getElementById(id);
    if (!el) { return; }
    el.scrollIntoView({ behavior: animOn ? 'smooth' : 'auto', block: 'start' });
    var target = null;
    if (openId) {
      var d = document.getElementById(openId);
      if (d) { target = d.querySelector('a, summary'); }
    }
    target = target || el.querySelector('h2') || el;
    if (!target.hasAttribute('tabindex') && !/^(A|BUTTON|SUMMARY|INPUT)$/.test(target.tagName)) { target.setAttribute('tabindex', '-1'); }
    try { target.focus({ preventScroll: true }); } catch (x) { target.focus(); }
  }
  var toastTimer = 0;
  $$('.choice').forEach(function (a) {
    a.addEventListener('click', function (e) {
      e.preventDefault();
      var o = a.getAttribute('data-open');
      if (chosen) {
        chosen.textContent = 'Ai ales: „' + a.getAttribute('data-t') + '” ';
        var chg = document.createElement('button');
        chg.type = 'button';
        chg.textContent = 'Schimbă';
        chg.addEventListener('click', function () { window.clearTimeout(toastTimer); chosen.classList.remove('on'); goTo('ch8'); });
        chosen.appendChild(chg);
        chosen.classList.add('on');
        /* toast-ul nu rămâne peste text: dispare după 6 s (rămâne cât timp focusul e pe „Schimbă”) */
        window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(function () { if (!chosen.contains(document.activeElement)) { chosen.classList.remove('on'); } }, 6000);
      }
      goTo(a.getAttribute('data-ch'), o);
    });
  });

  /* calculatoarele rulează o singură dată, în panou: linkurile din poveste (data-calc-go) duc acolo și mută focusul pe primul câmp */
  $$('[data-calc-go]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      var id = (a.getAttribute('href') || '').substring(1);
      var el = document.getElementById(id);
      if (!el) { return; }
      e.preventDefault();
      el.scrollIntoView({ behavior: animOn ? 'smooth' : 'auto', block: 'start' });
      var f = el.querySelector('input') || el.querySelector('h2');
      if (f) { if (f.tagName !== 'INPUT') { f.setAttribute('tabindex', '-1'); } try { f.focus({ preventScroll: true }); } catch (x) { f.focus(); } }
      if (window.history && window.history.pushState) { window.history.pushState(null, '', '#' + id); }
    });
  });

  /* „Ai nevoie de...”: completează formularul cu fraza aleasă (fără JS, linkul duce la formular) */
  $$('[data-need]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      var form = document.getElementById('lead');
      var ta = form && form.elements ? form.elements.proces : null;
      if (!form || !ta) { return; }
      e.preventDefault();
      ta.value = a.getAttribute('data-need') || '';
      form.scrollIntoView({ behavior: animOn ? 'smooth' : 'auto', block: 'center' });
      try { ta.focus({ preventScroll: true }); } catch (x) { ta.focus(); }
    });
  });

  measure();
  frame();
})();
