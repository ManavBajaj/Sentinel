// The fraudster: a card-testing bot. Fires ₹1 payments with stolen card numbers
// (a fresh card every time, all from the same leaked batch) to learn which cards still work.
// It cannot pass OTP: the real card owners have the phones.
const STOLEN_BATCH_BIN = '453201';

const stolenCard = () => ({ number: STOLEN_BATCH_BIN + String(Math.random()).slice(2, 12).padEnd(10, '7'), country: 'IN' });

export function createAttacker(baseUrl, { shopId = 'shop_chai', perTick = 3, everyMs = 700 } = {}) {
  let timer = null;
  const counts = { sent: 0, success: 0, failed: 0, blocked: 0 };

  async function fire() {
    const res = await fetch(`${baseUrl}/api/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shopId, amount: 1, card: stolenCard(), otpPassed: false }),
    }).catch(() => null);
    const p = res && (await res.json().catch(() => null));
    counts.sent++;
    if (p?.status) counts[p.status] = (counts[p.status] || 0) + 1;
  }

  return {
    counts,
    isOn: () => timer !== null,
    start() {
      if (timer) return;
      timer = setInterval(() => { for (let i = 0; i < perTick; i++) fire(); }, everyMs);
    },
    stop() {
      clearInterval(timer);
      timer = null;
    },
  };
}
