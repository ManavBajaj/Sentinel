// Stacked bar chart: payments every 5 seconds over the last 3 minutes, split into
// succeeded / failed / blocked. Hover a bar to see its numbers.
import { clock } from '../lib/format.js';

const BUCKET_MS = 5000;
const BUCKETS = 36; // 36 × 5s = 3 minutes
const SERIES = [
  { key: 'success', label: 'Succeeded', css: 's-ok', color: 'var(--series-ok)' },
  { key: 'failed', label: 'Failed', css: 's-bad', color: 'var(--series-bad)' },
  { key: 'blocked', label: 'Blocked', css: 's-blocked', color: 'var(--series-blocked)' },
];

function bucketize(payments, now) {
  const end = Math.floor(now / BUCKET_MS) * BUCKET_MS + BUCKET_MS;
  const buckets = Array.from({ length: BUCKETS }, (_, i) => ({ start: end - (BUCKETS - i) * BUCKET_MS, success: 0, failed: 0, blocked: 0 }));
  for (const p of payments) {
    const i = BUCKETS - 1 - Math.floor((end - 1 - p.at) / BUCKET_MS);
    if (i >= 0 && i < BUCKETS) buckets[i][p.status]++;
  }
  return buckets;
}

// A nice round top for the y axis.
function niceMax(v) {
  if (v <= 5) return 5;
  const step = 10 ** Math.floor(Math.log10(v));
  return Math.ceil(v / step) * step;
}

// Rectangle with only the top corners rounded (the end of the bar away from the baseline).
function topRounded(x, y, w, h, r) {
  r = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

export function renderTrafficChart(state) {
  const buckets = bucketize(state.payments, state.now);
  const totals = Object.fromEntries(SERIES.map((s) => [s.key, buckets.reduce((n, b) => n + b[s.key], 0)]));
  const max = niceMax(Math.max(...buckets.map((b) => b.success + b.failed + b.blocked), 1));

  const W = 760, H = 220, left = 30, bottom = 22, top = 8;
  const plotH = H - top - bottom;
  const slot = (W - left) / BUCKETS;
  const barW = Math.max(4, slot - 4);
  const y = (v) => top + plotH - (v / max) * plotH;

  const grid = [0, 0.5, 1].map((f) => {
    const v = Math.round(max * f);
    return `<line class="grid" x1="${left}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/>
      <text class="axis" x="${left - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  }).join('');

  const xLabels = [[0, '−3m'], [12, '−2m'], [24, '−1m'], [BUCKETS - 1, 'now']]
    .map(([i, t]) => `<text class="axis" x="${left + i * slot + slot / 2}" y="${H - 4}" text-anchor="middle">${t}</text>`).join('');

  const bars = buckets.map((b, i) => {
    const x = left + i * slot + (slot - barW) / 2;
    let base = top + plotH;
    const present = SERIES.filter((s) => b[s.key] > 0);
    const segs = present.map((s, j) => {
      const h = (b[s.key] / max) * plotH;
      const isTop = j === present.length - 1;
      const gap = isTop ? 0 : 2; // 2px gap between stacked segments
      base -= h;
      const shape = isTop
        ? `<path class="${s.css}" d="${topRounded(x, base, barW, h, 4)}"/>`
        : `<rect class="${s.css}" x="${x}" y="${base + gap}" width="${barW}" height="${Math.max(0, h - gap)}"/>`;
      return shape;
    }).join('');
    const tip = `${clock(b.start)}|${b.success}|${b.failed}|${b.blocked}`;
    return `${segs}<rect class="hit" x="${left + i * slot}" y="${top}" width="${slot}" height="${plotH}" data-tip="${tip}"/>`;
  }).join('');

  const tableRows = buckets.filter((b) => b.success + b.failed + b.blocked)
    .map((b) => `<tr><td>${clock(b.start)}</td><td>${b.success}</td><td>${b.failed}</td><td>${b.blocked}</td></tr>`).join('');

  return `
    <div class="card-head">
      <div><h2>Payment traffic</h2><p>Last 3 minutes, every 5 seconds</p></div>
      <div class="legend">${SERIES.map((s) => `<span><i style="background:${s.color}"></i>${s.label} <b>${totals[s.key]}</b></span>`).join('')}</div>
    </div>
    <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Payments per 5 seconds: succeeded, failed and blocked">
      ${grid}${bars}${xLabels}
    </svg>
    <table class="sr-only"><caption>Payments per 5 seconds</caption>
      <tr><th>Time</th><th>Succeeded</th><th>Failed</th><th>Blocked</th></tr>${tableRows}</table>`;
}

// Tooltip text for a hovered bar (data-tip = "time|success|failed|blocked").
export function trafficTooltip(tip) {
  const [time, ...vals] = tip.split('|');
  return `<b>${time}</b>${SERIES.map((s, i) => `<div class="t-row"><i style="background:${s.color}"></i>${s.label}<b>${vals[i]}</b></div>`).join('')}`;
}
