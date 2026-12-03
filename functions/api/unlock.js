// Unlocks the full version of the move-in and move-out report for one tenancy.
// The page sends a random tenancy ID ("rid") and either:
//   - a Nuvia code sold in person (made on the private stats page), or
//   - a Stripe Checkout session ID, after paying online with the Stripe payment link.
// Only these are stored: the code or session ID, the tenancy ID and the date. Nothing from the report itself.
// Needs the D1 database bound as STATS (the same one the counter uses).
// Online payment also needs the secret STRIPE_KEY (a restricted key that can read Checkout Sessions)
// and, ideally, STRIPE_LINK (the plink_... ID of the payment link), so only that link's payments count.

const HOSTS = /(^|\.)nuvia\.ie$|(^|\.)nuvia-site\.pages\.dev$|^localhost$|^127\.0\.0\.1$/;
const RID = /^r[a-z0-9]{16}$/;
const CODE = /^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{12}$/;
const SESSION = /^cs_(test|live)_[A-Za-z0-9]{10,240}$/;
const TABLE = 'CREATE TABLE IF NOT EXISTS unlocks (proof TEXT PRIMARY KEY, kind TEXT NOT NULL, batch TEXT, rid TEXT, made TEXT NOT NULL, used TEXT)';
let ready = false;

const json = (obj, status) => new Response(JSON.stringify(obj), { status: status || 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const wait = ms => new Promise(r => setTimeout(r, ms));
const norm = c => String(c || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0').replace(/U/g, 'V');

export async function onRequestPost({ request, env }) {
  try {
    const origin = request.headers.get('origin');
    if (origin && !HOSTS.test(new URL(origin).hostname)) return json({ error: 'origin' }, 403);
    const text = await request.text();
    if (text.length > 1000) return json({ error: 'bad' }, 400);
    let body; try { body = JSON.parse(text); } catch (e) { return json({ error: 'bad' }, 400); }
    // Demo code TEST-TEST-TEST: only on the test site (grants branch) and on a computer running it locally.
    // It never works on nuvia.ie or nuvia-site.pages.dev, and nothing is stored for it.
    const host = new URL(request.url).hostname;
    if (body.code != null && norm(body.code) === 'TESTTESTTEST' && RID.test(String(body.rid || '')) && (host === 'grants.nuvia-site.pages.dev' || host === 'localhost' || host === '127.0.0.1')) {
      return json({ ok: true, rid: String(body.rid), kind: 'code', at: new Date().toISOString(), demo: true });
    }
    if (!env.STATS) return json({ error: 'setup' }, 503);
    const db = env.STATS;
    if (!ready) { await db.prepare(TABLE).run(); ready = true; }
    const now = new Date().toISOString();

    if (body.code != null) {
      const rid = String(body.rid || ''), code = norm(body.code);
      if (!RID.test(rid) || !CODE.test(code)) return json({ error: 'invalid' }, 400);
      let row = await db.prepare("SELECT rid, used FROM unlocks WHERE proof = ?1 AND kind = 'code'").bind(code).first();
      if (!row) { await wait(400); return json({ error: 'invalid' }, 404); }
      if (row.rid === null) {
        await db.prepare('UPDATE unlocks SET rid = ?1, used = ?2 WHERE proof = ?3 AND rid IS NULL').bind(rid, now, code).run();
        row = await db.prepare('SELECT rid, used FROM unlocks WHERE proof = ?1').bind(code).first();
      }
      if (row.rid === rid) return json({ ok: true, rid, kind: 'code', at: row.used });
      return json({ error: 'used' }, 409);
    }

    if (body.session != null) {
      const sid = String(body.session || '');
      if (!SESSION.test(sid)) return json({ error: 'invalid' }, 400);
      if (!env.STRIPE_KEY) return json({ error: 'setup' }, 503);
      const api = env.STRIPE_API || 'https://api.stripe.com';
      const r = await fetch(api + '/v1/checkout/sessions/' + encodeURIComponent(sid), { headers: { authorization: 'Bearer ' + env.STRIPE_KEY } });
      if (r.status === 404) return json({ error: 'invalid' }, 404);
      if (!r.ok) return json({ error: 'stripe' }, 502);
      const s = await r.json();
      const rid = String(s.client_reference_id || '');
      if (s.payment_status !== 'paid' || s.status !== 'complete') return json({ error: 'unpaid' }, 402);
      if (env.STRIPE_LINK && s.payment_link !== env.STRIPE_LINK) return json({ error: 'invalid' }, 400);
      if (!RID.test(rid)) return json({ error: 'invalid' }, 400);
      await db.prepare("INSERT INTO unlocks (proof, kind, rid, made, used) VALUES (?1, 'stripe', ?2, ?3, ?3) ON CONFLICT (proof) DO NOTHING").bind(sid, rid, now).run();
      const row = await db.prepare('SELECT rid, used FROM unlocks WHERE proof = ?1').bind(sid).first();
      if (row && row.rid === rid) return json({ ok: true, rid, kind: 'stripe', at: row.used });
      return json({ error: 'used' }, 409);
    }
    return json({ error: 'bad' }, 400);
  } catch (e) {
    return json({ error: 'server' }, 500);
  }
}

export async function onRequest() {
  return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
}
