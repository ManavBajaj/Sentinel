// Step 2 check: does PayLoop apply the Flagsmith defence rules to real payments?
// Needs PayLoop running (npm run dev) and Flagsmith up.
import 'dotenv/config';
import { setShopLevel } from '../shared/flagsmith-admin.js';

const PAYLOOP = `http://localhost:${process.env.PAYLOOP_PORT || 3000}`;
const HONEST = { number: '4718 2210 0043 1187', country: 'IN' }; // R. Sharma, a real customer
const STOLEN = () => ({ number: `4532${String(Math.random()).slice(2, 14)}`, country: 'IN' }); // fresh stolen card
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pay(body) {
  const res = await fetch(`${PAYLOOP}/api/payments`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shopId: 'shop_chai', ...body }) });
  return res.json();
}

let failures = 0;
async function expect(label, body, check, wanted) {
  const p = await pay(body);
  const ok = check(p);
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(44)} -> ${p.status}${p.reason ? ` (${p.reason})` : ''}, level ${p.defenceLevel}   [wanted: ${wanted}]`);
}

async function main() {
  console.log('Level 0 (normal):');
  await expect('₹1, stolen card, no OTP', { amount: 1, card: STOLEN() }, (p) => p.status !== 'blocked', 'goes to bank');
  await expect('₹240, real customer, OTP done', { amount: 240, card: HONEST, otpPassed: true, customer: 'R. Sharma' }, (p) => p.status !== 'blocked', 'goes to bank');

  console.log('\nSetting Chai Corner to Level 2 in Flagsmith...');
  await setShopLevel('shop_chai', 2);
  await sleep(2500); // PayLoop re-reads Flagsmith every 2 seconds

  console.log('Level 2 (under attack):');
  const reused = STOLEN();
  await expect('₹1, stolen card', { amount: 1, card: STOLEN() }, (p) => p.reason === 'below_min_amount', 'blocked: below minimum');
  await expect('₹500, stolen card, no OTP', { amount: 500, card: reused }, (p) => p.reason === 'otp_required', 'blocked: OTP');
  await expect('₹500, same stolen card again', { amount: 500, card: reused, otpPassed: true }, (p) => p.reason === 'too_many_tries', 'blocked: too many tries');
  await expect('₹500, foreign card', { amount: 500, card: { number: '4916338506082832', country: 'US' }, otpPassed: true }, (p) => p.reason === 'foreign_card', 'blocked: foreign');
  await expect('₹500, real customer, OTP done', { amount: 500, card: { number: '5326 7710 2290 4421', country: 'IN' }, otpPassed: true, customer: 'A. Iyer' }, (p) => p.status !== 'blocked', 'goes to bank');

  console.log('\nPutting Chai Corner back to Level 0.');
  await setShopLevel('shop_chai', 0);

  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks PASSED: PayLoop applies Flagsmith defence rules.');
  process.exit(failures ? 1 : 0);
}

main().catch(async (e) => {
  console.error('Error:', e.message);
  await setShopLevel('shop_chai', 0).catch(() => {});
  process.exit(1);
});
