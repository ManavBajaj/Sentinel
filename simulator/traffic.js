// Honest customers paying at the three shops, about one payment every 1.3 seconds.
// They use their real cards and can complete OTP when asked (97% of the time).
import fs from 'node:fs';

const customers = JSON.parse(fs.readFileSync(new URL('../payloop/data/customers.json', import.meta.url), 'utf8'));
const SHOPS = ['shop_chai', 'shop_gadgets', 'shop_books'];
const AMOUNTS = [90, 120, 240, 320, 460, 799, 1180, 1499, 2250, 3400];
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

export function startHonestTraffic(baseUrl, everyMs = 1300) {
  const timer = setInterval(() => {
    const c = pick(customers);
    fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopId: pick(SHOPS),
        amount: pick(AMOUNTS),
        customer: c.name,
        card: { number: c.card, country: c.country },
        otpPassed: Math.random() > 0.03,
      }),
    }).catch(() => {}); // PayLoop restarting: just skip this one
  }, everyMs);
  return () => clearInterval(timer);
}
