// Everything PayLoop's server asks Flagsmith lives here.
import { Flagsmith } from 'flagsmith-nodejs';
import { config } from './config.js';

// Server SDK, remote evaluation: asks the Flagsmith API (we add our own short cache below).
const flagsmith = new Flagsmith({
  environmentKey: config.flagsmith.serverKey,
  apiUrl: config.flagsmith.apiUrl,
});

const cache = new Map(); // shopId -> { at, value }

// This shop's defence level and the rules for that level, e.g.
// { level: 2, rules: { name: 'Under attack', otp: 'always', min_amount: 10, ... } }
export async function getShopDefence(shopId) {
  const hit = cache.get(shopId);
  if (hit && Date.now() - hit.at < config.defenceCacheMs) return hit.value;

  const flags = await flagsmith.getIdentityFlags(shopId);
  const level = Number(flags.getFeatureValue('defence_level')) || 0;
  const allRules = JSON.parse(flags.getFeatureValue('defence_rules') || '{}');
  const value = { level, rules: allRules[level] ?? allRules[0] };

  cache.set(shopId, { at: Date.now(), value });
  return value;
}
