// Check lockdown (level 3): only known customers can pay, and payouts are held.
// Needs PayLoop running (npm run dev). Uses Inkwell Books so it doesn't disturb the demo shop.
import 'dotenv/config';
import { setShopLevel } from '../shared/flagsmith-admin.js';

const PAYLOOP = `http://localhost:${process.env.PAYLOOP_PORT || 3000}`;
const SHOP = 'shop_books';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = (path, body) => fetch(PAYLOOP + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then((r) => r.json());
const pay = (body) => post('/api/payments', { shopId: SHOP, ...body });

let failures = 0;
function check(label, ok, got) {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(46)} -> ${got}`);
}

// Wait until PayLoop has picked up the new level (it re-reads Flagsmith every couple of seconds).
async function waitForLevel(level) {
  for (let i = 0; i < 20; i++) {
    const p = await pay({ amount: 100, card: { number: '4718 2210 0043 1187', country: 'IN' }, otpPassed: true, customer: 'R. Sharma' });
    if (p.defenceLevel === level) return;
    await sleep(1500);
  }
  throw new Error(`PayLoop never saw level ${level}`);
}

async function main() {
  console.log('Setting Inkwell Books to level 3 (lockdown) in Flagsmith...');
  await setShopLevel(SHOP, 3);
  await waitForLevel(3);

  const known = await pay({ amount: 500, card: { number: '5326 7710 2290 4421', country: 'IN' }, otpPassed: true, customer: 'A. Iyer' });
  check('Known customer, ₹500, OTP done', known.status !== 'blocked', `${known.status}${known.reason ? ` (${known.reason})` : ''}`);

  const fresh = await pay({ amount: 500, card: { number: `4532${String(Math.random()).slice(2, 14)}`, country: 'IN' }, otpPassed: true });
  check('New card, ₹500, even with OTP', fresh.reason === 'unknown_card', `${fresh.status}${fresh.reason ? ` (${fresh.reason})` : ''}`);

  const held = await post(`/api/shops/${SHOP}/payouts`);
  check('Payout during lockdown', held.status === 'held', `${held.status}: ${held.reason}`);

  console.log('\nPutting Inkwell Books back to level 0...');
  await setShopLevel(SHOP, 0);
  await waitForLevel(0);
  const sent = await post(`/api/shops/${SHOP}/payouts`);
  check('Payout after lockdown', sent.status === 'scheduled', `${sent.status}: ${sent.reason}`);

  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks PASSED: lockdown works.');
  process.exit(failures ? 1 : 0);
}

main().catch(async (e) => {
  console.error('Error:', e.message);
  await setShopLevel(SHOP, 0).catch(() => {});
  process.exit(1);
});
