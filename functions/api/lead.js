/* POST /api/lead: cererea din formularul de contact (axait.ro) -> email prin Resend.
 *
 * Variabile (Cloudflare Pages > Settings > Variables and Secrets):
 *   RESEND_API_KEY  (secret, obligatoriu)  cheia Resend; fără ea funcția răspunde 503 și site-ul cade pe mailto
 *   LEAD_TO         (opțional)             destinatar, implicit office@axa-it.ro
 *   LEAD_FROM       (opțional)             expeditor, implicit "Site axait.ro <site@axait.ro>" (domeniul axait.ro e verificat în Resend)
 *   LEAD_KV         (opțional, binding KV)  plafon global fără date personale: cel mult 30 cereri/oră și 150/zi (contor pe oră/zi, fără IP, fără conținut); lipsă binding = fără plafon
 *   LEAD_ALLOW_ANY_HOST (doar teste locale) permite și alt host decât axait.ro / www.axait.ro (altfel *.pages.dev și previzualizările dau 403)
 * URL-ul Resend e hardcodat (cheia nu poate fi trimisă altundeva prin variabile de mediu).
 *
 * Reguli: același origin (Origin + Sec-Fetch-Site), JSON de maximum 8 KB, câmpurile formularului și nimic altceva, validare strictă,
 * honeypot (hp_x7) și timp minim de completare (elapsed_ms) => 200 fără livrare, răspunsuri JSON fără detalii interne,
 * conținutul cererii nu se loghează niciodată (nici în erori), fără scripturi sau resurse terțe în pagină.
 * Fără stocare a cererii sau a IP-ului. Limitarea pe IP o face regula Cloudflare Rate Limiting de pe zonă (pe *.pages.dev nu se aplică, de aceea allowlist-ul de host).
 * Risc acceptat (L4): dacă Resend acceptă mesajul după abort-ul de 8 s, vizitatorul vede 503, trece pe mailto și poate apărea un lead dublu. */

const DEFAULT_TO = 'office@axa-it.ro';
const DEFAULT_FROM = 'Site axait.ro <site@axait.ro>';
const RESEND_URL = 'https://api.resend.com/emails';
const MAX_BODY = 8192;
const HOSTS = ['axait.ro', 'www.axait.ro'];
const CAP_HOUR = 30;
const CAP_DAY = 150;
const MIN_ELAPSED_MS = 2500;
const SEND_TIMEOUT_MS = 8000;

const LIMITS = { nume: 100, telefon: 40, email: 254, firma: 150, proces: 1500, website: 300, pagina: 120 };
const FIELDS = new Set([...Object.keys(LIMITS), 'hp_x7', 'elapsed_ms']);
const EMAIL_RE = /^[^\s@<>"',;:()[\]\\]+@[^\s@<>"',;:()[\]\\]+\.[^\s@<>"',;:()[\]\\]+$/;
const PHONE_RE = /^[0-9+().\s-]{5,40}$/;
/* caractere de control (în afară de \n și \t la „proces”) și separatori Unicode de linie */
const CTRL = /[\u0000-\u0008\u000B-\u001F\u007F\u200B-\u200F\u2028-\u202E\u2066-\u2069\uFEFF]/;

const json = (status, body, extra = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra }
});
const fail = (status, code) => json(status, { ok: false, error: code });

/* returnează { ok:true, data } sau { ok:false } (fără detalii despre câmpul greșit: răspunsul e același 400) */
export function validate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) { return { ok: false }; }
  for (const k of Object.keys(input)) { if (!FIELDS.has(k)) { return { ok: false }; } }
  const d = {};
  for (const k of Object.keys(LIMITS)) {
    const v = input[k];
    if (v === undefined || v === null || v === '') { d[k] = ''; continue; }
    if (typeof v !== 'string') { return { ok: false }; }
    const s = v.trim();
    if (s.length > LIMITS[k]) { return { ok: false }; }
    if (CTRL.test(k === 'proces' ? s.replace(/[\n\r\t]/g, ' ') : s) || (k !== 'proces' && /[\n\r\t]/.test(s))) { return { ok: false }; }
    d[k] = s;
  }
  if (!d.nume) { return { ok: false }; }
  if (!d.telefon && !d.email) { return { ok: false }; }
  if (d.email && !EMAIL_RE.test(d.email)) { return { ok: false }; }
  if (d.telefon && !PHONE_RE.test(d.telefon)) { return { ok: false }; }
  if (d.website) {
    let u;
    try { u = new URL(d.website); } catch { return { ok: false }; }
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) { return { ok: false }; }
  }
  if (d.pagina && !/^\/[A-Za-z0-9/_.-]*$/.test(d.pagina)) { return { ok: false }; }
  const hp = input.hp_x7;
  const el = input.elapsed_ms;
  if (hp !== undefined && typeof hp !== 'string') { return { ok: false }; }
  if (el !== undefined && (typeof el !== 'number' || !Number.isFinite(el))) { return { ok: false }; }
  return { ok: true, data: d, honeypot: Boolean(hp && hp.trim()), elapsed: el };
}

export function buildEmail(d, env) {
  const lines = [
    'Cerere nouă de pe axait.ro (formular de contact)',
    '',
    `Nume: ${d.nume}`,
    `Telefon: ${d.telefon || '-'}`,
    `Email: ${d.email || '-'}`,
    `Firma: ${d.firma || '-'}`,
    `Website: ${d.website || '-'}`,
    `Pagina: ${d.pagina || '-'}`,
    '',
    'Ce îl încurcă:',
    d.proces || '-'
  ];
  const msg = {
    from: env.LEAD_FROM || DEFAULT_FROM,
    to: [env.LEAD_TO || DEFAULT_TO],
    subject: 'Cerere de pe site: discuție de 20 de minute',
    text: lines.join('\n')
  };
  if (d.email) { msg.reply_to = d.email; }
  return msg;
}

/* citește corpul cu plafon: și fără Content-Length (chunked) se oprește la MAX_BODY (L1) */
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

/* plafon global aproximativ (KV e eventual consistent), fără date personale: doar contoare pe oră și pe zi */
async function overCap(env) {
  if (!env.LEAD_KV) { return false; }
  const iso = new Date().toISOString();
  const kh = `lead:${iso.slice(0, 13)}`; const kd = `lead:${iso.slice(0, 10)}`;
  try {
    const [h, d] = await Promise.all([env.LEAD_KV.get(kh), env.LEAD_KV.get(kd)]);
    const hn = Number(h || 0); const dn = Number(d || 0);
    if (hn >= CAP_HOUR || dn >= CAP_DAY) { return true; }
    await Promise.all([env.LEAD_KV.put(kh, String(hn + 1), { expirationTtl: 7200 }), env.LEAD_KV.put(kd, String(dn + 1), { expirationTtl: 172800 })]);
  } catch { /* KV indisponibil: nu blocăm formularul */ }
  return false;
}

export async function handle(request, env, fetchFn = fetch, opts = {}) {
  const url = new URL(request.url);
  /* doar domeniul site-ului: *.pages.dev și previzualizările nu trimit emailuri (acolo regulile WAF ale zonei nu se aplică) */
  if (!HOSTS.includes(url.hostname) && !(env && env.LEAD_ALLOW_ANY_HOST === '1')) { return fail(403, 'forbidden'); }
  /* același origin: Origin trebuie să existe și să fie al site-ului; Sec-Fetch-Site (dacă îl trimite browserul) nu poate fi cross-site */
  const origin = request.headers.get('Origin');
  if (!origin || origin !== url.origin) { return fail(403, 'forbidden'); }
  const sfs = request.headers.get('Sec-Fetch-Site');
  if (sfs && sfs !== 'same-origin') { return fail(403, 'forbidden'); }
  if (!/^application\/json\b/i.test(request.headers.get('Content-Type') || '')) { return fail(415, 'unsupported'); }
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > MAX_BODY) { return fail(413, 'too_large'); }
  let text;
  try { text = await readBody(request); } catch { return fail(400, 'bad_request'); }
  if (text === null) { return fail(413, 'too_large'); }
  let input;
  try { input = JSON.parse(text); } catch { return fail(400, 'bad_request'); }
  const v = validate(input);
  if (!v.ok) { return fail(400, 'bad_request'); }
  /* boții: câmpul-capcană completat sau formular trimis prea repede => 200 fără livrare (nu aflăm ce a declanșat) */
  if (v.honeypot || v.elapsed === undefined || v.elapsed < MIN_ELAPSED_MS) { return json(200, { ok: true }); }
  if (!env || !env.RESEND_API_KEY) { return fail(503, 'unavailable'); }
  if (await overCap(env)) { return fail(503, 'unavailable'); }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs || SEND_TIMEOUT_MS);
  try {
    const res = await fetchFn(RESEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(buildEmail(v.data, env)),
      signal: ctl.signal
    });
    if (!res.ok) { console.error(`lead: Resend a răspuns ${res.status}`); return fail(503, 'unavailable'); }
    return json(200, { ok: true });
  } catch {
    console.error('lead: trimiterea către Resend a eșuat');
    return fail(503, 'unavailable');
  } finally { clearTimeout(timer); }
}

export const onRequestPost = ({ request, env }) => handle(request, env);
export const onRequest = () => json(405, { ok: false, error: 'method_not_allowed' }, { Allow: 'POST' });
