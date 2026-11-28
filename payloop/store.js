// Keeps recent payments in memory (no database needed for the demo).
// Card numbers are never stored in full: only the first 6 digits (BIN) and last 4.
import fs from 'node:fs';
import { createHash } from 'node:crypto';

const shops = JSON.parse(fs.readFileSync(new URL('./data/shops.json', import.meta.url), 'utf8'));

const MAX_PAYMENTS = 3000;
const HOUR = 60 * 60 * 1000;
const payments = [];          // newest last
const tries = new Map();      // "shopId:cardHash" -> [timestamps]

export const cardHash = (number) => createHash('sha256').update(number.replace(/\s/g, '')).digest('hex').slice(0, 16);

export const store = {
  shops: () => shops,
  shop: (id) => shops.find((s) => s.id === id),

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
