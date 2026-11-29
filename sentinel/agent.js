// Sentinel: the agent loop. Every 2 seconds it
//   LOOKS  - reads new payments from PayLoop's API and its own leash from Flagsmith
//   THINKS - detection maths (detect.js) + the AI's choice and explanation (brain.js)
//   ACTS   - changes Flagsmith flags, but only within the leash (agent_policy, sentinel_enabled)
//   CHECKS - watches whether the attack stopped, then calms things down
// It talks to PayLoop only over HTTP and to Flagsmith only through its APIs.
import 'dotenv/config';
import { flagsmith } from '../shared/flagsmith-client.js';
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
  // Kill switch, leash and rule book come from the shared in-memory copy of the flags
  // (shared/flagsmith-client.js), so a slow Flagsmith can never make Sentinel blind.
  let lastFlagWarning = 0;

  // After Sentinel or a human changes a flag, refresh the shared copy straight away,
  // so PayLoop enforces the change at once instead of at its next 2-second refresh.
  const refreshFlags = () => { flagsmith.updateEnvironment().catch(() => {}); };

  // A level we just set is shown on the dashboard immediately, and kept for up to 15s
  // until PayLoop's copy of the flags agrees (so the dial doesn't jump back and forth).
  function rememberLevel(shopId, level) {
    m.levels[shopId] = level;
    m.levelHeld[shopId] = { level, until: Date.now() + 15000 };
    refreshFlags();
  }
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
      held: {},              // a human's latest change, trusted until Flagsmith's copy catches up
      levelHeld: {},         // levels just set, shown at once (see rememberLevel)
      flagsOkAt: Date.now(), // last time the flags were read fine
      phase: {},             // shopId -> { name, since, plan, steps, ... } (see newPhase)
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
  // Returns 'done', 'pending' (waiting for a human), 'failed' (will be retried) or 'off' (kill switch).
  async function act(actionKey, { title, detail, flag, by, apply }, { quietErrors = false } = {}) {
    if (!m.enabled) return 'off';
    const mode = m.policy.actions?.[actionKey] || 'approval';
    const overBudget = budgetUsed() >= (m.policy.max_actions_per_hour ?? 10);
    if (mode !== 'auto' || overBudget) {
      const ev = log('approval', title, overBudget ? `${detail} (Hourly action budget used up, so I need you.)` : detail, { flag, by, status: 'pending', action: actionKey });
      m.pending.set(ev.id, apply);
      return 'pending';
    }
    try {
      await apply();
      m.actionTimes.push(Date.now());
      log('act', title, detail, { flag, by });
      return 'done';
    } catch (e) {
      // Short, readable reason (no long Flagsmith URLs on screen).
      const reason = /timeout|aborted/i.test(e.message) ? "The change hasn't gone through yet" : e.message.replace(/\S*environments\/\S*/g, '').slice(0, 160);
      if (!quietErrors) log('error', `Could not: ${title}`, `${reason}. I'll keep trying.`);
      return 'failed';
    }
  }

  const levelAction = (shop, level, detail, by, quietErrors = false) =>
    act(level === 3 ? 'lockdown' : 'change_level', {
      title: `${level > 0 && level >= (m.levels[shop.id] ?? 0) ? 'Raised' : 'Lowered'} ${shop.name} to level ${level}`,
      detail, by,
      flag: `defence_level · ${shop.id} → ${level}`,
      apply: async () => { await setShopLevel(shop.id, level); rememberLevel(shop.id, level); },
    }, { quietErrors });

  // A shop's situation: normal → attack → defended → cooling → normal.
  const newPhase = (now) => ({ name: 'normal', since: now, plan: null, by: 'rules', rollout: false, attackStartedAt: null, steps: {} });

  // Run one step of the plan. If Flagsmith is slow and it fails, try again on a later tick
  // (at most every 5 seconds). A hiccup that a retry fixes isn't news, so the feed only
  // mentions it if the step has failed 3 times in a row (~15s). If it needs a human, ask once.
  async function step(ph, key, run) {
    const st = (ph.steps[key] ||= { state: 'todo', nextTry: 0, errors: 0 });
    if (st.state === 'done' || st.state === 'pending') return st.state;
    if (Date.now() < st.nextTry) return 'failed';
    const result = await run(st.errors !== 2); // quiet, except on the 3rd failure in a row
    if (result === 'failed') { st.errors++; st.nextTry = Date.now() + 5000; }
    else if (result !== 'off') st.state = result;
    return result;
  }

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

    // Read the kill switch, leash and rule book. If Flagsmith hasn't answered yet,
    // keep the last values and carry on: payments must still be watched.
    try {
      const flags = await Promise.race([
        flagsmith.getEnvironmentFlags(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('settings refresh is taking a while')), 3000)),
      ]);
      // Right after a human changes the kill switch or the leash, our copy of the flags can be
      // a few seconds old. Trust the human's change until Flagsmith's copy agrees (max 20s).
      const held = (key, fresh) => {
        const h = m.held[key];
        if (h && Date.now() < h.until && JSON.stringify(fresh) !== JSON.stringify(h.value)) return h.value;
        delete m.held[key];
        return fresh;
      };
      m.enabled = held('enabled', flags.isFeatureEnabled('sentinel_enabled'));
      try { m.policy = held('policy', JSON.parse(flags.getFeatureValue('agent_policy'))); } catch { /* keep last known */ }
      try { m.rules = JSON.parse(flags.getFeatureValue('defence_rules')); } catch { /* keep last known */ }
      m.flagsWarning = null;
      m.flagsOkAt = Date.now();
    } catch (e) {
      m.flagsWarning = Date.now() - (m.flagsOkAt || 0) > 20000 ? `Using last known settings: ${e.message}` : null;
      if (m.flagsWarning && Date.now() - lastFlagWarning > 30000) { lastFlagWarning = Date.now(); console.warn(`[sentinel] ${m.flagsWarning}`); }
    }

    const shops = await http('GET', '/api/shops');
    if (Array.isArray(shops)) {
      m.shops = shops;
      for (const s of m.shops) {
        const h = m.levelHeld[s.id];
        if (h && Date.now() < h.until && s.level !== h.level) continue; // PayLoop hasn't caught up yet
        delete m.levelHeld[s.id];
        m.levels[s.id] = s.level;
      }
    }
    return data.now;
  }

  // ---------- THINK + ACT, per shop ----------
  async function handleShop(shop, payments, now) {
    const ph = (m.phase[shop.id] ||= newPhase(now));
    const stats = windowStats(payments, shop.id, now);
    const lastTestAt = Math.max(0, ...payments.filter((p) => p.shopId === shop.id && isTestPayment(p)).map((p) => p.at));

    // 1. Spot an attack, and let the AI choose the plan.
    if (ph.name === 'normal' && looksLikeCardTesting(stats)) {
      Object.assign(ph, newPhase(now), { name: 'attack', attackStartedAt: stats.firstTestAt });
      const decision = await decideOnAttack(shop, stats);
      ph.plan = decision.action;
      ph.by = decision.by;
      log('observe', `Card testing at ${shop.name}`, decision.explanation, { by: decision.by });
    }

    // 2. Carry out the plan. Steps that failed are retried here on later ticks.
    if (ph.name === 'attack') {
      if (ph.plan === 'level2') {
        const detail = ph.rollout
          ? 'Rolling OTP out to 100% of this shop\'s payments: OTP always, minimum ₹10, one failed try per card, foreign cards blocked.'
          : 'OTP on every payment, minimum ₹10, one failed try per card.';
        if ((await step(ph, 'level2', (quiet) => levelAction(shop, 2, detail, ph.by, quiet))) === 'done') {
          ph.name = 'defended';
          ph.since = now;
        }
      } else if (ph.plan === 'experiment') {
        await step(ph, 'level1', (quiet) => levelAction(shop, 1, 'Light checks: max 3 failed tries per card while I test a stronger defence.', ph.by, quiet));
        if (!m.experiment) {
          await step(ph, 'experiment', (quiet) => act('run_experiment', {
            title: 'Started experiment: OTP on every payment',
            detail: 'Testing it on 25% of cards first, so I can see what it costs honest customers before using it everywhere.',
            flag: 'otp_experiment → ON (25% otp / 75% control)',
            by: ph.by,
            apply: async () => {
              await setFeatureEnabled('otp_experiment', true);
              refreshFlags();
              m.experiment = { status: 'running', shopId: shop.id, split: 25, startedAt: Date.now(), duration: EXPERIMENT_MS };
            },
          }, { quietErrors: quiet }));
        }
      }
    }

    // 3. Finish the experiment and decide. (Rolling out = plan "level2", carried out by step 2.)
    const exp = m.experiment;
    if (exp?.status === 'running' && exp.shopId === shop.id && now - exp.startedAt >= exp.duration) {
      const arms = experimentResults(payments, shop.id, exp.startedAt);
      const won = otpWins(arms);
      Object.assign(exp, { status: 'done', endedAt: now, arms, winner: won ? 'otp' : 'control', flagOn: true });
      const said = await explainExperiment(shop, arms, won);
      exp.verdict = said.explanation;
      log('observe', won ? 'Experiment finished: OTP wins' : 'Experiment finished: no clear winner', said.explanation, { by: said.by, flag: 'otp_experiment → OFF' });
      Object.assign(ph, { plan: won ? 'level2' : 'watch', by: said.by, rollout: won });
      await askRefund(shop, payments, ph);
    }
    // The experiment is over either way: switch its flag off (retried every tick until it works).
    if (exp?.status === 'done' && exp.shopId === shop.id && exp.flagOn) {
      try { await setFeatureEnabled('otp_experiment', false); exp.flagOn = false; refreshFlags(); } catch { /* try again next tick */ }
    }

    // 4. Attack still going long after level 2: suggest lockdown (needs a human by default).
    if (ph.name === 'defended' && now - ph.since > 45000 && stats.testPayments >= 15) {
      await step(ph, 'lockdown', (quiet) => levelAction(shop, 3, `The attacker hasn't given up after ${Math.round((now - ph.attackStartedAt) / 1000)}s. Lockdown lets only this shop's known customers pay (every new card is blocked) and holds its payouts until a human reviews it.`, 'rules', quiet));
    }

    // 5. Calm down once the attack has stopped.
    const quietFor = now - Math.max(lastTestAt, ph.since);
    if ((ph.name === 'defended' || ph.name === 'attack') && quietFor > CALM_AFTER_MS) {
      const r = await step(ph, 'calm', (quiet) => levelAction(shop, 1, `No card testing for ${Math.round(quietFor / 1000)}s. Keeping light checks on for a while, just in case.`, 'rules', quiet));
      if (r === 'done') Object.assign(ph, newPhase(now), { name: 'cooling' });
    } else if (ph.name === 'cooling' && quietFor > 60000) {
      const r = await step(ph, 'normal', (quiet) => levelAction(shop, 0, 'Quiet for over a minute. Back to normal.', 'rules', quiet));
      if (r === 'done') Object.assign(ph, newPhase(now));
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
        warning: m.flagsWarning || null,
        ai: { model: aiInfo.model, enabled: aiInfo.enabled, lastError: aiInfo.lastError },
      },
      levels: Object.entries(m.rules).map(([level, rules]) => ({ level: Number(level), ...rules })),
      shops: m.shops.map((s) => ({ id: s.id, name: s.name, city: s.city, level: m.levels[s.id] ?? s.level, rules: m.rules[m.levels[s.id] ?? s.level] || s.rules, phase: m.phase[s.id]?.name || 'normal', plan: m.phase[s.id]?.plan || null, steps: m.phase[s.id]?.steps || {} })),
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
      rememberLevel(shopId, level);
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
      m.held.policy = { value: policy, until: Date.now() + 20000 };
      refreshFlags();
      log('human', `Policy: "${ACTION_LABELS[actionKey]}" → ${mode === 'auto' ? 'Sentinel may do it alone' : 'ask a human first'}`, 'Changed in the agent_policy flag.', { flag: `agent_policy · ${actionKey} → ${mode}` });
    },
    async toggleKill() {
      const enabled = !m.enabled;
      await setFeatureEnabled('sentinel_enabled', enabled);
      m.enabled = enabled;
      m.held.enabled = { value: enabled, until: Date.now() + 20000 };
      refreshFlags();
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
