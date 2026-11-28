// Starts everything for the demo in one process:
//   PayLoop   - the pretend payment gateway (payloop/)
//   Sentinel  - the AI security agent (sentinel/), talks to PayLoop over HTTP and to Flagsmith
//   Simulator - honest customers + the card-testing attacker (simulator/)
//   Website   - the Sentinel control room (payloop/public/)
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { api } from './routes/api.js';
import { store } from './store.js';
import { clearDefenceCache } from './flags.js';
import { createSentinel } from '../sentinel/agent.js';
import { sentinelRoutes } from '../sentinel/routes.js';
import { startHonestTraffic } from '../simulator/traffic.js';
import { createAttacker } from '../simulator/attacker.js';
import { demoRoutes } from '../simulator/routes.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const baseUrl = `http://localhost:${config.port}`;

const sentinel = createSentinel(baseUrl);
const attacker = createAttacker(baseUrl);

const app = express();
app.use(express.json());
app.use('/api', api);
app.use('/api/sentinel', sentinelRoutes(sentinel));
app.use('/api/demo', demoRoutes({ attacker, sentinel, store, clearDefenceCache }));
app.use(express.static(path.join(root, 'public')));

app.listen(config.port, () => {
  console.log(`Sentinel control room: ${baseUrl}`);
  if (process.env.SIMULATE_TRAFFIC !== 'off') startHonestTraffic(baseUrl);
  sentinel.start();
});
