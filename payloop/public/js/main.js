// Starts the control room: connects the data source to every panel, and handles clicks and hovers.
import { createLiveSource } from './data/live-source.js';
import { renderSentinelStatus, renderPendingCount, renderConnection } from './components/sentinel-status.js';
import { renderKpis } from './components/kpis.js';
import { renderTrafficChart, trafficTooltip } from './components/traffic-chart.js';
import { renderPaymentStream } from './components/payment-stream.js';
import { renderDefenceLevels } from './components/defence-levels.js';
import { renderExperimentLab } from './components/experiment-lab.js';
import { renderActivityFeed } from './components/activity-feed.js';
import { renderAgentLeash } from './components/agent-leash.js';
import { renderDemoDock } from './components/demo-dock.js';

// Which panel draws into which element on the page.
const PANELS = {
  'sentinel-status': renderSentinelStatus,
  'nav-count': renderPendingCount,
  connection: renderConnection,
  kpis: renderKpis,
  traffic: renderTrafficChart,
  payments: renderPaymentStream,
  defence: renderDefenceLevels,
  lab: renderExperimentLab,
  feed: renderActivityFeed,
  leash: renderAgentLeash,
  'demo-controls': renderDemoDock,
};

const source = createLiveSource();
const tooltip = document.getElementById('tooltip');
let mouse = null;

// Redraw a panel only when its HTML actually changed (keeps scrolling and animations smooth).
const last = {};
function draw(state) {
  for (const [id, render] of Object.entries(PANELS)) {
    try {
      const html = render(state);
      if (html !== last[id]) {
        document.getElementById(id).innerHTML = html;
        last[id] = html;
      }
    } catch (e) {
      console.error(`Panel "${id}" could not be drawn:`, e); // the other panels keep updating
    }
  }
  updateTooltip();
}
source.subscribe(draw);

// ---------- Chart tooltip ----------
function updateTooltip() {
  if (!mouse) return;
  const el = document.elementFromPoint(mouse.x, mouse.y)?.closest('[data-tip]');
  if (!el) { tooltip.classList.remove('show'); return; }
  tooltip.innerHTML = trafficTooltip(el.dataset.tip);
  tooltip.classList.add('show');
  const x = Math.min(mouse.x + 14, innerWidth - tooltip.offsetWidth - 8);
  tooltip.style.left = `${x}px`;
  tooltip.style.top = `${mouse.y + 14}px`;
}
document.addEventListener('mousemove', (e) => { mouse = { x: e.clientX, y: e.clientY }; updateTooltip(); });
document.addEventListener('mouseleave', () => { mouse = null; tooltip.classList.remove('show'); });

// ---------- Clicks: buttons say what they do with data-action="..." ----------
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const { action, shop, level, id, approve, mode } = el.dataset;
  const a = source.actions;
  ({
    'start-attack': () => a.startAttack(),
    'stop-attack': () => a.stopAttack(),
    reset: () => a.reset(),
    'set-level': () => a.setLevel(shop, Number(level)),
    decide: () => a.decide(id, approve === 'true'),
    policy: () => a.setPolicyMode(id, mode),
    kill: () => a.toggleKill(),
  })[action]?.();
});

// ---------- Sidebar: highlight the section you're looking at ----------
const links = [...document.querySelectorAll('.side-nav a')];
links.forEach((link) => link.addEventListener('click', () => {
  links.forEach((l) => l.classList.toggle('active', l === link));
}));
