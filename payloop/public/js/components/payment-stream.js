// Live list of payments as they arrive. New rows slide in.
import { rupees, esc, clock } from '../lib/format.js';

const seen = new Set();

export function renderPaymentStream(state) {
  const rows = state.payments.slice(0, 22).map((p) => {
    const isNew = !seen.has(p.id);
    seen.add(p.id);
    return `
      <div class="pay-row ${p.attack ? 'attack' : ''} ${isNew ? 'is-new' : ''}">
        <span class="dot ${p.status}"></span>
        <span class="who"><b>${esc(p.shopName)}</b><span class="dim">${esc(p.customer)} · •••• ${p.card} · ${clock(p.at)}</span></span>
        <span class="amt"><b>${rupees(p.amount)}</b><span class="dim">${p.status}</span></span>
      </div>`;
  });

  return `
    <div class="card-head">
      <div><h2>Payments</h2><p>Every payment PayLoop handles, as it happens.</p></div>
      ${state.attack.on ? '<span class="pill pill-bad">Attack traffic</span>' : '<span class="pill pill-ok">Normal</span>'}
    </div>
    <div class="stream">${rows.join('') || '<p class="dim">Waiting for payments…</p>'}</div>`;
}
