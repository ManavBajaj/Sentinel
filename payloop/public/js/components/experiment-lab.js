// Feature 3: Sentinel's own A/B test of a defence (OTP for 25% vs no OTP for 75%).
import { percent } from '../lib/format.js';

function arm(name, label, data, isWinner) {
  const fraudRate = data.attempts ? data.fraudPassed / data.attempts : 0;
  return `
    <div class="arm ${isWinner ? 'winner' : ''}">
      <div class="arm-head"><b>${label}</b>${isWinner ? '<span class="pill pill-ok">Winner</span>' : `<span class="dim">${data.attempts} attempts</span>`}</div>
      <div class="metric">
        <div class="metric-top"><span>Stolen cards that got through</span><b class="num">${data.fraudPassed}</b></div>
        <div class="bar"><i class="bad" style="width:${Math.min(100, fraudRate * 400)}%"></i></div>
      </div>
      <div class="metric">
        <div class="metric-top"><span>Honest customers lost</span><b class="num">${percent(data.honestLost)}</b></div>
        <div class="bar"><i class="warn" style="width:${data.honestLost * 1000}%"></i></div>
      </div>
    </div>`;
}

export function renderExperimentLab(state) {
  const exp = state.experiment;
  const head = `
    <div class="card-head">
      <div><span class="flag-key">otp_everywhere · % split</span><h2>Experiment lab</h2>
        <p>Sentinel tests a defence on part of the traffic before using it everywhere.</p></div>
      ${exp ? `<span class="pill ${exp.status === 'running' ? 'pill-warn' : 'pill-ok'}">${exp.status === 'running' ? 'Running' : 'Finished'}</span>` : ''}
    </div>`;

  if (!exp) return `${head}<div class="lab-empty">No experiment running. Sentinel starts one when it needs to choose a defence.</div>`;

  const elapsed = Math.min(1, (state.now - exp.startedAt) / exp.duration);
  return `${head}
    <div class="metric-top"><span>OTP on every payment · ${exp.split}%</span><span>No change · ${100 - exp.split}%</span></div>
    <div class="split-track"><span style="width:${exp.split}%"></span><span style="width:${100 - exp.split}%"></span></div>
    <div class="lab-split">
      ${arm('otp', 'With OTP', exp.arms.otp, exp.winner === 'otp')}
      ${arm('control', 'Without OTP', exp.arms.control, exp.winner === 'control')}
    </div>
    ${exp.status === 'done'
      ? '<div class="verdict">OTP stops stolen cards for a small cost to honest customers. Rolled out to 100% of this shop\'s payments.</div>'
      : `<div class="metric" style="margin-top:16px"><div class="metric-top"><span>Collecting results</span><span>${Math.round(elapsed * 100)}%</span></div><div class="bar"><i style="width:${elapsed * 100}%;background:var(--purple-400)"></i></div></div>`}`;
}
