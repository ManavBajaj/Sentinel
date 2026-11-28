// Sentinel's detection maths. Plain code, no AI: fast, predictable, easy to test.

// A "test payment" is a tiny amount, the classic sign of someone checking stolen cards.
export const TEST_AMOUNT_MAX = 5;
export const isTestPayment = (p) => p.amount <= TEST_AMOUNT_MAX;

// What happened at one shop in the last `windowMs`.
export function windowStats(payments, shopId, now, windowMs = 20000) {
  const recent = payments.filter((p) => p.shopId === shopId && now - p.at <= windowMs);
  const tests = recent.filter(isTestPayment);
  const reachedBank = tests.filter((p) => p.status === 'success' || p.status === 'failed' || p.status === 'refunded');
  const declined = tests.filter((p) => p.status === 'failed').length;
  return {
    windowSeconds: windowMs / 1000,
    payments: recent.length,
    testPayments: tests.length,
    testDeclineRate: reachedBank.length ? declined / reachedBank.length : 0,
    testBlocked: tests.filter((p) => p.status === 'blocked').length,
    distinctCards: new Set(tests.map((p) => p.card.hash)).size,
    sameCardBatch: mostCommonShare(tests.map((p) => p.card.bin)),
    firstTestAt: tests.length ? Math.min(...tests.map((p) => p.at)) : null,
  };
}

// Card testing = many tiny payments, mostly declined, many different cards.
export function looksLikeCardTesting(s) {
  return s.testPayments >= 15 && s.distinctCards >= 10 && (s.testDeclineRate >= 0.6 || s.testBlocked >= 10);
}

// Results of the OTP experiment at one shop since it started.
//   fraudPassed: test payments that went through (stolen cards confirmed working)
//   honestLost:  real-sized payments blocked only because of OTP (customers who gave up)
export function experimentResults(payments, shopId, startedAt) {
  const arms = { otp: emptyArm(), control: emptyArm() };
  for (const p of payments) {
    if (p.shopId !== shopId || p.at < startedAt || !p.experimentArm) continue;
    const arm = arms[p.experimentArm];
    if (isTestPayment(p)) {
      arm.attempts++;
      if (p.status === 'success' || p.status === 'refunded') arm.fraudPassed++;
    } else {
      arm.honestTotal++;
      if (p.reason === 'otp_required') arm.honestLostCount++;
    }
  }
  for (const a of Object.values(arms)) a.honestLost = a.honestTotal ? a.honestLostCount / a.honestTotal : 0;
  return arms;
}

// OTP wins if it lets through fewer stolen cards and costs at most a little honest traffic.
export function otpWins({ otp, control }) {
  const rate = (a) => (a.attempts ? a.fraudPassed / a.attempts : 0);
  const fewerFraud = otp.attempts >= 5 && control.attempts >= 5 && rate(otp) < rate(control);
  const smallCost = otp.honestLostCount <= 1 || otp.honestLost <= 0.1;
  return fewerFraud && smallCost;
}

function emptyArm() {
  return { attempts: 0, fraudPassed: 0, honestTotal: 0, honestLostCount: 0, honestLost: 0 };
}

function mostCommonShare(values) {
  if (!values.length) return 0;
  const counts = {};
  for (const v of values) counts[v] = (counts[v] || 0) + 1;
  return Math.max(...Object.values(counts)) / values.length;
}
