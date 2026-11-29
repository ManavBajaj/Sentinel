// Everything PayLoop's server asks Flagsmith lives here.
import { Flagsmith } from 'flagsmith-nodejs';
import { config } from './config.js';

// The SDK logs every failed background refresh. On a busy laptop that floods the terminal,
// so print at most one line every 30 seconds (it keeps using the last good settings meanwhile).
let lastLog = 0;
const quietLogger = {
  error: (obj, msg) => {
    if (Date.now() - lastLog < 30000) return;
    lastLog = Date.now();
    console.warn(`[flagsmith] ${msg || 'error'}: ${obj?.err?.message || obj?.message || obj}`);
  },
  warn: () => {},
  info: () => {},
  debug: () => {},
};

// 1) Remote evaluation: asks the Flagsmith API (with our own short cache below).
//    Used for per-shop defence levels.
const flagsmith = new Flagsmith({
  environmentKey: config.flagsmith.serverKey,
  apiUrl: config.flagsmith.apiUrl,
  logger: quietLogger,
});

// 2) Local evaluation: downloads the flag settings every 2 seconds and works out
//    percentage splits on this server. No network call per payment, which matters
//    when an attack sends hundreds of payments a minute.
const localFlags = new Flagsmith({
  environmentKey: config.flagsmith.serverKey,
  apiUrl: config.flagsmith.apiUrl,
  enableLocalEvaluation: true,
  environmentRefreshIntervalSeconds: 2,
  requestTimeoutSeconds: 15,
  logger: quietLogger,
});

const cache = new Map();      // shopId -> { at, value }
const refreshing = new Map(); // shopId -> promise of a fetch already on its way

async function fetchShopDefence(shopId) {
  const flags = await flagsmith.getIdentityFlags(shopId);
  const level = Number(flags.getFeatureValue('defence_level')) || 0;
  const allRules = JSON.parse(flags.getFeatureValue('defence_rules') || '{}');
  const value = { level, rules: allRules[level] ?? allRules[0] };
  cache.set(shopId, { at: Date.now(), value });
  return value;
}

// Start one fetch per shop at a time (so a slow Flagsmith isn't flooded with requests).
function refresh(shopId) {
  if (!refreshing.has(shopId)) {
    refreshing.set(shopId, fetchShopDefence(shopId).finally(() => refreshing.delete(shopId)));
  }
  return refreshing.get(shopId);
}

// This shop's defence level and the rules for that level, e.g.
// { level: 2, rules: { name: 'Under attack', otp: 'always', min_amount: 10, ... } }
// Fresh (under 2s old): use it. Older: use it anyway and fetch a new one in the background,
// so payments never wait for a slow Flagsmith. Only the very first payment per shop waits.
export async function getShopDefence(shopId) {
  const hit = cache.get(shopId);
  if (!hit) return refresh(shopId);
  if (Date.now() - hit.at >= config.defenceCacheMs) refresh(shopId).catch(() => {}); // keep last good rules on error
  return hit.value;
}

// Which group of Sentinel's OTP experiment this card is in: 'otp', 'control',
// or null when no experiment is running. Flagsmith splits by identity, and we use
// the card (hashed) as the identity, so the same card always lands in the same group.
export async function experimentArm(cardHash) {
  const flags = await localFlags.getIdentityFlags(`card_${cardHash}`);
  if (!flags.isFeatureEnabled('otp_experiment')) return null;
  return flags.getFeatureValue('otp_experiment') === 'otp' ? 'otp' : 'control';
}

// Forget cached levels (after a demo reset).
export function clearDefenceCache() {
  cache.clear();
}
