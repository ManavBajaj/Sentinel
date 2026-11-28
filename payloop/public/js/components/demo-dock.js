// Demo buttons in the top bar, used when recording the video.
export function renderDemoDock(state) {
  return `
    ${state.attack.on
      ? '<button class="btn btn-danger btn-sm" data-action="stop-attack">■ Stop attack</button>'
      : '<button class="btn btn-ghost btn-sm" data-action="start-attack">▶ Simulate attack</button>'}
    <button class="btn btn-ghost btn-sm" data-action="reset">Reset</button>`;
}
