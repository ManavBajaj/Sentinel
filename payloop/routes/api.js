// PayLoop's JSON API.
//   POST /api/payments              take a payment (applies the shop's Flagsmith defence rules)
//   GET  /api/payments?since=ms     recent payments + ones refunded since then
//   POST /api/payments/:id/refund   give the money back
//   POST /api/shops/:id/payouts     pay a shop out (refused while payouts are held)
//   GET  /api/shops                 shops with their current defence level
import { Router } from 'express';
import { store, cardHash } from '../store.js';
import { getShopDefence, experimentArm } from '../flags.js';
import { checkRules, REASONS } from '../rules.js';
import { authorize } from '../bank.js';

export const api = Router();

api.get('/health', (_req, res) => res.json({ ok: true }));

api.get('/shops', async (_req, res) => {
  try {
    const shops = await Promise.all(store.shops().map(async (s) => ({ ...s, ...(await getShopDefence(s.id)) })));
    res.json(shops);
  } catch (e) {
    res.status(502).json({ error: 'Defence settings are not available right now' });
  }
});

// Pay a shop out (send its money to the bank). Refused while its defence level holds payouts.
api.post('/shops/:id/payouts', async (req, res) => {
  const shop = store.shop(req.params.id);
  if (!shop) return res.status(404).json({ error: 'No such shop' });
  try {
    const { level, rules } = await getShopDefence(shop.id);
    if (rules.hold_payouts) {
      return res.status(423).json({ shopId: shop.id, status: 'held', level, reason: `Payouts on hold: ${shop.name} is in ${rules.name.toLowerCase()} until a human reviews it` });
    }
    res.json({ shopId: shop.id, status: 'scheduled', level, reason: 'Payout sent to the bank' });
  } catch (e) {
    res.status(502).json({ error: 'Defence settings are not available right now' });
  }
});

api.get('/payments', (req, res) => {
  const since = Number(req.query.since) || 0;
  res.json({
    now: Date.now(),
    payments: store.paymentsSince(since, Number(req.query.limit) || 1000),
    updated: store.updatedSince(since),
  });
});

api.post('/payments/:id/refund', (req, res) => {
  const p = store.refund(req.params.id);
  if (!p) return res.status(400).json({ error: 'Not a successful payment' });
  res.json(p);
});

api.post('/payments', async (req, res) => {
  const { shopId, amount, card, customer = 'Unknown', otpPassed = false } = req.body || {};
  const shop = store.shop(shopId);
  if (!shop) return res.status(404).json({ error: 'No such shop' });
  if (!(amount > 0) || !card?.number) return res.status(400).json({ error: 'amount and card.number are required' });

  const number = card.number.replace(/\s/g, '');
  const hash = cardHash(number);

  let defence, arm;
  try {
    defence = await getShopDefence(shop.id);
    // Sentinel's experiment only runs at shops it is watching (level 1 and up).
    arm = defence.level >= 1 ? await experimentArm(hash) : null;
  } catch (e) {
    return res.status(502).json({ error: 'Defence settings are not available right now' });
  }

  // 1. Defence rules from Flagsmith  2. the (pretend) bank
  const blockedBy = checkRules({ amount, card, otpPassed }, defence.rules, {
    shopCountry: shop.country,
    triesThisHour: store.triesThisHour(shop.id, hash),
    experimentOtp: arm === 'otp',
    knownCustomer: store.isKnownCard(shop.id, hash),
  });
  let status, reason;
  if (blockedBy) { status = 'blocked'; reason = blockedBy; }
  else if (authorize(number)) { status = 'success'; reason = null; }
  else { status = 'failed'; reason = 'card_declined'; }

  // Only unsuccessful tries count towards the "failed tries per card" limit.
  if (status !== 'success') store.recordTry(shop.id, hash);
  else store.rememberCard(shop.id, hash); // a successful card becomes a known customer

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
    experimentArm: arm,
  });
  res.status(status === 'success' ? 201 : 402).json(payment);
});
