// Demo controls for the video: start/stop the attack, reset everything.
//   GET  /api/demo/status
//   POST /api/demo/attack   { on: true|false }
//   POST /api/demo/reset
import { Router } from 'express';

export function demoRoutes({ attacker, sentinel, store, clearDefenceCache }) {
  const r = Router();
  const status = () => ({ attack: { on: attacker.isOn(), counts: attacker.counts } });

  r.get('/status', (_req, res) => res.json(status()));
  r.post('/attack', (req, res) => {
    if (req.body.on) attacker.start();
    else attacker.stop();
    res.json(status());
  });
  r.post('/reset', async (_req, res) => {
    try {
      attacker.stop();
      Object.keys(attacker.counts).forEach((k) => { attacker.counts[k] = 0; });
      await sentinel.human.reset(store.shops().map((s) => s.id));
      store.clear();
      clearDefenceCache();
      res.json(status());
    } catch (e) {
      res.status(502).json({ error: e.message });
    }
  });
  return r;
}
