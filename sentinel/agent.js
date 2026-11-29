// Sentinel: the agent loop. Every 2 seconds it
//   LOOKS  - reads new payments from PayLoop's API and its own leash from Flagsmith
//   THINKS - detection maths (detect.js) + the AI's choice and explanation (brain.js)
//   ACTS   - changes Flagsmith flags, but only within the leash (agent_policy, sentinel_enabled)
//   CHECKS - watches whether the attack stopped, then calms things down
// It talks to PayLoop only over HTTP and to Flagsmith only through its APIs.
import 'dotenv/config';
import { Flagsmith } from 'flagsmith-nodejs';
import { setShopLevel, setFeatureEnabled, setFeatureValue } from '../shared/flagsmith-admin.js';
import { DEFAULT_AGENT_POLICY } from '../shared/defaults.js';
import { windowStats, looksLikeCardTesting, experimentResults, otpWins, isTestPayment } from './detect.js';
import { decideOnAttack, explainExperiment, aiInfo } from './brain.js';

const TICK_MS = 2000;
const KEEP_MS = 3 * 60 * 1000;          // payments kept in memory
const EXPERIMENT_MS = 20000;            // how long the OTP experiment runs
const CALM_AFTER_MS = 25000;            // no test payments this long = attack over
const CHARGEBACK_FEE = 1000;            // ₹ a shop pays per chargeback

export const ACTION_LABELS = {
  change_level: 'Raise or lower defence (levels 0–2)',
  run_experiment: 'Run defence experiments',
  lockdown: 'Lockdown (level 3)',
  refund: 'Refund suspicious payments',
};

export function createSentinel(payloopUrl) {
  const flagsmith = new Flagsmith({ environmentKey: process.env.FLAGSMITH_SERVER_KEY, apiUrl: process.env.FLAGSMITH_API_URL });
  let m; // Sentinel's memory
  const reset = () => {
    m = {
      payments: new Map(),   // id -> payment
      lastFetch: 0,
      shops: [],
      levels: {},
      enabled: true,
      policy: DEFAULT_AGENT_POLICY,
      rules: {},             // defence_rules from Flagsmith
      phase: {},             // shopId -> { name, since, attackStartedAt, lockdownAsked }
      experiment: null,
      feed: [],
      pending: new Map(),    // approval id -> function to run if approved
      actionTimes: [],       // when Sentinel acted alone (for the hourly budget)
      counters: { testsBlocked: 0, testsThrough: 0, testsDeclined: 0, refunded: 0 },
      lastCheck: Date.now(),
      lastError: null,
    };
  };
  reset();
  let nextId = 1;
  let busy = false;

  // ---------- helpers ----------
  const http = async (method, path, body) => {
    const res = await fetch(payloopUrl + path, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return res.json();
  };

  function log(kind, title, detail, extra = {}) {
    const ev = { id: `ev_${nextId++}`, at: Date.now(), kind, title, detail, ...extra };
    m.feed.unshift(ev);
    m.feed.length = Math.min(m.feed.length, 100);
    return ev;
  }

  const budgetUsed = () => m.actionTimes.filter((t) => Date.now() - t < 3600000).length;

  // Every action goes through here: the leash decides if Sentinel may do it alone.
  async function act(actionKey, { title, detail, flag, by, apply }) {
    if (!m.enabled) return false;
    const mode = m.policy.actions?.[actionKey] || 'approval';
    const overBudget = budgetUsed() >= (m.policy.max_actions_per_hour ?? 10);
    if (mode !== 'auto' || overBudget) {
      const ev = log('approval', title, overBudget ? `${detail} (Hourly action budget used up, so I need you.)` : detail, { flag, by, status: 'pending', action: actionKey });
      m.pending.set(ev.id, apply);
      return false;
    }
    try {
      await apply();
      m.actionTimes.push(Date.now());
      log('act', title, detail, { flag, by });
      return true;
    } catch (e) {
      log('error', `Could not: ${title}`, e.message);
      return false;
    }
  }

  const levelAction = (shop, level, detail, by) =>
    act(level === 3 ? 'lockdown' : 'change_level', {
      title: `${level > (m.levels[shop.id] ?? 0) ? 'Raised' : 'Lowered'} ${shop.name} to level ${level}`,
      detail, by,
      flag: `defence_level · ${shop.id} → ${level}`,
      apply: async () => { await setShopLevel(shop.id, level); m.levels[shop.id] = level; },
    });

  // ---------- LOOK ----------
  async function look() {
    const data = await http('GET', `/api/payments?since=${m.lastFetch}`);
    m.lastFetch = data.now;
    for (const p of data.payments) {
      if (!m.payments.has(p.id) && isTestPayment(p)) {
        if (p.status === 'blocked') m.counters.testsBlocked++;
        else if (p.status === 'failed') m.counters.testsDeclined++;
        else m.counters.testsThrough++;
      }
      m.payments.set(p.id, p);
    }
    for (const p of data.updated) m.payments.set(p.id, p);
    for (const [id, p] of m.payments) if (data.now - p.at > KEEP_MS) m.payments.delete(id);

    const flags = await flagsmith.getEnvironmentFlags();
    m.enabled = flags.isFeatureEnabled('sentinel_enabled');
    try { m.policy = JSON.parse(flags.getFeatureValue('agent_policy')); } catch { m.policy = DEFAULT_AGENT_POLICY; }
    try { m.rules = JSON.parse(flags.getFeatureValue('defence_rules')); } catch { /* keep last known */ }

    m.shops = await http('GET', '/api/shops');
    for (const s of m.shops) m.levels[s.id] = s.level;
    return data.now;
  }

  // ---------- THINK + ACT, per shop ----------
  async function handleShop(shop, payments, now) {
    const ph = (m.phase[shop.id] ||= { name: 'normal', since: now });
    const stats = windowStats(payments, shop.id, now);
    const lastTestAt = Math.max(0, ...payments.filter((p) => p.shopId === shop.id && isTestPayment(p)).map((p) => p.at));

    // 1. Spot an attack.
    if (ph.name === 'normal' && looksLikeCardTesting(stats)) {
      Object.assign(ph, { name: 'attack', since: now, attackStartedAt: stats.firstTestAt, lockdownAsked: false });
      const decision = await decideOnAttack(shop, stats);
      log('observe', `Card testing at ${shop.name}`, decision.explanation, { by: decision.by });

      if (decision.action === 'level2') {
        if (await levelAction(shop, 2, 'OTP on every payment, minimum ₹10, one failed try per card.', decision.by)) ph.name = 'defended';
      } else if (decision.action === 'experiment') {
        await levelAction(shop, 1, 'Light checks: max 3 failed tries per card while I test a stronger defence.', decision.by);
        if (!m.experiment) {
          await act('run_experiment', {
            title: 'Started experiment: OTP on every payment',
            detail: 'Testing it on 25% of cards first, so I can see what it costs honest customers before using it everywhere.',
            flag: 'otp_experiment → ON (25% otp / 75% control)',
            by: decision.by,
            apply: async () => {
              await setFeatureEnabled('otp_experiment', true);
              m.experiment = { status: 'running', shopId: shop.id, split: 25, startedAt: Date.now(), duration: EXPERIMENT_MS };
            },
          });
        }
      }
      return;
    }

    // 2. Finish the experiment and decide.
    const exp = m.experiment;
    if (exp?.status === 'running' && exp.shopId === shop.id && now - exp.startedAt >= exp.duration) {
      const arms = experimentResults(payments, shop.id, exp.startedAt);
      const won = otpWins(arms);
      Object.assign(exp, { status: 'done', endedAt: now, arms, winner: won ? 'otp' : 'control' });
      await setFeatureEnabled('otp_experiment', false); // experiment over either way
      const said = await explainExperiment(shop, arms, won);
      exp.verdict = said.explanation;
      log('observe', won ? 'Experiment finished: OTP wins' : 'Experiment finished: no clear winner', said.explanation, { by: said.by, flag: 'otp_experiment → OFF' });
      if (won && (await levelAction(shop, 2, 'Rolling OTP out to 100% of this shop\'s payments: OTP always, minimum ₹10, one failed try per card, foreign cards blocked.', said.by))) {
        ph.name = 'defended';
        ph.since = now;
      }
      await askRefund(shop, payments, ph);
      return;
    }

    // 3. Attack still going long after level 2: suggest lockdown (needs a human).
    if (ph.name === 'defended' && !ph.lockdownAsked && now - ph.since > 45000 && stats.testPayments >= 15) {
      ph.lockdownAsked = true;
      await levelAction(shop, 3, `The attacker hasn't given up after ${Math.round((now - ph.attackStartedAt) / 1000)}s. Lockdown lets only this shop's known customers pay (every new card is blocked) and holds its payouts until a human reviews it.`, 'rules');
      return;
    }

    // 4. Calm down once the attack has stopped.
    const quietFor = now - Math.max(lastTestAt, ph.since);
    if ((ph.name === 'defended' || ph.name === 'attack') && quietFor > CALM_AFTER_MS) {
      if (await levelAction(shop, 1, `No card testing for ${Math.round(quietFor / 1000)}s. Keeping light checks on for a while, just in case.`, 'rules')) {
        Object.assign(ph, { name: 'cooling', since: now });
      }
    } else if (ph.name === 'cooling' && now - Math.max(lastTestAt, ph.since) > 60000) {
      if (await levelAction(shop, 0, 'Quiet for over a minute. Back to normal.', 'rules')) Object.assign(ph, { name: 'normal', since: now });
    }
  }

  async function askRefund(shop, payments, ph) {
    const leakedNow = (list) => list.filter((p) => p.shopId === shop.id && isTestPayment(p) && p.status === 'success' && p.at >= (ph.attackStartedAt ?? 0) - 60000);
    const leaked = leakedNow(payments);
    if (!leaked.length) return;
    await act('refund', {
      title: `Refund ${leaked.length} stolen-card payment${leaked.length > 1 ? 's' : ''}`,
      detail: `${leaked.length} test payment${leaked.length > 1 ? 's' : ''} went through before the defences kicked in. Refunding now, before the card owners notice, avoids about ${leaked.length} chargeback${leaked.length > 1 ? 's' : ''} (₹${(leaked.length * CHARGEBACK_FEE).toLocaleString('en-IN')} in fees for ${shop.name}).`,
      flag: `refund · ${leaked.length} × ₹1`,
      by: 'rules',
      apply: async () => {
        // Look again when it runs (a human may approve later), so late ones are included too.
        for (const p of leakedNow([...m.payments.values()])) {
          const r = await http('POST', `/api/payments/${p.id}/refund`);
          if (r.status === 'refunded') m.counters.refunded++;
        }
      },
    });
  }

  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const now = await look();
      m.lastCheck = Date.now();
      m.lastError = null;
      if (m.enabled) {
        const payments = [...m.payments.values()];
        for (const shop of m.shops) await handleShop(shop, payments, now);
      }
    } catch (e) {
      m.lastError = e.message;
    } finally {
      busy = false;
    }
  }

  // ---------- what the control room sees ----------
  function view() {
    const exp = m.experiment;
    const payments = [...m.payments.values()];
    const liveRate = m.counters.testsThrough + m.counters.testsDeclined
      ? m.counters.testsThrough / (m.counters.testsThrough + m.counters.testsDeclined) : 0.14;
    return {
      now: Date.now(),
      sentinel: {
        killed: !m.enabled,
        lastCheck: m.lastCheck,
        detected: Object.values(m.phase).some((p) => p.name === 'attack' || p.name === 'defended'),
        error: m.lastError,
        ai: { model: aiInfo.model, enabled: aiInfo.enabled, lastError: aiInfo.lastError },
      },
      levels: Object.entries(m.rules).map(([level, rules]) => ({ level: Number(level), ...rules })),
      shops: m.shops.map((s) => ({ id: s.id, name: s.name, city: s.city, level: s.level, rules: s.rules, phase: m.phase[s.id]?.name || 'normal' })),
      stats: {
        blocked: m.counters.testsBlocked,
        refunded: m.counters.refunded,
        // Estimated chargeback fees avoided: refunds, plus blocked tests that would have worked.
        protected: Math.round((m.counters.refunded + m.counters.testsBlocked * liveRate) * CHARGEBACK_FEE),
      },
      experiment: exp && {
        ...exp,
        arms: exp.status === 'running' ? experimentResults(payments, exp.shopId, exp.startedAt) : exp.arms,
      },
      feed: m.feed,
      policy: {
        budget: { used: budgetUsed(), limit: m.policy.max_actions_per_hour ?? 10 },
        actions: Object.keys(ACTION_LABELS).map((id) => ({ id, label: ACTION_LABELS[id], mode: m.policy.actions?.[id] || 'approval' })),
      },
    };
  }

  // ---------- what humans can do ----------
  const human = {
    async setLevel(shopId, level) {
      await setShopLevel(shopId, level);
      m.levels[shopId] = level;
      const shop = m.shops.find((s) => s.id === shopId);
      log('human', `Security team set ${shop?.name || shopId} to level ${level}`, 'Changed by hand from the control room.', { flag: `defence_level · ${shopId} → ${level}` });
    },
    async decide(eventId, approved) {
      const ev = m.feed.find((e) => e.id === eventId);
      if (!ev || ev.status !== 'pending') return;
      ev.status = approved ? 'approved' : 'rejected';
      ev.decidedAt = Date.now();
      if (approved) await m.pending.get(eventId)?.();
      m.pending.delete(eventId);
    },
    async setPolicyMode(actionKey, mode) {
      const policy = { ...m.policy, actions: { ...m.policy.actions, [actionKey]: mode } };
      await setFeatureValue('agent_policy', JSON.stringify(policy));
      m.policy = policy;
      log('human', `Policy: "${ACTION_LABELS[actionKey]}" → ${mode === 'auto' ? 'Sentinel may do it alone' : 'ask a human first'}`, 'Changed in the agent_policy flag.', { flag: `agent_policy · ${actionKey} → ${mode}` });
    },
    async toggleKill() {
      const enabled = !m.enabled;
      await setFeatureEnabled('sentinel_enabled', enabled);
      m.enabled = enabled;
      log('human', enabled ? 'Sentinel switched back ON' : 'Sentinel switched OFF',
        enabled ? 'The AI is watching payments again.' : 'The AI can no longer change any flag. Humans are in full control.',
        { flag: `sentinel_enabled → ${enabled ? 'ON' : 'OFF'}` });
    },
    // Demo reset: put every flag back to its default and forget everything.
    async reset(shopIds) {
      await Promise.all([
        ...shopIds.map((id) => setShopLevel(id, 0)),
        setFeatureEnabled('otp_experiment', false),
        setFeatureEnabled('sentinel_enabled', true),
        setFeatureValue('agent_policy', JSON.stringify(DEFAULT_AGENT_POLICY)),
      ]);
      reset();
      m.lastFetch = Date.now();
    },
  };

  let timer = null;
  return {
    start() { timer ||= setInterval(tick, TICK_MS); tick(); },
    stop() { clearInterval(timer); timer = null; },
    view,
    human,
  };
}
