// Keeps recent payments in memory (no database needed for the demo).
// Card numbers are never stored in full: only the first 6 digits (BIN) and last 4.
import fs from 'node:fs';
import { createHash } from 'node:crypto';

const shops = JSON.parse(fs.readFileSync(new URL('./data/shops.json', import.meta.url), 'utf8'));

const MAX_PAYMENTS = 3000;
const HOUR = 60 * 60 * 1000;
const payments = [];          // newest last
const tries = new Map();      // "shopId:cardHash" -> [timestamps]
const knownCards = new Set(); // "shopId:cardHash" of cards that paid successfully at that shop

export const cardHash = (number) => createHash('sha256').update(number.replace(/\s/g, '')).digest('hex').slice(0, 16);

// The shops' past customers: every simulated customer has paid at every shop before.
const customers = JSON.parse(fs.readFileSync(new URL('./data/customers.json', import.meta.url), 'utf8'));
function rememberPastCustomers() {
  for (const s of shops) for (const c of customers) knownCards.add(`${s.id}:${cardHash(c.card)}`);
}
rememberPastCustomers();

export const store = {
  shops: () => shops,
  shop: (id) => shops.find((s) => s.id === id),

  // Has this card paid successfully at this shop before? (Used by lockdown.)
  isKnownCard: (shopId, hash) => knownCards.has(`${shopId}:${hash}`),
  rememberCard: (shopId, hash) => knownCards.add(`${shopId}:${hash}`),

  // How many times this card tried at this shop in the last hour (before this attempt).
  triesThisHour(shopId, hash) {
    const now = Date.now();
    const list = (tries.get(`${shopId}:${hash}`) || []).filter((t) => now - t < HOUR);
    tries.set(`${shopId}:${hash}`, list);
    return list.length;
  },

  recordTry(shopId, hash) {
    const key = `${shopId}:${hash}`;
    tries.set(key, [...(tries.get(key) || []), Date.now()]);
  },

  addPayment(payment) {
    payments.push(payment);
    if (payments.length > MAX_PAYMENTS) payments.splice(0, payments.length - MAX_PAYMENTS);
    return payment;
  },

  // Give the money back. Only successful payments can be refunded.
  refund(id) {
    const p = payments.find((x) => x.id === id);
    if (!p || p.status !== 'success') return null;
    p.status = 'refunded';
    p.refundedAt = Date.now();
    p.updatedAt = Date.now();
    return p;
  },

  clear() {
    payments.length = 0;
    tries.clear();
    knownCards.clear();
    rememberPastCustomers();
  },

  // Payments that changed after `since` (refunds), so the dashboard can update them.
  updatedSince(since = 0) {
    return payments.filter((p) => p.updatedAt && p.updatedAt > since);
  },

  // Payments newer than `since` (ms timestamp), newest first.
  paymentsSince(since = 0, limit = 500) {
    const out = [];
    for (let i = payments.length - 1; i >= 0 && out.length < limit; i--) {
      if (payments[i].at <= since) break;
      out.push(payments[i]);
    }
    return out;
  },
};
