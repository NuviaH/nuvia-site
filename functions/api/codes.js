// Nuvia codes for the full move-in and move-out report, sold in person (for example at a market stall).
// Private: needs the same STATS_KEY as the stats page, sent as "Authorization: Bearer <key>".
// GET  /api/codes            -> the codes made so far, with whether each has been used
// POST /api/codes {n, batch} -> makes n new codes (1 to 200) under a batch name, e.g. "market-dec-2026"
// Codes are 12 characters from 0-9 and A-Z without I, L, O and U, so they're hard to misread.

const TABLE = 'CREATE TABLE IF NOT EXISTS unlocks (proof TEXT PRIMARY KEY, kind TEXT NOT NULL, batch TEXT, rid TEXT, made TEXT NOT NULL, used TEXT)';
const ABC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' };
const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: HEADERS });

function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
async function allowed(request, env) {
  const given = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (same(given, env.STATS_KEY)) return true;
  await new Promise(r => setTimeout(r, 400));
  return false;
}
function makeCode() {
  const b = crypto.getRandomValues(new Uint8Array(12)); // 256 is a multiple of 32, so b & 31 is even
  let s = ''; for (const x of b) s += ABC[x & 31]; return s;
}

export async function onRequestGet({ request, env }) {
  if (!env.STATS || !env.STATS_KEY) return reply({ error: 'setup' }, 503);
  if (!(await allowed(request, env))) return reply({ error: 'key' }, 401);
  try {
    await env.STATS.prepare(TABLE).run();
    const { results } = await env.STATS.prepare("SELECT proof AS code, batch, made, used FROM unlocks WHERE kind = 'code' ORDER BY made DESC, proof LIMIT 2000").all();
    const paid = await env.STATS.prepare("SELECT COUNT(*) AS n FROM unlocks WHERE kind = 'stripe'").first();
    return reply({ codes: results || [], online: paid ? paid.n : 0 });
  } catch (e) { return reply({ error: 'db' }, 500); }
}

export async function onRequestPost({ request, env }) {
  if (!env.STATS || !env.STATS_KEY) return reply({ error: 'setup' }, 503);
  if (!(await allowed(request, env))) return reply({ error: 'key' }, 401);
  let body = {}; try { body = JSON.parse((await request.text()).slice(0, 500)); } catch (e) {}
  const n = Math.min(200, Math.max(1, parseInt(body.n, 10) || 0));
  const batch = String(body.batch || '').replace(/[^\w .-]/g, '').slice(0, 40) || 'batch';
  try {
    await env.STATS.prepare(TABLE).run();
    const made = new Date().toISOString(), codes = [];
    while (codes.length < n) {
      const want = Array.from({ length: n - codes.length }, makeCode);
      const res = await env.STATS.batch(want.map(c => env.STATS.prepare('INSERT INTO unlocks (proof, kind, batch, made) VALUES (?1, \'code\', ?2, ?3) ON CONFLICT (proof) DO NOTHING').bind(c, batch, made)));
      res.forEach((r, i) => { if (r.meta && r.meta.changes === 1) codes.push(want[i]); });
    }
    return reply({ codes, batch, made });
  } catch (e) { return reply({ error: 'db' }, 500); }
}

export async function onRequest() {
  return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, POST' } });
}
