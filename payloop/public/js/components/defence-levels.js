// Feature 1: each shop's defence level dial (0–3). Each level is a bundle of rules stored in Flagsmith.
import { esc } from '../lib/format.js';

export function renderDefenceLevels(state) {
  const rows = state.shops.map((shop) => {
    const level = state.levels[shop.level];
    const buttons = state.levels
      .map((l) => `<button class="${l.level === shop.level ? 'on' : ''}" data-level="${l.level}"
          data-action="set-level" data-shop="${shop.id}" title="${esc(l.rules.join(', '))}">${l.level} · ${esc(l.name)}</button>`)
      .join('');
    return `
      <div class="shop-level">
        <div><div class="name">${esc(shop.name)}</div><div class="dim">${esc(shop.city)}</div></div>
        <div class="dial">${buttons}</div>
        <div class="level-rules">${level.rules.map((r) => `<span class="pill pill-outline">${esc(r)}</span>`).join('')}</div>
      </div>`;
  });

  return `
    <div class="card-head">
      <div><span class="flag-key">defence_level</span><h2>Defence levels</h2>
        <p>One dial per shop. Each level switches on a bundle of rules from Flagsmith.</p></div>
    </div>
    <div class="shop-levels">${rows.join('')}</div>`;
}
