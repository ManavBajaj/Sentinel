// Tiny JSON-file "database" for the PayLoop demo.
// shops.json is the seed (PayLoop's own records); state.runtime.json holds live balances and payouts.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');
const SEED = path.join(dir, 'shops.json');
const STATE = path.join(dir, 'state.runtime.json');

function fresh() {
  const shops = JSON.parse(fs.readFileSync(SEED, 'utf8'));
  return { shops, payouts: [] };
}

function load() {
  if (!fs.existsSync(STATE)) save(fresh());
  return JSON.parse(fs.readFileSync(STATE, 'utf8'));
}

function save(state) {
  fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
}

export const db = {
  shops: () => load().shops,
  shop: (id) => load().shops.find((s) => s.id === id),
  payouts: (shopId) => load().payouts.filter((p) => p.shopId === shopId),
  addPayout(payout, newBalance) {
    const state = load();
    state.payouts.push(payout);
    state.shops.find((s) => s.id === payout.shopId).balance = newBalance;
    save(state);
  },
  reset: () => save(fresh()),
};
