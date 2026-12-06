/* „Vorbește cu un agent AI”: conversația demonstrativă (POST /api/agent, răspuns NDJSON în flux).
 * CSP: script-src 'self', connect-src 'self' (fetch doar spre /api/agent). Textul agentului se pune DOAR cu textContent (fără HTML din model).
 * Conversația stă doar în memoria paginii: nu se salvează în localStorage/cookie; dispare la închiderea paginii sau la „Șterge conversația”. */
(function () {
  'use strict';
  var ENDPOINT = '/api/agent';
  /* aceleași tipare ca în functions/api/agent.js (hasPII; fără lookbehind, pentru browsere mai vechi): mesajul nu pleacă dacă pare să conțină date personale */
  var PII = [
    /[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/i,
    /(?:\+|00)\s*40[\s.-]*(?:\(0\)|0)?[\s.-]*[237](?:[\s.()-]*\d){8}(?!\d|[.,]\d)/,
    /(?:^|[^\d.,])0[\s.-]*[237](?:[\s.()-]*\d){8}(?!\d|[.,]\d)/,
    /(?:^|[^\d.,])[1-8](?: ?\d){12}(?!\d|[.,]\d)/,
    /\bRO\s*\d{2}\s*[A-Z]{4}(?:\s*[A-Z0-9]){16}\b/i
  ];
  var hasPII = function (s) { return PII.some(function (re) { return re.test(s); }); };
  var bytes = function (s) { return new TextEncoder().encode(s).byteLength; };
  /* modelul e instruit să scrie text simplu; dacă scapă totuși Markdown, îl curățăm vizual */
  var clean = function (s) { return s.replace(/\*\*|__/g, '').replace(/^#{1,6}\s+/gm, '').replace(/`/g, ''); };

  function init(root) {
    var L, S;
    try { L = JSON.parse(root.getAttribute('data-ac-limits')); S = JSON.parse(root.getAttribute('data-ac-strings')); } catch (e) { return; }
    var q = function (a) { return root.querySelector('[' + a + ']'); };
    var app = q('data-ac-app'); var nojs = q('data-ac-nojs');
    var log = q('data-ac-log'); var typing = q('data-ac-typing'); var live = q('data-ac-live'); var alertEl = q('data-ac-alert');
    var after = q('data-ac-after'); var form = q('data-ac-form'); var input = q('data-ac-in'); var cnt = q('data-ac-cnt');
    var send = q('data-ac-send'); var clear = q('data-ac-clear'); var exw = q('data-ac-exw');
    if (!app || !form || !input || !log || !window.fetch || !window.TextDecoder || !window.ReadableStream) { return; }
    app.hidden = false; if (nojs) { nojs.hidden = true; }

    var history = []; /* [{role, content}] trimis la fiecare cerere; doar în memorie */
    var busy = false; var ctl = null;

    var users = function () { return history.filter(function (m) { return m.role === 'user'; }); };
    var userBytes = function () { return users().reduce(function (n, m) { return n + bytes(m.content); }, 0); };
    var atLimit = function () { return users().length >= L.userMsgs || userBytes() >= L.userBytes; };

    function setCount() {
      var n = input.value.length;
      cnt.textContent = S.contor.replace('{n}', String(n)).replace('{max}', String(L.userChars));
      cnt.classList.toggle('near', n > L.userChars * 0.9);
    }
    function showAlert(msg, withLink) {
      alertEl.textContent = msg;
      if (withLink) { var a = document.createElement('a'); a.href = '/contact/'; a.textContent = ' /contact/'; a.setAttribute('data-cta', 'agent-ai-eroare'); alertEl.appendChild(a); }
      alertEl.hidden = false;
    }
    function hideAlert() { alertEl.hidden = true; alertEl.textContent = ''; }
    function setBusy(b) {
      busy = b; send.disabled = b; input.setAttribute('aria-busy', b ? 'true' : 'false');
      typing.hidden = !b;
      if (b) { live.textContent = S.scrie; }
    }
    function lockIfLimit() {
      if (!atLimit()) { return false; }
      input.disabled = true; send.disabled = true;
      showAlert(S.limita, false);
      after.hidden = false;
      return true;
    }
    function bubble(role) {
      var wrap = document.createElement('div');
      wrap.className = 'ac-msg ' + (role === 'user' ? 'ac-u' : 'ac-a');
      var lab = document.createElement('p'); lab.className = 'ac-who';
      lab.textContent = role === 'user' ? S.tu : S.eticheta;
      var body = document.createElement('p'); body.className = 'ac-txt';
      if (role !== 'user') { wrap.setAttribute('data-ai-generated', 'true'); }
      wrap.appendChild(lab); wrap.appendChild(body); log.appendChild(wrap);
      return { wrap: wrap, body: body };
    }
    function scrollTo(el) {
      var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      var r = el.getBoundingClientRect();
      if (r.bottom > window.innerHeight || r.top < 0) { el.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' }); }
    }

    async function ask(text) {
      hideAlert();
      text = text.replace(/\r\n?/g, '\n').trim();
      if (!text || busy) { return; }
      if (text.length > L.userChars) { showAlert(S.err_invalid, false); return; }
      if (hasPII(text)) { showAlert(S.err_pii, false); input.focus(); return; }
      if (atLimit() || userBytes() + bytes(text) > L.userBytes) { lockIfLimit() || showAlert(S.limita, false); after.hidden = false; return; }

      history.push({ role: 'user', content: text });
      var u = bubble('user'); u.body.textContent = text;
      input.value = ''; setCount();
      if (exw) { exw.hidden = true; }
      clear.hidden = false; after.hidden = true;
      setBusy(true);
      var a = null; var acc = ''; var final = null;
      ctl = new AbortController();
      var myCtl = ctl;
      try {
        var res = await fetch(ENDPOINT, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', cache: 'no-store',
          body: JSON.stringify({ messages: history }), signal: myCtl.signal
        });
        if (!res.ok || !res.body) {
          final = res.status === 422 ? 'pii' : (res.status === 400 || res.status === 413 ? 'invalid' : 'error');
        } else {
          var reader = res.body.getReader(); var dec = new TextDecoder(); var buf = '';
          for (;;) {
            var r = await reader.read();
            if (r.done) { break; }
            buf += dec.decode(r.value, { stream: true });
            var i;
            while ((i = buf.indexOf('\n')) >= 0) {
              var line = buf.slice(0, i); buf = buf.slice(i + 1);
              if (!line) { continue; }
              var ev; try { ev = JSON.parse(line); } catch (e) { continue; }
              if (ev.t === 'd' && typeof ev.v === 'string') {
                if (!a) { a = bubble('assistant'); typing.hidden = true; }
                acc += ev.v;
                a.body.textContent = clean(acc);
              } else if (ev.t === 'reset') { acc = ''; if (a) { a.body.textContent = ''; } /* fallback pe alt model: textul parțial se aruncă */
              } else if (ev.t === 'end') { final = ev.cut ? 'cut' : 'ok'; }
              else if (ev.t === 'refusal') { final = 'refusal'; }
              else if (ev.t === 'error') { final = 'error'; }
            }
          }
          if (!final) { final = 'error'; }
        }
      } catch (e) {
        final = myCtl.signal.aborted ? 'aborted' : 'error';
      }
      if (myCtl !== ctl) { return; } /* conversația a fost ștearsă între timp */
      ctl = null; setBusy(false);

      if (final === 'ok' || final === 'cut') {
        var txt = clean(acc).trim();
        if (final === 'cut') { txt += S.taiat; }
        if (!a) { a = bubble('assistant'); }
        a.body.textContent = txt;
        history.push({ role: 'assistant', content: txt.slice(0, L.assistantChars) });
        live.textContent = S.eticheta + ': ' + txt;
        after.hidden = false;
        lockIfLimit();
        scrollTo(after);
      } else {
        /* refuz, eroare sau întrerupere: răspunsul parțial se aruncă, mesajul vizitatorului iese din istoric (îl poate reformula) */
        history.pop();
        if (a) { a.wrap.remove(); }
        if (final === 'pii' || final === 'invalid') { u.wrap.remove(); input.value = text; setCount(); }
        live.textContent = '';
        if (final === 'pii') { showAlert(S.err_pii, false); }
        else if (final === 'invalid') { showAlert(S.err_invalid, false); }
        else if (final === 'refusal') { showAlert(S.err_refuz, false); }
        else if (final !== 'aborted') { showAlert(S.err_indisponibil, true); after.hidden = false; }
        if (!history.length) { clear.hidden = log.children.length === 0; if (exw && !log.children.length) { exw.hidden = false; } }
      }
      if (!input.disabled) { input.focus(); }
    }

    form.addEventListener('submit', function (e) { e.preventDefault(); ask(input.value); });
    input.addEventListener('input', setCount);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(input.value); }
    });
    root.querySelectorAll('[data-ac-ex]').forEach(function (b) {
      b.addEventListener('click', function () { ask(b.textContent || ''); });
    });
    clear.addEventListener('click', function () {
      if (ctl) { ctl.abort(); ctl = null; }
      setBusy(false);
      history = []; log.textContent = ''; hideAlert();
      after.hidden = true; clear.hidden = true; if (exw) { exw.hidden = false; }
      input.disabled = false; send.disabled = false; input.value = ''; setCount();
      live.textContent = S.sters;
      input.focus();
    });
    setCount();
  }

  var start = function () { document.querySelectorAll('[data-ac]').forEach(init); };
  /* după primul paint (două rAF + setTimeout: primul cadru e deja desenat): secțiunea e sub hero, deci inițializarea nu concurează cu FCP/LCP */
  var raf = window.requestAnimationFrame || function (f) { return setTimeout(f, 16); };
  var later = function () { raf(function () { raf(function () { setTimeout(start, 0); }); }); };
  if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', later); } else { later(); }
}());
