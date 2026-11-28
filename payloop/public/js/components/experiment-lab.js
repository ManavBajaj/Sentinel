// Feature 3: Sentinel's own A/B test of a defence (OTP for 25% of cards vs no OTP for 75%).
// The split is done by Flagsmith (multivariate flag otp_experiment, split by card).
import { esc } from '../lib/format.js';

function arm(label, data, isWinner) {
  const fraudRate = data.attempts ? data.fraudPassed / data.attempts : 0;
  const lostRate = data.honestTotal ? data.honestLostCount / data.honestTotal : 0;
  return `
    <div class="arm ${isWinner ? 'winner' : ''}">
      <div class="arm-head"><b>${label}</b>${isWinner ? '<span class="pill pill-ok">Winner</span>' : `<span class="dim">${data.attempts} test payments</span>`}</div>
      <div class="metric">
        <div class="metric-top"><span>Stolen cards that got through</span><b class="num">${data.fraudPassed} of ${data.attempts}</b></div>
        <div class="bar"><i class="bad" style="width:${fraudRate * 100}%"></i></div>
      </div>
      <div class="metric">
        <div class="metric-top"><span>Honest customers lost</span><b class="num">${data.honestLostCount} of ${data.honestTotal}</b></div>
        <div class="bar"><i class="warn" style="width:${lostRate * 100}%"></i></div>
      </div>
    </div>`;
}

export function renderExperimentLab(state) {
  const exp = state.experiment;
  const shop = exp && state.shops.find((s) => s.id === exp.shopId);
  const head = `
    <div class="card-head">
      <div><span class="flag-key">otp_experiment · % split</span><h2>Experiment lab</h2>
        <p>${shop ? `Testing at ${esc(shop.name)}. ` : ''}Sentinel tries a defence on part of the traffic before using it everywhere.</p></div>
      ${exp ? `<span class="pill ${exp.status === 'running' ? 'pill-warn' : 'pill-ok'}">${exp.status === 'running' ? 'Running' : 'Finished'}</span>` : ''}
    </div>`;

  if (!exp) return `${head}<div class="lab-empty">No experiment yet. Sentinel starts one when it needs to choose a defence.</div>`;

  const elapsed = Math.min(1, (state.now - exp.startedAt) / exp.duration);
  return `${head}
    <div class="metric-top"><span>OTP on every payment · ${exp.split}% of cards</span><span>No change · ${100 - exp.split}%</span></div>
    <div class="split-track"><span style="width:${exp.split}%"></span><span style="width:${100 - exp.split}%"></span></div>
    <div class="lab-split">
      ${arm('With OTP', exp.arms.otp, exp.winner === 'otp')}
      ${arm('Without OTP', exp.arms.control, exp.winner === 'control')}
    </div>
    ${exp.status === 'done'
      ? `<div class="verdict">${esc(exp.verdict || '')}</div>`
      : `<div class="metric" style="margin-top:14px"><div class="metric-top"><span>Collecting results</span><span>${Math.round(elapsed * 100)}%</span></div><div class="bar"><i style="width:${elapsed * 100}%"></i></div></div>`}`;
}
