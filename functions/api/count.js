// Anonymous daily totals for Nuvia.
// The page sends names like "tool:cgf" or "dl:rtb1". Each one adds 1 to that day's total.
// Only (day, name, number) is stored: no IP address, cookie, identifier, time of day or answer.
// Needs a D1 database bound to the Pages project as STATS. Without it, requests are accepted and ignored.

const OK = /^(visit|lang:ga|rtc:estimate|results:[a-z]{2,15}|county:[a-z0-9-]{2,30}|tool:[a-z0-9]{2,8}|dl:[a-z0-9-]{2,24}|rep:[a-z-]{2,14})$/;
const HOSTS = /(^|\.)nuvia\.ie$|(^|\.)nuvia-site\.pages\.dev$|^localhost$|^127\.0\.0\.1$/;
const TABLE = 'CREATE TABLE IF NOT EXISTS counts (day TEXT NOT NULL, k TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, k))';
let ready = false;

export async function onRequestPost({ request, env }) {
  const done = new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  try {
    const origin = request.headers.get('origin');
    if (origin && !HOSTS.test(new URL(origin).hostname)) return done;
    if (!env.STATS) return done;
    const text = await request.text();
    if (text.length > 1500) return done;
    const body = JSON.parse(text);
    const keys = Array.isArray(body.k) ? [...new Set(body.k)].filter(k => typeof k === 'string' && OK.test(k)).slice(0, 8) : [];
    if (!keys.length) return done;
    const db = env.STATS;
    if (!ready) { await db.prepare(TABLE).run(); ready = true; }
    const day = new Date().toISOString().slice(0, 10);
    await db.batch(keys.map(k => db.prepare('INSERT INTO counts (day, k, n) VALUES (?1, ?2, 1) ON CONFLICT (day, k) DO UPDATE SET n = n + 1').bind(day, k)));
  } catch (e) { /* counting must never break the site */ }
  return done;
}

export async function onRequest() {
  return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
}
