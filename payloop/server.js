// PayLoop: a fictional payment gateway used as the FlagBreach demo target. All money is fake.
//   payloop/config.js      settings from .env
//   payloop/db.js          JSON-file data store
//   payloop/flags.js       everything the server asks Flagsmith
//   payloop/routes/api.js  JSON API
//   payloop/public/        the website (HTML, CSS, JS)
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { api } from './routes/api.js';
import { syncRiskTraits } from './flags.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.use(express.json());
app.use('/api', api);
app.get('/vendor/flagsmith.js', (_req, res) => res.sendFile(path.join(root, '..', 'node_modules', 'flagsmith', 'index.js')));
app.use(express.static(path.join(root, 'public'), { extensions: ['html'] }));

app.listen(config.port, async () => {
  console.log(`PayLoop running at http://localhost:${config.port} in ${config.mode.toUpperCase()} mode`);
  try {
    await syncRiskTraits();
    console.log('Synced risk_tier traits to Flagsmith for all shops');
  } catch (e) {
    console.error('Could not sync traits to Flagsmith:', e.message);
  }
});
