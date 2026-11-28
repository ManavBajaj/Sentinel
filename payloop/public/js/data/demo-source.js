// PRETEND DATA for now, so we can see the design moving.
// It fakes payments, a card-testing attack, and Sentinel's reactions.
// Later this file is replaced by the real source (PayLoop API + Flagsmith + Groq),
// which will give the components the same `state` shape.

const SHOPS = [
  { id: 'shop_chai', name: 'Chai Corner', city: 'Pune' },
  { id: 'shop_gadgets', name: 'QuickGadgets', city: 'Delhi' },
  { id: 'shop_books', name: 'Inkwell Books', city: 'Kochi' },
];

const LEVELS = [
  { level: 0, name: 'Normal', rules: ['No extra checks'] },
  { level: 1, name: 'Suspicious', rules: ['OTP under ₹50', 'Max 3 tries per card / hour'] },
  { level: 2, name: 'Under attack', rules: ['OTP on every payment', 'Max 1 try per card / hour', 'Block foreign cards'] },
  { level: 3, name: 'Lockdown', rules: ['Hold all payouts', 'Known customers only'] },
];

const CUSTOMERS = ['R. Sharma', 'A. Iyer', 'S. Khan', 'P. Das', 'M. Rao', 'N. Gupta', 'L. Thomas', 'V. Menon'];
const NORMAL_AMOUNTS = [90, 120, 240, 320, 460, 799, 1180, 1499, 2250, 3400];
const CHARGEBACK_FEE = 1000; // what each fraud payment would cost the shop later

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const last4 = () => String(Math.floor(1000 + Math.random() * 9000));

function initialState() {
  return {
    now: Date.now(),
    attack: { on: false, shopId: 'shop_chai', startedAt: null, endedAt: null },
    sentinel: { killed: false, lastCheck: Date.now(), detected: false },
    shops: SHOPS.map((s) => ({ ...s, level: 0 })),
    levels: LEVELS,
    payments: [],
    stats: { blocked: 0, protected: 0, leaked: 0 },
    experiment: null,
    feed: [],
    policy: {
      budget: { used: 0, limit: 10 },
      actions: [
        { id: 'raise_level', label: 'Raise defence to Level 1–2', mode: 'auto' },
        { id: 'run_experiment', label: 'Run defence experiments', mode: 'auto' },
        { id: 'lockdown', label: 'Lockdown (Level 3)', mode: 'approval' },
        { id: 'refund', label: 'Refund suspicious payments', mode: 'approval' },
      ],
    },
  };
}

export function createDemoSource() {
  let state = initialState();
  let nextId = 1;
  const listeners = new Set();
  const pendingApplies = new Map(); // approval id -> function to run if approved

  const emit = () => listeners.forEach((fn) => fn(state));
  const shop = (id) => state.shops.find((s) => s.id === id);
  const policyMode = (id) => state.policy.actions.find((a) => a.id === id)?.mode;

  function log(kind, title, detail, extra = {}) {
    state.feed.unshift({ id: `ev_${nextId++}`, at: Date.now(), kind, title, detail, ...extra });
  }

  // Sentinel only acts alone when the policy allows it and the hourly budget isn't used up.
  function act(actionId, title, detail, flag, apply) {
    if (state.sentinel.killed) return;
    const { budget } = state.policy;
    if (policyMode(actionId) === 'approval' || budget.used >= budget.limit) {
      const id = `ev_${nextId++}`;
      pendingApplies.set(id, apply);
      state.feed.unshift({ id, at: Date.now(), kind: 'approval', title, detail, flag, status: 'pending' });
      return;
    }
    budget.used++;
    apply();
    log('act', title, detail, { flag });
  }

  function addPayment(p) {
    state.payments.unshift({ id: `pay_${nextId++}`, at: Date.now(), ...p });
    state.payments.length = Math.min(state.payments.length, 800); // keep ~3 minutes for the chart
  }

  // One normal customer payment.
  function normalPayment() {
    const s = pick(state.shops);
    const otp = s.level >= 2 || (s.level === 1 && Math.random() < 0.3);
    const dropped = otp && Math.random() < 0.03; // a few honest people give up at the OTP step
    addPayment({
      shopId: s.id, shopName: s.name, customer: pick(CUSTOMERS), card: last4(), amount: pick(NORMAL_AMOUNTS),
      status: dropped ? 'failed' : Math.random() < 0.04 ? 'failed' : 'success', attack: false,
    });
  }

  // One card-testing attempt: ₹1 with a stolen card.
  function attackPayment() {
    const s = shop(state.attack.shopId);
    let status;
    let arm = null;
    const exp = state.experiment;
    if (exp?.status === 'running') {
      arm = Math.random() < exp.split / 100 ? 'otp' : 'control';
      exp.arms[arm].attempts++;
    }
    if (s.level >= 2 || arm === 'otp') status = 'blocked'; // no OTP from the real card owner → stopped
    else status = Math.random() < 0.14 ? 'success' : 'failed'; // most stolen cards are dead; some work
    if (status === 'success') state.stats.leaked++;
    if (arm && status === 'success') exp.arms[arm].fraudPassed++;
    if (status === 'blocked') { state.stats.blocked++; state.stats.protected += CHARGEBACK_FEE; }
    addPayment({ shopId: s.id, shopName: s.name, customer: 'Unknown', card: last4(), amount: 1, status, attack: true });
  }

  // Sentinel's (pretend) thinking, once per tick.
  function sentinelThink() {
    const now = Date.now();
    state.sentinel.lastCheck = now;
    if (state.sentinel.killed) return;
    const s = shop(state.attack.shopId);
    const recent = state.payments.filter((p) => p.shopId === s.id && now - p.at < 20000);
    const tiny = recent.filter((p) => p.amount <= 5);
    const failRate = tiny.length ? tiny.filter((p) => p.status === 'failed').length / tiny.length : 0;

    // 1. Spot the attack.
    if (!state.sentinel.detected && tiny.length >= 18 && failRate > 0.6) {
      state.sentinel.detected = true;
      log('observe', `Card testing at ${s.name}`,
        `${tiny.length} payments of ₹1 in 20 seconds and ${Math.round(failRate * 100)}% are failing. ${s.name} normally sees about 5 payments an hour. Someone is checking stolen cards.`);
      act('raise_level', `Raised ${s.name} to Level 1`, 'Adds OTP for small payments and limits tries per card while I test a stronger defence.',
        `defence_level · ${s.id} → 1`, () => { s.level = Math.max(s.level, 1); });
      act('run_experiment', 'Started experiment: OTP on every payment',
        'Not sure OTP everywhere is worth the friction for honest customers, so I am testing it on 25% of payments first.',
        `otp_everywhere · 25% split`, () => {
          state.experiment = {
            status: 'running', shopId: s.id, split: 25, startedAt: Date.now(), duration: 15000,
            arms: { otp: { attempts: 0, fraudPassed: 0, honestLost: 0.03 }, control: { attempts: 0, fraudPassed: 0, honestLost: 0.01 } },
          };
        });
    }

    // 2. Finish the experiment and decide.
    const exp = state.experiment;
    if (exp?.status === 'running' && now - exp.startedAt > exp.duration) {
      exp.status = 'done';
      exp.winner = 'otp';
      const passed = exp.arms.control.fraudPassed;
      log('observe', 'Experiment finished: OTP wins',
        `With OTP, 0 stolen cards got through. Without it, ${passed} did. Honest customers lost: 3% vs 1%, an acceptable cost during an attack.`);
      act('raise_level', `Raised ${s.name} to Level 2`, 'OTP on every payment, one try per card, foreign cards blocked.',
        `defence_level · ${s.id} → 2`, () => { s.level = Math.max(s.level, 2); });
      const leaked = state.stats.leaked;
      act('refund', `Refund ${leaked} stolen-card payments`,
        `${leaked} test payments went through before I stepped in. Refunding them now, before the card owners notice, avoids about ${leaked} chargebacks.`,
        `refund · ${leaked} × ₹1`, () => { state.stats.protected += leaked * CHARGEBACK_FEE; });
    }

    // 3. Calm down after the attack ends.
    if (state.sentinel.detected && !state.attack.on && state.attack.endedAt && now - state.attack.endedAt > 12000 && s.level === 2) {
      act('raise_level', `Lowered ${s.name} to Level 1`, 'No attack traffic for a while. Keeping light checks on for the next hour, just in case.',
        `defence_level · ${s.id} → 1`, () => { s.level = 1; });
    }
  }

  function tick() {
    state.now = Date.now();
    if (Math.random() < 0.55) normalPayment();
    if (state.attack.on) for (let i = 0; i < 3; i++) attackPayment();
    sentinelThink();
    emit();
  }

  setInterval(tick, 700);

  const actions = {
    startAttack() {
      state.attack = { ...state.attack, on: true, startedAt: Date.now(), endedAt: null };
      emit();
    },
    stopAttack() {
      state.attack = { ...state.attack, on: false, endedAt: Date.now() };
      emit();
    },
    reset() {
      state = initialState();
      pendingApplies.clear();
      emit();
    },
    setLevel(shopId, level) {
      shop(shopId).level = level;
      log('human', `Security team set ${shop(shopId).name} to Level ${level}`, 'Changed by hand from the control room.', { flag: `defence_level · ${shopId} → ${level}` });
      emit();
    },
    decide(eventId, approved) {
      const ev = state.feed.find((e) => e.id === eventId);
      if (!ev || ev.status !== 'pending') return;
      ev.status = approved ? 'approved' : 'rejected';
      if (approved) pendingApplies.get(eventId)?.();
      pendingApplies.delete(eventId);
      emit();
    },
    setPolicyMode(actionId, mode) {
      state.policy.actions.find((a) => a.id === actionId).mode = mode;
      emit();
    },
    toggleKill() {
      state.sentinel.killed = !state.sentinel.killed;
      log('human', state.sentinel.killed ? 'Sentinel switched OFF' : 'Sentinel switched back ON',
        state.sentinel.killed ? 'The AI can no longer change any flag. Humans are in full control.' : 'The AI is watching payments again.',
        { flag: `sentinel_enabled → ${!state.sentinel.killed}` });
      emit();
    },
  };

  return {
    subscribe(fn) { listeners.add(fn); fn(state); return () => listeners.delete(fn); },
    actions,
  };
}
