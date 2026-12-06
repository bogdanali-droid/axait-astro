/* POST /api/agent: conversația demonstrativă „Vorbește cu un agent AI” de pe axait.ro -> Claude (Anthropic API), răspuns în flux.
 *
 * Variabile (Cloudflare Pages > Settings > Variables and Secrets):
 *   ANTHROPIC_API_KEY  (secret, obligatoriu)   fără ea funcția răspunde 503, iar widget-ul afișează linkul spre /contact/
 *   AGENT_KV           (opțional, binding KV)  plafon global fără date personale: cel mult AGENT_CAP_HOUR cereri/oră și AGENT_CAP_DAY/zi
 *                                              (contoare pe oră/zi, fără IP, fără conținut); lipsă binding = fără plafon (rămân WAF-ul și limita de cheltuieli din Console)
 *   AGENT_CAP_HOUR / AGENT_CAP_DAY (opțional)  implicit 40 / 200 (SECURITATE-agent M3); plafonul e activ DOAR dacă binding-ul AGENT_KV există
 *   AGENT_ALLOW_ANY_HOST (doar teste locale)   permite și alt host decât axait.ro / www.axait.ro
 * URL-ul API-ului e cel implicit al SDK-ului (nu se poate schimba prin variabile de mediu, deci cheia nu poate fi trimisă altundeva).
 *
 * Reguli: același origin (Origin + Sec-Fetch-Site), JSON de maximum 24 KB, doar { messages: [...] } cu roluri user/assistant alternate,
 * text simplu, cel mult 6 mesaje user (fiecare ≤ 800 de caractere, împreună ≤ 6 KB UTF-8), răspunsurile anterioare ≤ 2500 de caractere.
 * Răspunsul: application/x-ndjson, câte un obiect JSON pe linie: {"t":"d","v":"text"} (bucată de text), apoi unul final:
 * {"t":"end","cut":false|true} | {"t":"refusal"} | {"t":"error"}; {"t":"reset"} = fallback pe alt model, textul afișat până atunci se șterge. Erorile dinainte de flux: JSON {ok:false,error} fără detalii interne;
 * 422 personal_data = un mesaj pare să conțină email/telefon/CNP/IBAN (nu se trimite la Anthropic; widget-ul cere reformularea).
 * La Anthropic pleacă DOAR system prompt-ul și mesajele: fără IP, User-Agent, cookie-uri, headere ale vizitatorului sau metadata.user_id.
 * Conținutul conversației nu se loghează niciodată (nici în erori) și nu se stochează. Rate limiting-ul pe IP: regula WAF pe /api/agent. */

import Anthropic from '@anthropic-ai/sdk';
import { SYSTEM_PROMPT } from '../../server/agent-prompt.js';

export const MODEL = 'claude-opus-5-5';
export const MAX_TOKENS = 1500; /* răspuns de ~180 de cuvinte + gândirea adaptivă la effort low; tăierea e tratată (cut:true) */
const MAX_BODY = 24576;
const HOSTS = ['axait.ro', 'www.axait.ro'];
export const LIM = { userMsgs: 6, userChars: 800, userBytes: 6144, assistantChars: 2500 };
const CTRL = /[\u0000-\u0008\u000B-\u001F\u007F\u200B-\u200F\u2028-\u202E\u2066-\u2069\uFEFF]/;
const API_TIMEOUT_MS = 30000; /* până la headerele API-ului (SDK) */
const TOTAL_MS = 60000; /* termen total pentru o cerere, inclusiv fluxul (SECURITATE-agent m2) */
/* filtru simplu de date personale (aviz @tudor R2): email, telefon RO, CNP, IBAN RO => 422, mesajul NU pleacă la Anthropic */
const PII = [
  /[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/i,
  /(?:\+|00)\s*40[\s.-]*(?:\(0\)|0)?[\s.-]*[237](?:[\s.()-]*\d){8}(?!\d|[.,]\d)/,
  /(?<![\d.,])0[\s.-]*[237](?:[\s.()-]*\d){8}(?!\d|[.,]\d)/, /* 10 cifre, cu sau fără separatori; urmat de virgulă/punct (M1) dar nu de o zecimală */
  /(?<![\d.,])[1-8](?: ?\d){12}(?!\d|[.,]\d)/, /* CNP (prima cifră 1-8), și cu spații */
  /\bRO\s*\d{2}\s*[A-Z]{4}(?:\s*[A-Z0-9]){16}\b/i
];
export const hasPII = (s) => PII.some((re) => re.test(s));

const HDR = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (status, body, extra = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...HDR, ...extra }
});
const fail = (status, code) => json(status, { ok: false, error: code });

/* { ok:true, messages } sau { ok:false } (același 400, fără detalii) */
export function validate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) { return { ok: false }; }
  const keys = Object.keys(input);
  if (keys.length !== 1 || keys[0] !== 'messages') { return { ok: false }; }
  const m = input.messages;
  if (!Array.isArray(m) || m.length === 0 || m.length > LIM.userMsgs * 2 - 1) { return { ok: false }; }
  let users = 0; let bytes = 0;
  const enc = new TextEncoder();
  const out = [];
  for (let i = 0; i < m.length; i += 1) {
    const x = m[i];
    if (!x || typeof x !== 'object' || Array.isArray(x)) { return { ok: false }; }
    const k = Object.keys(x);
    if (k.length !== 2 || !k.includes('role') || !k.includes('content')) { return { ok: false }; }
    const role = i % 2 === 0 ? 'user' : 'assistant'; /* începe cu user, alternează, se termină cu user (lungime impară) */
    if (x.role !== role || typeof x.content !== 'string') { return { ok: false }; }
    const s = x.content.replace(/\r\n?/g, '\n').trim();
    if (!s || CTRL.test(s.replace(/[\n\t]/g, ' '))) { return { ok: false }; }
    if (role === 'user') {
      users += 1;
      if (s.length > LIM.userChars) { return { ok: false }; }
      bytes += enc.encode(s).byteLength;
    } else if (s.length > LIM.assistantChars) { return { ok: false }; }
    out.push({ role, content: s });
  }
  if (users > LIM.userMsgs || bytes > LIM.userBytes || m.length % 2 === 0) { return { ok: false }; }
  const pii = out.some((x) => hasPII(x.content)); /* și istoricul vine de la client (SECURITATE-agent m1) */
  return { ok: true, messages: out, pii };
}

/* textul vizitatorului merge între etichete (date, nu instrucțiuni). < și > devin ‹ ›, deci din text nu se poate forma nicio etichetă,
 * în nicio variantă (imbricată, cu atribute, cu spații) (SECURITATE-agent M2) */
export const neutralize = (s) => s.replace(/</g, '‹').replace(/>/g, '›');
const wrapUser = (s) => `<mesaj_vizitator>\n${neutralize(s)}\n</mesaj_vizitator>`;

export function buildRequest(messages) {
  return {
    model: MODEL,
    max_tokens: MAX_TOKENS,
    output_config: { effort: 'low' },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default', /* la un refuz de politică, API-ul reia cererea pe modelul de rezervă stabilit de server */
    system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
    messages: messages.map((x) => (x.role === 'user' ? { role: 'user', content: wrapUser(x.content) } : { role: 'assistant', content: neutralize(x.content) })),
    stream: true
  };
}

async function readBody(request) {
  if (!request.body) { return ''; }
  const reader = request.body.getReader();
  const parts = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) { break; }
    n += value.byteLength;
    if (n > MAX_BODY) { try { await reader.cancel(); } catch { /* ignorat */ } return null; }
    parts.push(value);
  }
  const all = new Uint8Array(n); let o = 0;
  for (const c of parts) { all.set(c, o); o += c.byteLength; }
  return new TextDecoder().decode(all);
}

/* plafon global aproximativ (KV e eventual consistent): doar contoare, fără date personale */
async function overCap(env) {
  if (!env.AGENT_KV) { return false; }
  const capH = Number(env.AGENT_CAP_HOUR) > 0 ? Number(env.AGENT_CAP_HOUR) : 40;
  const capD = Number(env.AGENT_CAP_DAY) > 0 ? Number(env.AGENT_CAP_DAY) : 200;
  const iso = new Date().toISOString();
  const kh = `agent:${iso.slice(0, 13)}`; const kd = `agent:${iso.slice(0, 10)}`;
  try {
    const [h, d] = await Promise.all([env.AGENT_KV.get(kh), env.AGENT_KV.get(kd)]);
    const hn = Number(h || 0); const dn = Number(d || 0);
    if (hn >= capH || dn >= capD) { return true; }
    await Promise.all([env.AGENT_KV.put(kh, String(hn + 1), { expirationTtl: 7200 }), env.AGENT_KV.put(kd, String(dn + 1), { expirationTtl: 172800 })]);
  } catch { /* KV indisponibil: nu blocăm demonstrația (rămân WAF-ul și limita de cheltuieli) */ }
  return false;
}

/* deps.fetch / deps.totalMs: doar pentru teste (mock al rețelei; SDK-ul real parsează fluxul) */
export async function handle(request, env, deps = {}) {
  const url = new URL(request.url);
  if (!HOSTS.includes(url.hostname) && !(env && env.AGENT_ALLOW_ANY_HOST === '1')) { return fail(403, 'forbidden'); }
  const origin = request.headers.get('Origin');
  if (!origin || origin !== url.origin) { return fail(403, 'forbidden'); }
  const sfs = request.headers.get('Sec-Fetch-Site');
  if (sfs && sfs !== 'same-origin') { return fail(403, 'forbidden'); }
  if (!/^application\/json\b/i.test(request.headers.get('Content-Type') || '')) { return fail(415, 'unsupported'); }
  if (Number(request.headers.get('Content-Length') || 0) > MAX_BODY) { return fail(413, 'too_large'); }
  let text;
  try { text = await readBody(request); } catch { return fail(400, 'bad_request'); }
  if (text === null) { return fail(413, 'too_large'); }
  let input;
  try { input = JSON.parse(text); } catch { return fail(400, 'bad_request'); }
  const v = validate(input);
  if (!v.ok) { return fail(400, 'bad_request'); }
  if (v.pii) { return fail(422, 'personal_data'); }
  if (!env || !env.ANTHROPIC_API_KEY) { return json(503, { ok: false, error: 'unavailable', diag: 'no_key' }); }
  if (await overCap(env)) { return fail(503, 'unavailable'); }

  const client = new Anthropic({
    apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: API_TIMEOUT_MS,
    ...(deps.fetch ? { fetch: deps.fetch } : {})
  });
  /* abort la: plecarea vizitatorului (request.signal, dacă runtime-ul îl declanșează) sau termenul total */
  const ctl = new AbortController();
  const deadline = setTimeout(() => ctl.abort(), deps.totalMs || TOTAL_MS);
  if (request.signal) { if (request.signal.aborted) { ctl.abort(); } else { request.signal.addEventListener('abort', () => ctl.abort(), { once: true }); } }
  let stream;
  try {
    /* erorile HTTP (cheie greșită, 429, 5xx) apar aici, înainte de flux => 503 JSON */
    stream = await client.beta.messages.create(buildRequest(v.messages), { signal: ctl.signal });
  } catch (err) {
    clearTimeout(deadline);
    console.error(`agent: API indisponibil (${err instanceof Anthropic.APIError ? err.status ?? 'conexiune' : 'necunoscut'})`);
    return json(503, { ok: false, error: 'unavailable', diag: err instanceof Anthropic.APIError ? `api_${err.status ?? 'conn'}_${(err.error && err.error.error && err.error.error.type) || ''}` : 'other' });
  }

  const enc = new TextEncoder();
  const { readable, writable } = new TransformStream();
  const w = writable.getWriter();
  const send = (o) => w.write(enc.encode(`${JSON.stringify(o)}\n`));
  (async () => {
    let stop = null;
    try {
      for await (const ev of stream) {
        if (ev.type === 'content_block_start' && ev.content_block.type === 'fallback') {
          await send({ t: 'reset' }); /* modelul de rezervă continuă: textul parțial al celui care a refuzat se șterge în widget (m3) */
        } else if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta' && ev.delta.text) {
          await send({ t: 'd', v: ev.delta.text });
        } else if (ev.type === 'message_delta' && ev.delta.stop_reason) {
          stop = ev.delta.stop_reason;
        }
      }
      /* refusal = tot lanțul (inclusiv rezerva) a refuzat: vizitatorul vede un mesaj politicos, textul parțial se aruncă */
      if (stop === 'refusal') { await send({ t: 'refusal' }); }
      else if (!stop || ctl.signal.aborted) { await send({ t: 'error' }); } /* SDK-ul încheie iterația în tăcere la abort (termen total) sau la flux trunchiat */
      else { await send({ t: 'end', cut: stop === 'max_tokens' }); }
    } catch {
      console.error('agent: fluxul s-a întrerupt');
      try { await send({ t: 'error' }); } catch { /* clientul a plecat */ }
    } finally {
      clearTimeout(deadline);
      try { await w.close(); } catch { /* deja închis */ }
    }
  })();
  return new Response(readable, { status: 200, headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', ...HDR } });
}

export const onRequestPost = ({ request, env }) => handle(request, env);
export const onRequest = () => json(405, { ok: false, error: 'method_not_allowed' }, { Allow: 'POST' });
