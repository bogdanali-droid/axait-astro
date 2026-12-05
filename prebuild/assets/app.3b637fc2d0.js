/* JS minim, încărcat cu defer. Fără dependențe. Funcționează și fără el (formularul cade pe mailto). */
(function () {
  'use strict';
  var bar = document.querySelector('.mbar');
  var inputs = document.querySelectorAll('input, textarea');
  Array.prototype.forEach.call(inputs, function (el) {
    el.addEventListener('focus', function () { if (bar) { bar.classList.add('hide'); } });
    el.addEventListener('blur', function () { if (bar) { bar.classList.remove('hide'); } });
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
    if (!val('nume')) { setErr('err-nume', 'Scrie-ne cum te cheamă.', nume); ok = false; first = first || nume; }
    var t = val('telefon');
    var e = val('email');
    if (!t && !e) {
      setErr('err-contact', 'Completează cel puțin un telefon sau un email, ca să îți putem răspunde.', null);
      if (tel) { tel.setAttribute('aria-invalid', 'true'); }
      if (email) { email.setAttribute('aria-invalid', 'true'); }
      ok = false; first = first || tel;
    } else if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) {
      setErr('err-contact', 'Emailul nu pare complet. Verifică-l sau lasă doar telefonul.', null);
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
  function payload() {
    return {
      nume: val('nume'), telefon: val('telefon'), email: val('email'), firma: val('firma'),
      proces: val('proces'), website: val('website'), pagina: location.pathname,
      hp_x7: val('hp_x7'), elapsed_ms: Date.now() - t0
    };
  }
  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (!validate()) { return; }
    var d = payload();
    if (endpoint) {
      say('', 'Se trimite…');
      /* câmpul-capcană și timpul de completare ajung la server, care decide (răspunde 200 fără livrare). Nu abandonăm tăcut: autofill-ul poate completa câmpul. */
      var ctl = new AbortController();
      var to = setTimeout(function () { ctl.abort(); }, 15000);
      fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d), signal: ctl.signal })
        .then(function (r) {
          clearTimeout(to);
          if (!r.ok) { throw new Error('http ' + r.status); }
          location.href = '/multumim/';
        })
        .catch(function () {
          clearTimeout(to);
          say('bad', 'Nu am putut trimite acum. Scrie-ne direct la ' + mail + ' și îți răspundem.');
        });
      return;
    }
    var proc = d.proces.length > 1200 ? d.proces.slice(0, 1200) + ' […]' : d.proces;
    var body = 'Nume: ' + d.nume + '\nTelefon: ' + d.telefon + '\nEmail: ' + d.email + '\nFirma: ' + d.firma +
      '\nWebsite: ' + d.website + '\n\nProcesul care mă consumă:\n' + proc + '\n\n(trimis de pe ' + d.pagina + ')';
    location.href = 'mailto:' + mail + '?subject=' + encodeURIComponent('Cerere de pe site: 20 de minute') +
      '&body=' + encodeURIComponent(body);
    say('ok', 'Am deschis aplicația ta de email cu mesajul completat. Dacă nu s-a deschis nimic, scrie-ne la ' + mail + '.');
  });
})();
