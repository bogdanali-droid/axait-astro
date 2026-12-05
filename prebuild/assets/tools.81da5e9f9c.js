/* Evaluator de expresii aritmetice, fără eval/Function. Același fișier rulează în browser (global AxaExpr) și în teste (require).
 * Gramatică: + - * / paranteze, minus/plus unar, numere (cu punct zecimal), nume de câmpuri, min(...), max(...), round(x[, zecimale]), floor, ceil, abs. */
(function (root) {
  'use strict';
  const MAX_LEN = 300;
  const MAX_DEPTH = 40;
  const FUNCS = { min: [1, 20], max: [1, 20], round: [1, 2], floor: [1, 1], ceil: [1, 1], abs: [1, 1] };

  function tokenize(src) {
    const out = [];
    let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === ' ' || c === '\t' || c === '\n') { i += 1; continue; }
      if ('+-*/(),'.indexOf(c) >= 0) { out.push({ t: c }); i += 1; continue; }
      if ((c >= '0' && c <= '9') || c === '.') {
        let j = i;
        while (j < src.length && ((src[j] >= '0' && src[j] <= '9') || src[j] === '.')) { j += 1; }
        const raw = src.slice(i, j);
        if (!/^(\d+\.?\d*|\.\d+)$/.test(raw)) { throw new Error('număr invalid: ' + raw); }
        out.push({ t: 'num', v: Number(raw) });
        i = j;
        continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        let j = i;
        while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) { j += 1; }
        out.push({ t: 'id', v: src.slice(i, j) });
        i = j;
        continue;
      }
      throw new Error('caracter nepermis: ' + c);
    }
    return out;
  }

  function parse(src) {
    const s = String(src);
    if (!s.trim()) { throw new Error('expresie goală'); }
    if (s.length > MAX_LEN) { throw new Error('expresie prea lungă'); }
    const tk = tokenize(s);
    const names = [];
    let p = 0;
    const peek = () => (p < tk.length ? tk[p].t : 'end');
    const eat = (t) => { if (peek() !== t) { throw new Error('se aștepta ' + t); } p += 1; };
    function expr(d) {
      if (d > MAX_DEPTH) { throw new Error('expresie prea adâncă'); }
      let l = term(d);
      while (peek() === '+' || peek() === '-') { const op = tk[p].t; p += 1; l = { k: 'bin', op, l, r: term(d) }; }
      return l;
    }
    function term(d) {
      let l = unary(d);
      while (peek() === '*' || peek() === '/') { const op = tk[p].t; p += 1; l = { k: 'bin', op, l, r: unary(d) }; }
      return l;
    }
    function unary(d) {
      if (peek() === '-' || peek() === '+') { const op = tk[p].t; p += 1; return { k: 'un', op, x: unary(d + 1) }; }
      return atom(d);
    }
    function atom(d) {
      const k = peek();
      if (k === 'num') { const n = tk[p].v; p += 1; return { k: 'num', v: n }; }
      if (k === '(') { p += 1; const e = expr(d + 1); eat(')'); return e; }
      if (k === 'id') {
        const name = tk[p].v; p += 1;
        if (peek() === '(') {
          if (!Object.prototype.hasOwnProperty.call(FUNCS, name)) { throw new Error('funcție necunoscută: ' + name); }
          p += 1;
          const args = [];
          if (peek() !== ')') { args.push(expr(d + 1)); while (peek() === ',') { p += 1; args.push(expr(d + 1)); } }
          eat(')');
          const [lo, hi] = FUNCS[name];
          if (args.length < lo || args.length > hi) { throw new Error('număr de argumente greșit la ' + name); }
          return { k: 'fn', name, args };
        }
        if (names.indexOf(name) < 0) { names.push(name); }
        return { k: 'var', name };
      }
      throw new Error('expresie incompletă');
    }
    const ast = expr(0);
    if (p !== tk.length) { throw new Error('rest neașteptat în expresie'); }
    return { ast, names };
  }

  function roundTo(x, d) {
    if (!Number.isFinite(x)) { return x; }
    const dd = Math.trunc(d);
    if (dd < 0 || dd > 6) { throw new Error('zecimale 0..6'); }
    const sign = x < 0 ? -1 : 1;
    const abs = Math.abs(x);
    if (abs >= 1e15) { return x; } /* peste 15 cifre nu mai există zecimale de rotunjit */
    /* valorile în notație exponențială (de ex. 1e-7) nu trec prin trucul cu șir; înmulțirea e sigură la scara asta */
    if (/e/i.test(String(abs))) { return (sign * Math.round(abs * Math.pow(10, dd))) / Math.pow(10, dd) || 0; }
    return sign * Number(Math.round(Number(abs + 'e' + dd)) + 'e-' + dd) || 0;
  }

  function run(n, env) {
    switch (n.k) {
      case 'num': return n.v;
      case 'var':
        if (!Object.prototype.hasOwnProperty.call(env, n.name)) { throw new Error('nume necunoscut: ' + n.name); }
        return Number(env[n.name]);
      case 'un': return n.op === '-' ? -run(n.x, env) : run(n.x, env);
      case 'bin': {
        const a = run(n.l, env); const b = run(n.r, env);
        if (n.op === '+') { return a + b; }
        if (n.op === '-') { return a - b; }
        if (n.op === '*') { return a * b; }
        return a / b;
      }
      default: {
        const v = n.args.map((x) => run(x, env));
        if (n.name === 'min') { return Math.min.apply(null, v); }
        if (n.name === 'max') { return Math.max.apply(null, v); }
        if (n.name === 'round') { return roundTo(v[0], v.length > 1 ? v[1] : 0); }
        if (n.name === 'floor') { return Math.floor(v[0]); }
        if (n.name === 'ceil') { return Math.ceil(v[0]); }
        return Math.abs(v[0]);
      }
    }
  }

  /* evaluate(parsed, env) -> număr finit sau aruncă eroare (împărțire la zero, nume lipsă) */
  function evaluate(parsed, env) {
    const v = run(parsed.ast, env);
    if (!Number.isFinite(v)) { throw new Error('rezultat nedefinit (de exemplu împărțire la zero)'); }
    return v;
  }

  /* Număr în format românesc. „1.000” = o mie (punct la mii), „1,5” = unu virgulă cinci; nimic altceva (nici „1e3”, nici negative).
     max (opțional): dacă e sub 1000, „12.345” nu poate fi o mie, deci punctul e zecimal (12,345). */
  function parseRo(txt, max) {
    const raw = String(txt).replace(/[\s\u00a0\u202f]/g, '');
    const smallRange = typeof max === 'number' && Number.isFinite(max) && max < 1000;
    if (smallRange && /^\d+\.\d+$/.test(raw)) { return Number(raw); }
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(raw)) { return Number(raw.replace(/\./g, '').replace(',', '.')); }
    if (/^\d+([.,]\d+)?$/.test(raw)) { return Number(raw.replace(',', '.')); }
    return NaN;
  }

  const api = { parse, evaluate, parseRo };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; } else { root.AxaExpr = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this);

/* Ghid, calculatoare, filtre de portofoliu. Încărcat (defer) doar pe paginile care le au. Fără dependențe, fără stocare, fără rețea. Cere AxaExpr (expr.cjs, concatenat înaintea acestui fișier). */
(function () {
  'use strict';
  /* fiecare widget rulează izolat: o eroare într-unul nu oprește celelalte de pe aceeași pagină */
  const each = (sel, fn) => { document.querySelectorAll(sel).forEach((el) => { try { fn(el); } catch (e) { /* widget stricat: rămâne varianta fără JS */ } }); };

  /* ---------- Ghid ---------- */
  each('[data-ghid]', (root) => {
    const ui = root.querySelector('.ghid-ui');
    const fb = root.querySelector('.ghid-fb');
    const steps = Array.from(root.querySelectorAll('.gq'));
    const results = Array.from(root.querySelectorAll('.gr'));
    const prog = root.querySelector('.gprog');
    const more = root.querySelector('.gmore');
    const back = root.querySelector('[data-back]');
    const reset = root.querySelector('[data-reset]');
    if (!ui || !fb || !steps.length || !prog || !more || !back || !reset || steps.some((s) => !s.querySelector('h3')) || results.some((r) => !r.querySelector('h3'))) { return; }
    const names = {};
    results.forEach((r) => { names[r.getAttribute('data-res')] = { h: r.querySelector('h3').textContent, href: (r.querySelector('a') || {}).href }; });
    let cur = 0;
    let picks = [];
    const focusHead = (el) => { if (el) { el.setAttribute('tabindex', '-1'); el.focus(); } };
    const show = () => {
      steps.forEach((s, i) => { s.hidden = i !== cur; });
      results.forEach((r) => { r.hidden = true; });
      more.hidden = true;
      prog.textContent = 'Întrebarea ' + (cur + 1) + ' din ' + steps.length;
      back.hidden = cur === 0;
      reset.hidden = cur === 0;
    };
    /* câștigă ramura cu cele mai multe răspunsuri; la egalitate, cea a răspunsului dat mai devreme */
    const finish = () => {
      const score = {};
      const first = {};
      picks.forEach((r, i) => { score[r] = (score[r] || 0) + 1; if (first[r] === undefined) { first[r] = i; } });
      const order = Object.keys(score).sort((a, b) => (score[b] - score[a]) || (first[a] - first[b]));
      steps.forEach((s) => { s.hidden = true; });
      prog.textContent = 'Gata';
      results.forEach((r) => { r.hidden = r.getAttribute('data-res') !== order[0]; });
      const second = order[1];
      if (second && names[second]) {
        const a = more.querySelector('[data-alt]');
        a.textContent = names[second].h;
        a.href = names[second].href;
        more.hidden = false;
      }
      back.hidden = false;
      reset.hidden = false;
      focusHead(root.querySelector('.gr:not([hidden]) h3'));
    };
    root.addEventListener('click', (ev) => {
      const t = ev.target;
      if (!(t instanceof Element)) { return; }
      const opt = t.closest('.opt');
      if (opt) {
        picks[cur] = opt.getAttribute('data-w');
        if (cur + 1 < steps.length) { cur += 1; show(); focusHead(steps[cur].querySelector('h3')); } else { finish(); }
        return;
      }
      /* M3: butonul apăsat dispare (hidden) în show(), deci mutăm focusul pe titlul întrebării afișate */
      if (t.closest('[data-back]')) {
        if (steps.every((s) => s.hidden)) { show(); } else if (cur > 0) { cur -= 1; show(); }
        focusHead(steps[cur].querySelector('h3'));
        return;
      }
      if (t.closest('[data-reset]')) { cur = 0; picks = []; show(); focusHead(steps[0].querySelector('h3')); }
    });
    fb.hidden = true;
    ui.hidden = false;
    show();
  });

  /* ---------- Calculatoare ---------- */
  const fmt = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 2 });
  each('[data-calc]', (root) => {
    const form = root.querySelector('.calc-form');
    const given = root.querySelector('.calc-given');
    const msg = root.querySelector('.calc-msg');
    const sum = root.querySelector('[data-sum]');
    const inputs = Array.from(root.querySelectorAll('input[data-f]'));
    const outs = Array.from(root.querySelectorAll('output[data-expr]')).map((o) => {
      let parsed = null;
      try { parsed = AxaExpr.parse(o.getAttribute('data-expr')); } catch (e) { parsed = null; }
      const dt = o.closest('.rez') && o.closest('.rez').querySelector('dt');
      return { el: o, parsed, label: dt ? dt.textContent.trim() : '' };
    });
    if (!form || !inputs.length) { return; }
    form.hidden = false;
    if (given) { given.hidden = true; }
    form.addEventListener('submit', (ev) => { ev.preventDefault(); });
    /* M1: o singură regiune live (data-sum), cu etichete, actualizată cu întârziere; la încărcare nu anunță nimic */
    let timer = 0;
    const announce = (text) => {
      if (!sum) { return; }
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { sum.textContent = text; }, 600);
    };
    const update = (user) => {
      const env = {};
      let ok = true;
      inputs.forEach((inp) => {
        const err = document.getElementById(inp.id + '-e');
        const raw = inp.value.trim();
        const min = Number(inp.getAttribute('data-min')); const max = Number(inp.getAttribute('data-max'));
        const v = AxaExpr.parseRo(raw, max);
        let m = '';
        if (raw === '' || !Number.isFinite(v)) { m = 'Scrie un număr.'; } else if (v < min || v > max) { m = 'Valoarea trebuie să fie între ' + fmt.format(min) + ' și ' + fmt.format(max) + '.'; }
        if (err) { err.textContent = m; }
        if (m) { inp.setAttribute('aria-invalid', 'true'); ok = false; } else { inp.removeAttribute('aria-invalid'); env[inp.getAttribute('data-f')] = v; }
      });
      let bad = false;
      outs.forEach((o) => {
        if (!ok || !o.parsed) { o.el.textContent = '—'; return; }
        try { o.el.textContent = fmt.format(AxaExpr.evaluate(o.parsed, env)); } catch (e) { o.el.textContent = '—'; bad = true; }
      });
      const text = !ok ? 'Corectează câmpurile marcate ca să vezi rezultatul.' : (bad ? 'Nu se poate calcula cu aceste valori (de exemplu împărțire la zero).' : '');
      if (msg) { msg.textContent = text; }
      if (user === true) { announce(text || outs.map((o) => o.label + ': ' + o.el.textContent + (o.el.getAttribute('data-unit') ? ' ' + o.el.getAttribute('data-unit') : '')).join('; ')); }
    };
    inputs.forEach((i) => i.addEventListener('input', () => update(true)));
    update(false);
  });

  /* ---------- Filtre portofoliu ---------- */
  each('[data-filter]', (bar) => {
    const cards = Array.from(document.querySelectorAll('.proj[data-mat]'));
    const count = bar.querySelector('[data-count]');
    const chips = Array.from(bar.querySelectorAll('.chip'));
    const state = { ramura: '', mat: '' };
    bar.hidden = false;
    chips.forEach((c) => c.addEventListener('click', () => {
      const k = c.getAttribute('data-k');
      state[k] = c.getAttribute('data-m');
      chips.forEach((x) => { if (x.getAttribute('data-k') === k) { x.setAttribute('aria-pressed', x === c ? 'true' : 'false'); } });
      let n = 0;
      cards.forEach((p) => {
        const on = (!state.ramura || p.getAttribute('data-ramura') === state.ramura) && (!state.mat || p.getAttribute('data-mat') === state.mat);
        p.hidden = !on;
        if (on) { n += 1; }
      });
      document.querySelectorAll('.grp').forEach((g) => { g.hidden = !g.querySelector('.proj:not([hidden])'); });
      if (count) { count.textContent = (state.ramura || state.mat) ? n + (n === 1 ? ' proiect afișat' : ' proiecte afișate') : ''; }
    }));
  });
})();
