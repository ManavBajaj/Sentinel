// The four key numbers under the hero. "Money protected" is the one gold number.
import { rupees, percent } from '../lib/format.js';

export function renderKpis(state) {
  const lastMinute = state.payments.filter((p) => state.now - p.at < 60000);
  const failed = lastMinute.filter((p) => p.status === 'failed').length;
  const failRate = lastMinute.length ? failed / lastMinute.length : 0;

  return `
    <div class="kpi glass">
      <span class="eyebrow">Payments / min</span>
      <div class="kpi-value num">${lastMinute.length}</div>
      <div class="kpi-sub">Across ${state.shops.length} shops</div>
    </div>
    <div class="kpi glass">
      <span class="eyebrow">Failure rate</span>
      <div class="kpi-value num ${failRate > 0.3 ? 'bad' : ''}">${percent(failRate)}</div>
      <div class="kpi-sub">Normal is under 5%</div>
    </div>
    <div class="kpi glass">
      <span class="eyebrow">Stolen cards stopped</span>
      <div class="kpi-value num">${state.stats.blocked}</div>
      <div class="kpi-sub">Test payments blocked by defences</div>
    </div>
    <div class="kpi glass important">
      <span class="eyebrow">Money protected</span>
      <div class="kpi-value num">${rupees(state.stats.protected)}</div>
      <div class="kpi-sub">Est. chargeback fees avoided</div>
    </div>`;
}
