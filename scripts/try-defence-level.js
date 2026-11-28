// Step 1 check: can we give ONE shop its own defence level in Flagsmith,
// and does PayLoop's server SDK see it?
//   1. read Chai Corner's level (expect 0)
//   2. set an identity override: Chai Corner -> 2   (Admin API, like Sentinel will)
//   3. read again (expect 2), and check another shop is still 0
//   4. remove the override (back to 0)
import 'dotenv/config';
import { Flagsmith } from 'flagsmith-nodejs';
import { admin, list } from '../shared/flagsmith-admin.js';

const flagsmith = new Flagsmith({ environmentKey: process.env.FLAGSMITH_SERVER_KEY, apiUrl: process.env.FLAGSMITH_API_URL });
const ENV = process.env.FLAGSMITH_CLIENT_KEY; // the Admin API addresses an environment by this key

async function readLevel(shopId) {
  const flags = await flagsmith.getIdentityFlags(shopId);
  const level = Number(flags.getFeatureValue('defence_level'));
  const rules = JSON.parse(flags.getFeatureValue('defence_rules'))[level];
  return { level, rules };
}

async function main() {
  const show = async (label, shop) => {
    const { level, rules } = await readLevel(shop);
    console.log(`${label.padEnd(34)} ${shop}: level ${level} (${rules.name}, otp ${rules.otp})`);
    return level;
  };

  await show('1. Before:', 'shop_chai');
  await show('   Other shop:', 'shop_books'); // this also makes sure both identities exist in Flagsmith

  // Find the feature and the identity, then add the override.
  const feature = (await list('projects/1/features/?page_size=999')).find((f) => f.name === 'defence_level');
  const identity = (await list(`environments/${ENV}/identities/?q=shop_chai`)).find((i) => i.identifier === 'shop_chai');
  const existing = (await list(`environments/${ENV}/identities/${identity.id}/featurestates/`)).find((s) => s.feature === feature.id);
  const override = existing
    ? await admin('PATCH', `environments/${ENV}/identities/${identity.id}/featurestates/${existing.id}/`, { enabled: true, feature_state_value: 2 })
    : await admin('POST', `environments/${ENV}/identities/${identity.id}/featurestates/`, { feature: feature.id, enabled: true, feature_state_value: 2 });
  console.log('2. Override set via Admin API:     shop_chai -> 2');

  const after = await show('3. After:', 'shop_chai');
  const other = await show('   Other shop:', 'shop_books');

  await admin('DELETE', `environments/${ENV}/identities/${identity.id}/featurestates/${override.id}/`);
  const reset = await show('4. Override removed:', 'shop_chai');

  const ok = after === 2 && other === 0 && reset === 0;
  console.log(ok ? '\nPASS: per-shop defence levels work.' : '\nFAIL: values were not as expected.');
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error('Error:', e.message); process.exit(1); });
