/* POST /api/lead: cererea din formularul de contact (axait.ro) -> email prin Resend.
 *
 * Variabile (Cloudflare Pages > Settings > Variables and Secrets):
 *   RESEND_API_KEY  (secret, obligatoriu)  cheia Resend; fără ea funcția răspunde 503 și site-ul cade pe mailto
 *   LEAD_TO         (opțional)             destinatar, implicit office@axa-it.ro
 *   LEAD_FROM       (opțional)             expeditor, implicit "Site axait.ro <site@axait.ro>" (domeniul axait.ro e verificat în Resend)
 *   RESEND_API_URL  (doar teste)           înlocuiește https://api.resend.com/emails; nu se setează în producție
 *
 * Reguli: același origin (Origin + Sec-Fetch-Site), JSON de maximum 8 KB, câmpurile formularului și nimic altceva, validare strictă,
 * honeypot (hp_x7) și timp minim de completare (elapsed_ms) => 200 fără livrare, răspunsuri JSON fără detalii interne,
 * conținutul cererii nu se loghează niciodată (nici în erori), fără scripturi sau resurse terțe în pagină.
 * Fără stocare: nu salvăm cererea, nici IP-ul. Fără limitare pe IP aici (nu există stocare); se poate adăuga regulă Cloudflare Rate Limiting pe /api/lead. */

const DEFAULT_TO = 'office@axa-it.ro';
const DEFAULT_FROM = 'Site axait.ro <site@axait.ro>';
const RESEND_URL = 'https://api.resend.com/emails';
const MAX_BODY = 8192;
const MIN_ELAPSED_MS = 2500;
const SEND_TIMEOUT_MS = 8000;

const LIMITS = { nume: 100, telefon: 40, email: 254, firma: 150, proces: 1500, website: 300, pagina: 120 };
const FIELDS = new Set([...Object.keys(LIMITS), 'hp_x7', 'elapsed_ms']);
const EMAIL_RE = /^[^\s@<>"',;:()[\]\\]+@[^\s@<>"',;:()[\]\\]+\.[^\s@<>"',;:()[\]\\]+$/;
const PHONE_RE = /^[0-9+().\s-]{5,40}$/;
/* caractere de control (în afară de \n și \t la „proces”) și separatori Unicode de linie */
const CTRL = /[\u0000-\u0008\u000B-\u001F\u007F\u2028\u2029]/;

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
    if (u.protocol !== 'https:' && u.protocol !== 'http:') { return { ok: false }; }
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

export async function handle(request, env, fetchFn = fetch) {
  const url = new URL(request.url);
  /* același origin: Origin trebuie să existe și să fie al site-ului; Sec-Fetch-Site (dacă îl trimite browserul) nu poate fi cross-site */
  const origin = request.headers.get('Origin');
  if (!origin || origin !== url.origin) { return fail(403, 'forbidden'); }
  const sfs = request.headers.get('Sec-Fetch-Site');
  if (sfs && sfs !== 'same-origin') { return fail(403, 'forbidden'); }
  if (!/^application\/json\b/i.test(request.headers.get('Content-Type') || '')) { return fail(415, 'unsupported'); }
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > MAX_BODY) { return fail(413, 'too_large'); }
  let text;
  try { text = await request.text(); } catch { return fail(400, 'bad_request'); }
  if (text.length > MAX_BODY) { return fail(413, 'too_large'); }
  let input;
  try { input = JSON.parse(text); } catch { return fail(400, 'bad_request'); }
  const v = validate(input);
  if (!v.ok) { return fail(400, 'bad_request'); }
  /* boții: câmpul-capcană completat sau formular trimis prea repede => 200 fără livrare (nu aflăm ce a declanșat) */
  if (v.honeypot || v.elapsed === undefined || v.elapsed < MIN_ELAPSED_MS) { return json(200, { ok: true }); }
  if (!env || !env.RESEND_API_KEY) { return fail(503, 'unavailable'); }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), SEND_TIMEOUT_MS);
  try {
    const res = await fetchFn(env.RESEND_API_URL || RESEND_URL, {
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
