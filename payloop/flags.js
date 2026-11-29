// Everything PayLoop's server asks Flagsmith lives here.
// Both questions are answered from the shared in-memory copy of the flags
// (shared/flagsmith-client.js), so a payment never waits for the network.
import { flagsmith } from '../shared/flagsmith-client.js';

// This shop's defence level and the rules for that level, e.g.
// { level: 2, rules: { name: 'Under attack', otp: 'always', min_amount: 10, ... } }
// Each shop is a Flagsmith identity; its level is an identity override of defence_level.
export async function getShopDefence(shopId) {
  const flags = await flagsmith.getIdentityFlags(shopId);
  const level = Number(flags.getFeatureValue('defence_level')) || 0;
  const allRules = JSON.parse(flags.getFeatureValue('defence_rules') || '{}');
  return { level, rules: allRules[level] ?? allRules[0] };
}

// Which group of Sentinel's OTP experiment this card is in: 'otp', 'control',
// or null when no experiment is running. Flagsmith splits by identity, and we use
// the card (hashed) as the identity, so the same card always lands in the same group.
export async function experimentArm(cardHash) {
  const flags = await flagsmith.getIdentityFlags(`card_${cardHash}`);
  if (!flags.isFeatureEnabled('otp_experiment')) return null;
  return flags.getFeatureValue('otp_experiment') === 'otp' ? 'otp' : 'control';
}

// Nothing to clear any more (kept so the demo reset code stays simple).
export function clearDefenceCache() {}
