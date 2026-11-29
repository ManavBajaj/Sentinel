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
import { prepareShops } from '../shared/flagsmith-admin.js';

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

// Only one copy may run: on Windows a second copy can quietly share port 3000, and then
// the browser and Sentinel may talk to different copies with different data.
const alreadyRunning = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(1500) }).then(() => true).catch(() => false);
if (alreadyRunning) {
  console.error(`PayLoop is already running at ${baseUrl}. Close the other terminal (Ctrl+C) before starting a new one.`);
  process.exit(1);
}

// Each shop gets exactly one defence_level override in Flagsmith before anything starts.
try {
  await prepareShops(store.shops().map((s) => s.id));
} catch (e) {
  console.warn(`Could not prepare shop levels yet (${e.message}); they'll be set up on first use.`);
}

app.listen(config.port, () => {
  console.log(`Sentinel control room: ${baseUrl}`);
  if (process.env.SIMULATE_TRAFFIC !== 'off') startHonestTraffic(baseUrl);
  sentinel.start();
});
