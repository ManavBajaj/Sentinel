// LIVE DATA: asks the server every second for
//   /api/payments        new payments from PayLoop
//   /api/sentinel/state  what Sentinel sees and did (levels, experiment, feed, policy)
//   /api/demo/status     whether the demo attack is running
// and gives every panel one combined `state` object.
const POLL_MS = 1000;
const KEEP_MS = 3 * 60 * 1000;

// Every request gives up after 8 seconds, so a stuck request can never freeze the page.
const get = (path) => fetch(path, { signal: AbortSignal.timeout(8000) }).then((r) => { if (!r.ok) throw new Error(`${path} ${r.status}`); return r.json(); });
const post = (path, body) => fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(30000) })
  .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || `${path} ${r.status}`); return d; });

// Turn a level's rules from Flagsmith into short labels for the dial.
function describeRules(r) {
  const out = [];
  if (r.otp === 'always') out.push('OTP on every payment');
  if (r.otp === 'under_50') out.push('OTP under ₹50');
  if (r.min_amount > 1) out.push(`Min ₹${r.min_amount}`);
  const n = r.max_failed_tries_per_card_per_hour;
  if (n != null) out.push(`Max ${n} failed ${n === 1 ? 'try' : 'tries'} per card / hr`);
  if (r.block_foreign_cards) out.push('Foreign cards blocked');
  if (r.known_customers_only) out.push('Known customers only');
  if (r.hold_payouts) out.push('Payouts held');
  return out.length ? out : ['No extra checks'];
}

export function createLiveSource() {
  const payments = new Map();
  let since = 0;
  let sentinel = null;
  let demo = { attack: { on: false } };
  let connection = { ok: false, error: 'Connecting…' };
  const listeners = new Set();

  function state() {
    const list = [...payments.values()].sort((a, b) => b.at - a.at);
    const s = sentinel || {};
    return {
      now: Date.now(),
      connection,
      attack: demo.attack,
      payments: list,
      sentinel: s.sentinel || { killed: false, lastCheck: Date.now(), detected: false },
      shops: s.shops || [],
      levels: (s.levels || []).map((l) => ({ level: l.level, name: l.name, rules: describeRules(l) })),
      stats: s.stats || { blocked: 0, protected: 0 },
      experiment: s.experiment || null,
      feed: s.feed || [],
      policy: s.policy || { budget: { used: 0, limit: 10 }, actions: [] },
    };
  }
  const emit = () => { const st = state(); listeners.forEach((fn) => fn(st)); };

  // One update at a time: if the last one is still running (slow laptop), skip this round
  // instead of piling up requests until the browser runs out of connections.
  let polling = false;
  async function poll() {
    if (polling) return;
    polling = true;
    try {
      const [pay, sen, dem] = await Promise.all([get(`/api/payments?since=${since}`), get('/api/sentinel/state'), get('/api/demo/status')]);
      since = pay.now;
      for (const p of [...pay.payments, ...pay.updated]) payments.set(p.id, p);
      for (const [id, p] of payments) if (pay.now - p.at > KEEP_MS) payments.delete(id);
      sentinel = sen;
      demo = dem;
      connection = { ok: true, error: sen.sentinel?.error || null };
    } catch (e) {
      connection = { ok: false, error: `Can't reach PayLoop (${e.message})` };
    } finally {
      polling = false;
    }
    emit();
  }

  // Run an action, then refresh straight away so the screen updates.
  const run = (fn) => async (...args) => {
    try { await fn(...args); } catch (e) { connection = { ...connection, error: e.message }; }
    await poll();
  };

  setInterval(poll, POLL_MS);
  poll();

  return {
    subscribe(fn) { listeners.add(fn); fn(state()); return () => listeners.delete(fn); },
    actions: {
      startAttack: run(() => post('/api/demo/attack', { on: true })),
      stopAttack: run(() => post('/api/demo/attack', { on: false })),
      reset: run(async () => { await post('/api/demo/reset'); payments.clear(); since = 0; }),
      setLevel: run((shopId, level) => post('/api/sentinel/levels', { shopId, level })),
      decide: run((id, approve) => post(`/api/sentinel/approvals/${id}`, { approve })),
      setPolicyMode: run((action, mode) => post('/api/sentinel/policy', { action, mode })),
      toggleKill: run(() => post('/api/sentinel/kill')),
    },
  };
}
