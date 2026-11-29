// Feature 1: each shop's defence level dial (0–3). Each level is a bundle of rules stored in Flagsmith
// (defence_rules). Clicking the dial changes the shop's defence_level override in Flagsmith.
import { esc } from '../lib/format.js';

export function renderDefenceLevels(state) {
  const head = `
    <div class="card-head">
      <div><span class="flag-key">defence_level · defence_rules</span><h2>Defence levels</h2>
        <p>One dial per shop. Each level switches on a bundle of rules from Flagsmith.</p></div>
    </div>`;
  if (!state.levels.length) return `${head}<p class="dim">Loading levels from Flagsmith…</p>`;

  const rows = state.shops.map((shop) => {
    const level = state.levels.find((l) => l.level === shop.level) || state.levels[0];
    const buttons = state.levels
      .map((l) => `<button class="${l.level === shop.level ? 'on' : ''}" data-level="${l.level}"
          data-action="set-level" data-shop="${esc(shop.id)}" title="${esc(l.rules.join(', '))}">${l.level} · ${esc(l.name)}</button>`)
      .join('');
    return `
      <div class="shop-level">
        <div><div class="name">${esc(shop.name)}</div><div class="dim">${esc(shop.city)}</div>${shop.rules?.hold_payouts ? '<span class="pill pill-warn" style="margin-top:6px">Payouts on hold</span>' : ''}</div>
        <div class="dial">${buttons}</div>
        <div class="level-rules">${level.rules.map((r) => `<span class="pill pill-outline">${esc(r)}</span>`).join('')}</div>
      </div>`;
  });
  return `${head}<div class="shop-levels">${rows.join('')}</div>`;
}
