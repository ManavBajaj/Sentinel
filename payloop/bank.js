// A pretend bank. All money is fake.
// Real customers' cards (data/customers.json) almost always work.
// Any other card number is treated like one from a stolen list: about 1 in 7 still works.
import fs from 'node:fs';
import { createHash } from 'node:crypto';

const customers = JSON.parse(fs.readFileSync(new URL('./data/customers.json', import.meta.url), 'utf8'));
const KNOWN_CARDS = new Set(customers.map((c) => c.card.replace(/\s/g, '')));

// Same card number always gives the same answer (a dead card stays dead).
function hashPercent(text) {
  return createHash('sha256').update(text).digest()[0] % 100;
}

export function authorize(cardNumber) {
  const number = cardNumber.replace(/\s/g, '');
  if (KNOWN_CARDS.has(number)) return Math.random() > 0.03; // ~3% of real payments fail (insufficient funds etc.)
  return hashPercent(number) < 14;
}
