// Everything PayLoop's server asks Flagsmith lives here.
import { Flagsmith } from 'flagsmith-nodejs';
import { config } from './config.js';
import { db } from './db.js';

// Server SDK in remote evaluation mode: every call asks the Flagsmith API (no cache).
const flagsmith = new Flagsmith({
  environmentKey: config.flagsmith.serverKey,
  apiUrl: config.flagsmith.apiUrl,
});

// PayLoop's risk system is the source of truth. Push each shop's risk_tier into Flagsmith.
export async function syncRiskTraits() {
  for (const shop of db.shops()) {
    await flagsmith.getIdentityFlags(shop.id, { risk_tier: shop.risk_tier });
  }
}

// How many days to hold this shop's money before paying out.
export async function getHoldDays(shop) {
  if (config.mode === 'vulnerable') {
    // VULNERABLE: no traits sent, so Flagsmith uses whatever it has stored for this shop,
    // including values a browser may have written with the public client key.
    const flags = await flagsmith.getIdentityFlags(shop.id);
    return { holdDays: Number(flags.getFeatureValue('settlement_hold_days')), riskTierUsed: 'stored in Flagsmith' };
  }
  // FIXED: send PayLoop's own risk tier, so the segment is evaluated on trusted data.
  const flags = await flagsmith.getIdentityFlags(shop.id, { risk_tier: shop.risk_tier });
  return { holdDays: Number(flags.getFeatureValue('settlement_hold_days')), riskTierUsed: shop.risk_tier };
}
