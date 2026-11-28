// What Sentinel saw, what it did, and why. Actions that need a human show Approve / Reject.
import { esc, clock } from '../lib/format.js';

const ICON = { observe: '◉', act: '⚡', approval: '!', human: '☺', error: '×' };
const KIND = { observe: 'Noticed', act: 'Acted', approval: 'Needs approval', human: 'Human', error: 'Error' };

function approvalBox(ev) {
  if (ev.status === 'pending') {
    return `<div class="approval-box">
      <span class="dim" style="flex:1">Sentinel won't do this without you.</span>
      <button class="btn btn-ghost btn-sm" data-action="decide" data-id="${ev.id}" data-approve="false">Reject</button>
      <button class="btn btn-important btn-sm" data-action="decide" data-id="${ev.id}" data-approve="true">Approve</button>
    </div>`;
  }
  return `<span class="pill ${ev.status === 'approved' ? 'pill-ok' : 'pill-outline'}" style="margin-top:10px">${ev.status === 'approved' ? 'Approved' : 'Rejected'}</span>`;
}

export function renderActivityFeed(state) {
  const items = state.feed.map((ev) => `
    <div class="event" data-kind="${ev.kind}">
      <div class="event-icon">${ICON[ev.kind] || '•'}</div>
      <div>
        <div class="event-top"><b>${esc(ev.title)}</b><span class="dim">${KIND[ev.kind] || ''} · ${clock(ev.at)}</span>${ev.by === 'ai' ? '<span class="ai-tag">AI</span>' : ''}</div>
        <p>${esc(ev.detail)}</p>
        ${ev.flag ? `<span class="flag mono">⚑ ${esc(ev.flag)}</span>` : ''}
        ${ev.kind === 'approval' ? approvalBox(ev) : ''}
      </div>
    </div>`);

  const pending = state.feed.filter((e) => e.status === 'pending').length;
  return `
    <div class="card-head">
      <div><h2>What Sentinel is thinking</h2>
        <p>Every action is a Flagsmith flag change, so it's instant, reversible and logged.</p></div>
      ${pending ? `<span class="pill pill-important">${pending} waiting for you</span>` : ''}
    </div>
    <div class="feed">${items.join('') || '<p class="feed-empty">Nothing yet. Sentinel writes here when it notices something.</p>'}</div>`;
}
