/* JS minim, încărcat cu defer. Fără dependențe. Funcționează și fără el (formularul cade pe mailto). */
(function () {
  'use strict';

  /* ancore vechi de pe Acasă (v4.0: povestea era pe /) -> unde sunt acum; fragmentul nu ajunge la server, deci redirectul stă aici (UX-v41 §2.4).
     Doar pe „/” și doar pentru hash-urile din tabel; orice alt hash rămâne pe loc. Ținte noi: /o-zi-de-luni/#chN, /#cum-incepem, /#intrebari, /resurse/calculatoare/#calc-ID. */
  function hashTarget(path, hash) {
    if (path !== '/' || !hash || hash.length < 2) { return null; }
    var h = hash.slice(1);
    if (h === 'poveste') { return '/o-zi-de-luni/'; }
    if (/^ch(0|0b|[1-9])$/.test(h)) { return '/o-zi-de-luni/' + hash; }
    if (h === 'ch10') { return '/#cum-incepem'; }
    if (h === 'ch11') { return '/#intrebari'; }
    if (/^calc-d-(oprire|repetitive|decizii)$/.test(h)) { return '/o-zi-de-luni/' + hash; }
    if (/^calc-[a-z0-9-]+$/.test(h)) { return '/resurse/calculatoare/' + hash; }
    return null;
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = { hashTarget: hashTarget }; }
  if (typeof document === 'undefined') { return; }
  var moved = hashTarget(location.pathname, location.hash);
  /* alt document: navigăm și ne oprim; aceeași pagină („/#cum-incepem”, „/#intrebari”): doar fragmentul se schimbă și restul scriptului (formular, temă, bară) rulează mai departe */
  if (moved && moved.charAt(0) === '/' && moved.indexOf('/#') !== 0) { location.replace(moved); return; }
  if (moved) { location.replace(moved); }

  var bar = document.querySelector('.mbar');
  var reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var inputs = document.querySelectorAll('input, textarea');
  Array.prototype.forEach.call(inputs, function (el) {
    el.addEventListener('focus', function () { if (bar) { bar.classList.add('hide'); } });
    el.addEventListener('blur', function () { if (bar) { bar.classList.remove('hide'); } });
  });
  /* bara de jos nu acoperă „Trimite”: se oprește cât o secțiune [data-mbar-off] e în ecran (clasă separată de .hide, ca blur să n-o reafișeze) */
  var offs = document.querySelectorAll('[data-mbar-off]');
  if (bar && offs.length && 'IntersectionObserver' in window) {
    var seen = [];
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        var i = seen.indexOf(e.target);
        if (e.isIntersecting && i < 0) { seen.push(e.target); } else if (!e.isIntersecting && i >= 0) { seen.splice(i, 1); }
      });
      bar.classList.toggle('off', seen.length > 0);
    }, { threshold: 0.1 });
    Array.prototype.forEach.call(offs, function (el) { io.observe(el); });
  }

  /* „Ai nevoie de...”: completează formularul cu fraza aleasă; fără JS, linkul duce la formular (#lead) */
  Array.prototype.forEach.call(document.querySelectorAll('[data-need]'), function (a) {
    a.addEventListener('click', function (e) {
      var f = document.getElementById('lead');
      var ta = f && f.elements ? f.elements.proces : null;
      if (!f || !ta) { return; }
      e.preventDefault();
      ta.value = a.getAttribute('data-need') || '';
      f.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
      try { ta.focus({ preventScroll: true }); } catch (x) { ta.focus(); }
    });
  });

  /* comutator zi/noapte: alegerea se ține în localStorage (opțional); fără alegere, urmează setarea sistemului */
  var root = document.documentElement;
  var tbtn = document.getElementById('theme');
  if (tbtn) {
    try { var saved = window.localStorage.getItem('axa-theme'); if (saved === 'dark' || saved === 'light') { root.setAttribute('data-theme', saved); } } catch (x) { /* fără stocare: urmează sistemul */ }
    var eff = function () {
      var t = root.getAttribute('data-theme');
      if (t) { return t; }
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    };
    var paint = function () { var m = eff(); tbtn.setAttribute('data-mode', m); tbtn.setAttribute('aria-pressed', m === 'dark' ? 'true' : 'false'); };
    tbtn.hidden = false;
    paint();
    tbtn.addEventListener('click', function () {
      var n = eff() === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', n);
      try { window.localStorage.setItem('axa-theme', n); } catch (x) { /* ignorat */ }
      paint();
    });
  }

  /* meniul mobil: se închide cu Escape (focus înapoi pe buton) și la click în afara lui */
  var menu = document.querySelector('details.menu');
  if (menu) {
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && menu.open) {
        menu.open = false;
        var sm = menu.querySelector('summary');
        if (sm) { sm.focus(); }
      }
    });
    document.addEventListener('click', function (e) {
      if (!menu.open) { return; }
      if (!menu.contains(e.target)) { menu.open = false; return; }
      var a = e.target.closest ? e.target.closest('a[href^="#"]') : null;
      if (a && menu.contains(a)) { menu.open = false; }
    });
  }

  var t0 = Date.now();
  var form = document.querySelector('form[data-lead]');
  if (!form) { return; }
  form.setAttribute('novalidate', '');
  var status = form.querySelector('.status');
  var endpoint = form.getAttribute('data-endpoint') || '';
  var mail = form.getAttribute('data-email') || '';
  /* texte din content/copy.mjs, puse de build în atributele formularului */
  function msg(k) { return form.getAttribute('data-' + k) || ''; }

  function setErr(id, msg, field) {
    var box = document.getElementById(id);
    if (box) { box.textContent = msg; }
    if (field) {
      if (msg) { field.setAttribute('aria-invalid', 'true'); } else { field.removeAttribute('aria-invalid'); }
    }
  }
  function val(name) {
    var el = form.elements[name];
    return el ? String(el.value || '').trim() : '';
  }
  function validate() {
    var ok = true;
    var first = null;
    var nume = form.elements.nume;
    var tel = form.elements.telefon;
    var email = form.elements.email;
    setErr('err-nume', '', nume); setErr('err-contact', '', null);
    if (tel) { tel.removeAttribute('aria-invalid'); }
    if (email) { email.removeAttribute('aria-invalid'); }
    if (!val('nume')) { setErr('err-nume', msg('e-nume'), nume); ok = false; first = first || nume; }
    var t = val('telefon');
    var e = val('email');
    if (!t && !e) {
      setErr('err-contact', msg('e-contact'), null);
      if (tel) { tel.setAttribute('aria-invalid', 'true'); }
      if (email) { email.setAttribute('aria-invalid', 'true'); }
      ok = false; first = first || tel;
    } else if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) {
      setErr('err-contact', msg('e-email'), null);
      if (email) { email.setAttribute('aria-invalid', 'true'); }
      ok = false; first = first || email;
    }
    if (first) { first.focus(); }
    return ok;
  }
  function say(cls, msg) {
    if (!status) { return; }
    status.className = 'status ' + cls;
    status.textContent = msg;
  }
  /* serverul cere website cu schemă și telefon doar din cifre și + ( ) . - spațiu: normalizăm ca utilizatorul să nu ajungă degeaba pe mailto */
  function normWeb(w) { return w && !/^https?:\/\//i.test(w) ? 'https://' + w : w; }
  function normTel(t) { return t.replace(/[^0-9+().\s-]/g, ''); }
  function payload() {
    return {
      nume: val('nume'), telefon: normTel(val('telefon')), email: val('email'), firma: val('firma'),
      proces: val('proces'), website: normWeb(val('website')), pagina: location.pathname,
      hp_x7: val('hp_x7'), elapsed_ms: Date.now() - t0
    };
  }
  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (!validate()) { return; }
    var d = payload();
    /* mailto cu textul completat (calea implicită fără endpoint și rezerva când serverul nu răspunde 2xx: textul nu se pierde) */
    function viaMailto(fallback) {
      var proc = d.proces.length > 1500 ? d.proces.slice(0, 1500) + ' […]' : d.proces; /* textarea acceptă 1.500 de caractere: nu tăiem mai devreme */
      var body = 'Nume: ' + d.nume + '\nTelefon: ' + d.telefon + '\nEmail: ' + d.email + '\nFirma: ' + d.firma +
        '\nWebsite: ' + d.website + '\n\n' + msg('m-corp') + '\n' + proc + '\n\n(trimis de pe ' + d.pagina + ')';
      location.href = 'mailto:' + mail + '?subject=' + encodeURIComponent(msg('m-subiect')) +
        '&body=' + encodeURIComponent(body);
      say('ok', msg(fallback ? 'm-fb' : 'm-ok'));
    }
    if (endpoint) {
      say('', 'Se trimite…');
      /* câmpul-capcană și timpul de completare ajung la server, care decide (răspunde 200 fără livrare). Nu abandonăm tăcut: autofill-ul poate completa câmpul. */
      var ctl = new AbortController();
      var to = setTimeout(function () { ctl.abort(); }, 15000);
      var btn = form.querySelector('button[type=submit]');
      if (btn) { btn.disabled = true; }
      fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d), signal: ctl.signal })
        .then(function (r) {
          clearTimeout(to);
          if (!r.ok) { throw new Error('http ' + r.status); }
          say('ok', msg('m-sent'));
          location.href = '/multumim/';
        })
        .catch(function () {
          clearTimeout(to);
          if (btn) { btn.disabled = false; }
          viaMailto(true); /* 503 (cheie lipsă sau Resend căzut), rețea, timeout: cade pe mailto, cu textul completat */
        });
      return;
    }
    viaMailto();
  });
})();
