// Sentinel's status card: the glowing orb and one line about what it is doing right now.
import { ago } from '../lib/format.js';

export function sentinelState(state) {
  if (state.sentinel.killed) return { key: 'stopped', label: 'Switched off', text: 'A human turned Sentinel off. It cannot change any flag.' };
  if (state.feed.some((e) => e.status === 'pending')) return { key: 'waiting', label: 'Waiting for you', text: 'An action needs your approval.' };
  if (state.experiment?.status === 'running') return { key: 'experimenting', label: 'Testing a defence', text: 'Running an experiment to pick the safest fix.' };
  if (state.attack.on && state.sentinel.detected) return { key: 'acting', label: 'Defending', text: 'Attack detected. Defences are active.' };
  return { key: 'watching', label: 'All quiet', text: 'Watching every payment across all shops.' };
}

export function renderSentinelStatus(state) {
  const s = sentinelState(state);
  return `
    <div class="sentinel-card">
      <div class="orb" data-state="${s.key}"></div>
      <div>
        <span class="eyebrow">Sentinel agent</span>
        <div class="state">${s.label}</div>
        <p>${s.text}</p>
        <p class="dim" style="margin-top:4px">Last check ${ago(state.sentinel.lastCheck, state.now)}</p>
      </div>
    </div>`;
}

// Gold count of pending approvals in the sidebar.
export function renderPendingCount(state) {
  const n = state.feed.filter((e) => e.status === 'pending').length;
  return n ? String(n) : '';
}
