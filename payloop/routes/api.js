// JSON API used by the PayLoop frontend (and later by the FlagBreach scanner).
import { Router } from 'express';
import { config } from '../config.js';
import { db } from '../db.js';
import { getHoldDays, syncRiskTraits } from '../flags.js';

export const api = Router();

// Load the shop named in the URL, or answer 404.
function findShop(req, res, next) {
  const shop = db.shop(req.params.id);
  if (!shop) return res.status(404).json({ error: 'No such shop' });
  req.shop = shop;
  next();
}

api.get('/health', (_req, res) => res.json({ ok: true, mode: config.mode }));

// Public settings the browser needs (the client key is public by design).
api.get('/config', (_req, res) =>
  res.json({ mode: config.mode, flagsmith: { apiUrl: config.flagsmith.apiUrl, clientKey: config.flagsmith.clientKey } }),
);

api.get('/shops', (_req, res) =>
  res.json(db.shops().map(({ id, name, category, note }) => ({ id, name, category, note }))),
);

api.get('/shops/:id', findShop, (req, res) => {
  const { risk_tier, ...shop } = req.shop; // risk tier is internal, never sent to the browser
  res.json({ ...shop, payouts: db.payouts(shop.id) });
});

// What hold would apply right now (no money moves).
api.get('/shops/:id/hold', findShop, async (req, res) => {
  try {
    res.json({ shopId: req.shop.id, mode: config.mode, ...(await getHoldDays(req.shop)) });
  } catch (e) {
    res.status(502).json({ error: `Flagsmith error: ${e.message}` });
  }
});

api.post('/shops/:id/payout', findShop, async (req, res) => {
  const shop = req.shop;
  if (shop.balance <= 0) return res.status(400).json({ error: 'Nothing to pay out' });
  try {
    const { holdDays, riskTierUsed } = await getHoldDays(shop);
    const payout = {
      id: `po_${Date.now()}`,
      shopId: shop.id,
      amount: shop.balance,
      holdDays,
      status: holdDays === 0 ? 'paid_instantly' : 'held',
      releaseAt: new Date(Date.now() + holdDays * 86400000).toISOString(),
      mode: config.mode,
      riskTierUsed,
      createdAt: new Date().toISOString(),
    };
    db.addPayout(payout, 0);
    res.json(payout);
  } catch (e) {
    res.status(502).json({ error: `Flagsmith error: ${e.message}` });
  }
});

// Demo helper: restore balances and re-push the true risk tiers.
api.post('/admin/reset', async (_req, res) => {
  db.reset();
  await syncRiskTraits();
  res.json({ ok: true });
});
