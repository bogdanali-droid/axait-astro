/* Teste pentru functions/api/lead.js (fără rețea: Resend e înlocuit cu un mock). Rulare: node --test 'tests/lead/*.test.mjs' (sau npm run test:lead) */
import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, validate, onRequest } from '../../functions/api/lead.js';

const ORIGIN = 'https://axait.ro';
const good = { nume: 'Ion Popescu', telefon: '+40 722 000 000', email: 'ion@firma.ro', firma: 'Firma SRL', proces: 'Facturile se copiază de mână.\nA doua linie.', website: 'https://firma.ro', pagina: '/contact/', hp_x7: '', elapsed_ms: 15000 };
const req = (body, { origin = ORIGIN, sfs = 'same-origin', ct = 'application/json', raw } = {}) => new Request(`${ORIGIN}/api/lead`, { method: 'POST', headers: { ...(origin ? { Origin: origin } : {}), ...(sfs ? { 'Sec-Fetch-Site': sfs } : {}), 'Content-Type': ct }, body: raw ?? JSON.stringify(body) });
const env = { RESEND_API_KEY: 'cheie-falsa-de-test' };
const mock = (status = 200) => { const calls = []; const f = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return new Response('{}', { status }); }; f.calls = calls; return f; };
const j = async (r) => r.json();

test('succes: 200 {ok:true}, trimis către Resend cu cheie, from/to implicite, reply_to = email vizitator', async () => {
  const f = mock(); const r = await handle(req(good), env, f);
  assert.equal(r.status, 200); assert.deepEqual(await j(r), { ok: true });
  assert.equal(f.calls.length, 1);
  const c = f.calls[0];
  assert.equal(c.url, 'https://api.resend.com/emails');
  assert.equal(c.init.headers.Authorization, 'Bearer cheie-falsa-de-test');
  assert.deepEqual(c.body.to, ['office@axa-it.ro']); assert.equal(c.body.from, 'Site axait.ro <site@axait.ro>');
  assert.equal(c.body.reply_to, 'ion@firma.ro'); assert.match(c.body.text, /Ion Popescu/); assert.match(c.body.text, /Facturile se copiază/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
});
test('LEAD_TO / LEAD_FROM din mediu; fără email valid nu există reply_to (doar telefon)', async () => {
  const f = mock(); await handle(req({ ...good, email: '' }), { ...env, LEAD_TO: 'x@exemplu.ro', LEAD_FROM: 'A <a@axait.ro>' }, f);
  assert.deepEqual(f.calls[0].body.to, ['x@exemplu.ro']); assert.equal(f.calls[0].body.from, 'A <a@axait.ro>'); assert.equal('reply_to' in f.calls[0].body, false);
});
test('503 fără cheie: nu se apelează Resend, răspuns fără detalii interne', async () => {
  const f = mock(); const r = await handle(req(good), {}, f);
  assert.equal(r.status, 503); assert.deepEqual(await j(r), { ok: false, error: 'unavailable' }); assert.equal(f.calls.length, 0);
});
test('503 când Resend răspunde cu eroare (4xx/5xx) sau când rețeaua cade; corpul nu conține mesajul Resend', async () => {
  for (const st of [401, 422, 429, 500]) { const r = await handle(req(good), env, mock(st)); assert.equal(r.status, 503); assert.deepEqual(await j(r), { ok: false, error: 'unavailable' }); }
  const r = await handle(req(good), env, async () => { throw new Error('ECONNRESET secret-intern'); });
  assert.equal(r.status, 503); assert.ok(!JSON.stringify(await j(r)).includes('ECONNRESET'));
});
test('validare: nume lipsă, fără telefon și fără email, email/telefon/website/pagina invalide, câmp necunoscut, tipuri greșite, lungimi', async () => {
  const bad = [
    { ...good, nume: '' }, { ...good, nume: '   ' }, { ...good, telefon: '', email: '' }, { ...good, email: 'nu-e-email' }, { ...good, email: 'a@b.ro\nBcc: x@y.ro' },
    { ...good, telefon: 'abc' }, { ...good, website: 'javascript:alert(1)' }, { ...good, website: 'nu un url' }, { ...good, pagina: 'https://evil' },
    { ...good, extra: 'x' }, { ...good, nume: 5 }, { ...good, proces: ['a'] }, { ...good, nume: 'a'.repeat(101) }, { ...good, proces: 'a'.repeat(1501) }, { ...good, nume: 'Ion\u0000' },
    { ...good, nume: 'Ion\nBcc: x' }, { ...good, elapsed_ms: '15000' }, { ...good, hp_x7: 1 }, [], 'text', null
  ];
  const f = mock();
  for (const b of bad) { const r = await handle(req(b), env, f); assert.equal(r.status, 400, JSON.stringify(b).slice(0, 60)); assert.deepEqual(await j(r), { ok: false, error: 'bad_request' }); }
  assert.equal(f.calls.length, 0);
  assert.equal((await handle(req(null, { raw: '{nu json' }), env, f)).status, 400);
});
test('limitele exacte trec (nume 100, proces 1500, email 254 nu încape în regex dar 254 de caractere e acceptat dacă e valid)', () => {
  assert.equal(validate({ ...good, nume: 'a'.repeat(100), proces: 'a'.repeat(1500) }).ok, true);
});
test('honeypot completat sau timp sub minim sau lipsă: 200 fără livrare', async () => {
  const f = mock();
  for (const b of [{ ...good, hp_x7: 'http://spam' }, { ...good, elapsed_ms: 300 }, (() => { const x = { ...good }; delete x.elapsed_ms; return x; })()]) { const r = await handle(req(b), env, f); assert.equal(r.status, 200); assert.deepEqual(await j(r), { ok: true }); }
  assert.equal(f.calls.length, 0);
});
test('origin: lipsă, străin, subdomeniu, Sec-Fetch-Site cross-site/same-site => 403; same-origin trece; Content-Type greșit 415; prea mare 413', async () => {
  const f = mock();
  for (const o of [{ origin: '' }, { origin: 'https://evil.example' }, { origin: 'https://www.axait.ro' }, { origin: 'http://axait.ro' }, { sfs: 'cross-site' }, { sfs: 'same-site' }]) { const r = await handle(req(good, o), env, f); assert.equal(r.status, 403, JSON.stringify(o)); }
  assert.equal((await handle(req(good, { ct: 'text/plain' }), env, f)).status, 415);
  assert.equal((await handle(req(null, { raw: JSON.stringify({ ...good, proces: 'a'.repeat(9000) }) }), env, f)).status, 413);
  assert.equal(f.calls.length, 0);
  assert.equal((await handle(req(good, { sfs: '' }), env, f)).status, 200); /* clienți fără Sec-Fetch-Site (Origin rămâne obligatoriu) */
});
test('metode: orice altceva decât POST => 405 cu Allow', async () => {
  const r = onRequest(); assert.equal(r.status, 405); assert.equal(r.headers.get('allow'), 'POST');
});
test('nu se loghează conținutul cererii (nici la erori Resend/rețea)', async () => {
  const seen = []; const orig = console.error; console.error = (...a) => seen.push(a.join(' '));
  try { await handle(req(good), env, mock(500)); await handle(req(good), env, async () => { throw new Error('x'); }); } finally { console.error = orig; }
  assert.ok(seen.length >= 2);
  for (const m of seen) { for (const v of ['Ion Popescu', 'ion@firma.ro', '+40 722', 'Facturile', 'cheie-falsa']) { assert.ok(!m.includes(v), m); } }
});
test('textul emailului nu poate injecta antete: câmpurile cu \\n sunt respinse, proces cu \\n rămâne doar în corp', async () => {
  const f = mock(); await handle(req({ ...good, proces: 'a\nSubject: x' }), env, f);
  assert.equal(f.calls[0].body.subject, 'Cerere de pe site: discuție de 20 de minute');
});

/* ---- revizia premium (C1/M1, M3, L1, L3, L9) ---- */
test('host: doar axait.ro și www.axait.ro; *.pages.dev și preview-urile dau 403 fără apel către Resend; LEAD_ALLOW_ANY_HOST doar pentru teste', async () => {
  const f = mock();
  const at = (host, o = {}) => new Request(`https://${host}/api/lead`, { method: 'POST', headers: { Origin: `https://${host}`, 'Content-Type': 'application/json', ...o }, body: JSON.stringify(good) });
  for (const h of ['proiect.pages.dev', 'abc123.proiect.pages.dev', 'evil.example', 'axait.ro.evil.example']) { assert.equal((await handle(at(h), env, f)).status, 403, h); }
  assert.equal(f.calls.length, 0);
  assert.equal((await handle(at('axait.ro'), env, f)).status, 200);
  assert.equal((await handle(at('www.axait.ro'), env, f)).status, 200);
  assert.equal((await handle(at('localhost:8788'.split(':')[0]), { ...env, LEAD_ALLOW_ANY_HOST: '1' }, f)).status, 200);
});
test('M3: RESEND_API_URL din mediu e ignorat: cheia pleacă doar spre api.resend.com', async () => {
  const f = mock(); await handle(req(good), { ...env, RESEND_API_URL: 'https://evil.example/x' }, f);
  assert.equal(f.calls[0].url, 'https://api.resend.com/emails');
});
test('L1: corp chunked (fără Content-Length) peste 8 KB => 413 fără să fie citit tot; sub 8 KB trece', async () => {
  const enc = new TextEncoder(); const big = enc.encode(JSON.stringify({ ...good, proces: 'a'.repeat(1400) }) + ' '.repeat(9000));
  const mk = (bytes) => new Request(`${ORIGIN}/api/lead`, { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, duplex: 'half', body: new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += 1000) { c.enqueue(bytes.slice(i, i + 1000)); } c.close(); } }) });
  assert.equal((await handle(mk(big), env, mock())).status, 413);
  assert.equal((await handle(mk(enc.encode(JSON.stringify(good))), env, mock())).status, 200);
});
test('L3: caractere bidi/zero-width și website cu utilizator/parolă sunt respinse', () => {
  for (const b of [{ ...good, nume: 'Ion‮popescu' }, { ...good, nume: 'Ion​x' }, { ...good, proces: 'text⁦ascuns' }, { ...good, website: 'https://user:parola@firma.ro' }, { ...good, website: 'https://user@firma.ro' }]) { assert.equal(validate(b).ok, false, JSON.stringify(b).slice(0, 50)); }
});
test('email de 254 de caractere valid (local 64 + domenii) trece, 255 nu', () => {
  const mail = (n) => { const dom = `${'d'.repeat(60)}.${'e'.repeat(60)}.${'f'.repeat(60)}.ro`; const local = 'a'.repeat(n - dom.length - 1); return `${local}@${dom}`; };
  assert.equal(mail(254).length, 254);
  assert.equal(validate({ ...good, email: mail(254) }).ok, true);
  assert.equal(validate({ ...good, email: mail(255) }).ok, false);
});
test('timeout: dacă Resend nu răspunde, abort și 503 (timeout injectat, fără așteptare de 8 s)', async () => {
  const hang = (url, init) => new Promise((_, rej) => { init.signal.addEventListener('abort', () => rej(new Error('abort'))); });
  const r = await handle(req(good), env, hang, { timeoutMs: 50 });
  assert.equal(r.status, 503);
});
test('plafon global (KV opțional): peste 30/oră sau 150/zi => 503 fără apel Resend; fără KV nu există plafon; KV căzut nu blochează', async () => {
  const store = new Map(); const kv = { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); } };
  const f = mock(); const e = { ...env, LEAD_KV: kv };
  for (let i = 0; i < 30; i += 1) { assert.equal((await handle(req(good), e, f)).status, 200); }
  assert.equal((await handle(req(good), e, f)).status, 503);
  assert.equal(f.calls.length, 30);
  assert.ok([...store.keys()].every((k) => /^lead:\d{4}-\d{2}-\d{2}(T\d{2})?$/.test(k)), 'chei fără date personale');
  const broken = { get: async () => { throw new Error('kv'); }, put: async () => { throw new Error('kv'); } };
  assert.equal((await handle(req(good), { ...env, LEAD_KV: broken }, mock())).status, 200);
});
