// Private totals for the Nuvia stats page. Needs the STATS database and a secret STATS_KEY,
// both set in the Cloudflare Pages project settings. The key is sent as "Authorization: Bearer <key>".

const TABLE = 'CREATE TABLE IF NOT EXISTS counts (day TEXT NOT NULL, k TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, k))';
const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' };
const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: HEADERS });

function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export async function onRequestGet({ request, env }) {
  if (!env.STATS || !env.STATS_KEY) return reply({ error: 'setup' }, 503);
  const given = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!same(given, env.STATS_KEY)) {
    await new Promise(r => setTimeout(r, 400));
    return reply({ error: 'key' }, 401);
  }
  const days = Math.min(365, Math.max(1, parseInt(new URL(request.url).searchParams.get('days') || '30', 10) || 30));
  const today = new Date();
  const from = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) - (days - 1) * 86400000).toISOString().slice(0, 10);
  try {
    await env.STATS.prepare(TABLE).run();
    const { results } = await env.STATS.prepare('SELECT day, k, n FROM counts WHERE day >= ?1 ORDER BY day, k').bind(from).all();
    return reply({ from, to: today.toISOString().slice(0, 10), days, rows: results || [] });
  } catch (e) {
    return reply({ error: 'db' }, 500);
  }
}

export async function onRequest() {
  return new Response('Method not allowed', { status: 405, headers: { allow: 'GET' } });
}
