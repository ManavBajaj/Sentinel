// Control room API: what the dashboard reads, and what the security team can do.
//   GET  /api/sentinel/state
//   POST /api/sentinel/levels            { shopId, level }
//   POST /api/sentinel/approvals/:id     { approve: true|false }
//   POST /api/sentinel/policy            { action, mode: 'auto'|'approval' }
//   POST /api/sentinel/kill              toggles sentinel_enabled in Flagsmith
import { Router } from 'express';

export function sentinelRoutes(sentinel) {
  const r = Router();
  const run = (fn) => async (req, res) => {
    try {
      await fn(req);
      res.json(sentinel.view());
    } catch (e) {
      res.status(502).json({ error: e.message });
    }
  };

  r.get('/state', (_req, res) => res.json(sentinel.view()));
  r.post('/levels', run((req) => {
    const level = Number(req.body.level);
    if (![0, 1, 2, 3].includes(level)) throw new Error('level must be 0-3');
    return sentinel.human.setLevel(req.body.shopId, level);
  }));
  r.post('/approvals/:id', run((req) => sentinel.human.decide(req.params.id, req.body.approve === true)));
  r.post('/policy', run((req) => {
    if (!['auto', 'approval'].includes(req.body.mode)) throw new Error('mode must be auto or approval');
    return sentinel.human.setPolicyMode(req.body.action, req.body.mode);
  }));
  r.post('/kill', run(() => sentinel.human.toggleKill()));
  return r;
}
