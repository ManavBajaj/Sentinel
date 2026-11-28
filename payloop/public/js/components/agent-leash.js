// Feature 5: the rules that control the AI itself, plus the off switch. Stored in Flagsmith.
import { esc } from '../lib/format.js';

export function renderAgentLeash(state) {
  const { actions, budget } = state.policy;
  const rows = actions.map((a) => `
    <div class="policy-row">
      <span>${esc(a.label)}</span>
      <span class="mode-toggle">
        <button class="${a.mode === 'auto' ? 'on' : ''}" data-action="policy" data-id="${a.id}" data-mode="auto">Alone</button>
        <button class="${a.mode === 'approval' ? 'on' : ''}" data-action="policy" data-id="${a.id}" data-mode="approval">Ask me</button>
      </span>
    </div>`);

  const killed = state.sentinel.killed;
  return `
    <div class="card-head">
      <div><span class="flag-key">agent_policy</span><h2>Agent leash</h2>
        <p>What Sentinel may do alone, and what needs a human.</p></div>
    </div>
    <div class="policy">${rows.join('')}</div>
    <div class="budget">
      <div class="metric-top"><span>Actions used this hour</span><b class="num">${budget.used} / ${budget.limit}</b></div>
      <div class="bar"><i style="width:${(budget.used / budget.limit) * 100}%"></i></div>
    </div>
    <button class="kill ${killed ? 'off' : ''}" data-action="kill">
      ${killed ? '▶ Turn Sentinel back on' : '■ Stop Sentinel'}
    </button>`;
}
