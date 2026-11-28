// PayLoop's JSON API.
//   POST /api/payments      take a payment (applies the shop's Flagsmith defence rules)
//   GET  /api/payments      recent payments (for the dashboard and Sentinel)
//   GET  /api/shops         shops with their current defence level
import { Router } from 'express';
import { store, cardHash } from '../store.js';
import { getShopDefence } from '../flags.js';
import { checkRules, REASONS } from '../rules.js';
import { authorize } from '../bank.js';

export const api = Router();

api.get('/health', (_req, res) => res.json({ ok: true }));

api.get('/shops', async (_req, res) => {
  try {
    const shops = await Promise.all(store.shops().map(async (s) => ({ ...s, ...(await getShopDefence(s.id)) })));
    res.json(shops);
  } catch (e) {
    res.status(502).json({ error: `Flagsmith error: ${e.message}` });
  }
});

api.get('/payments', (req, res) => {
  res.json(store.paymentsSince(Number(req.query.since) || 0, Number(req.query.limit) || 500));
});

api.post('/payments', async (req, res) => {
  const { shopId, amount, card, customer = 'Unknown', otpPassed = false } = req.body || {};
  const shop = store.shop(shopId);
  if (!shop) return res.status(404).json({ error: 'No such shop' });
  if (!(amount > 0) || !card?.number) return res.status(400).json({ error: 'amount and card.number are required' });

  let defence;
  try {
    defence = await getShopDefence(shop.id);
  } catch (e) {
    return res.status(502).json({ error: `Flagsmith error: ${e.message}` });
  }

  // 1. Defence rules from Flagsmith  2. the (pretend) bank
  const number = card.number.replace(/\s/g, '');
  const hash = cardHash(number);
  const blockedBy = checkRules({ amount, card, otpPassed }, defence.rules, shop.country, store.triesThisHour(shop.id, hash));
  store.recordTry(shop.id, hash);

  let status, reason;
  if (blockedBy) { status = 'blocked'; reason = blockedBy; }
  else if (authorize(number)) { status = 'success'; reason = null; }
  else { status = 'failed'; reason = 'card_declined'; }

  const payment = store.addPayment({
    id: `pay_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    at: Date.now(),
    shopId: shop.id,
    shopName: shop.name,
    customer,
    amount,
    card: { bin: number.slice(0, 6), last4: number.slice(-4), country: card.country || shop.country, hash },
    status,
    reason,
    reasonText: reason ? REASONS[reason] : null,
    defenceLevel: defence.level,
  });
  res.status(status === 'success' ? 201 : 402).json(payment);
});
