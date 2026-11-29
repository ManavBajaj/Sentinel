// Check per-shop defence levels in Flagsmith:
//   each shop has exactly ONE defence_level override, changing it works,
//   other shops are not affected, and the shared SDK copy sees the change.
import 'dotenv/config';
import { list, prepareShops, setShopLevel } from '../shared/flagsmith-admin.js';
import { flagsmith } from '../shared/flagsmith-client.js';

const ENV = process.env.FLAGSMITH_CLIENT_KEY;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (label, ok, got) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(44)} -> ${got}`); };

async function overrideCount(shopId) {
  const feature = (await list('projects/1/features/?page_size=999')).find((f) => f.name === 'defence_level');
  const identity = (await list(`environments/${ENV}/identities/?q=${shopId}`)).find((i) => i.identifier === shopId);
  return (await list(`environments/${ENV}/identities/${identity.id}/featurestates/`)).filter((s) => s.feature === feature.id).length;
}
async function sdkLevel(shopId) {
  await flagsmith.updateEnvironment();
  return Number((await flagsmith.getIdentityFlags(shopId)).getFeatureValue('defence_level'));
}

async function main() {
  await prepareShops(['shop_chai', 'shop_books']);
  check('Chai Corner has exactly one override', (await overrideCount('shop_chai')) === 1, await overrideCount('shop_chai'));

  // Many changes at once, like a slow retry plus a click: must still end with ONE override.
  await Promise.all([setShopLevel('shop_chai', 1), setShopLevel('shop_chai', 2), setShopLevel('shop_chai', 2)]);
  check('After 3 changes at once: still one override', (await overrideCount('shop_chai')) === 1, await overrideCount('shop_chai'));
  check('Chai Corner is at level 2', (await sdkLevel('shop_chai')) === 2, await sdkLevel('shop_chai'));
  check('Inkwell Books unaffected (level 0)', (await sdkLevel('shop_books')) === 0, await sdkLevel('shop_books'));

  await setShopLevel('shop_chai', 0);
  check('Back to level 0', (await sdkLevel('shop_chai')) === 0, await sdkLevel('shop_chai'));

  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks PASSED: per-shop defence levels work.');
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error('Error:', e.message); process.exit(1); });
