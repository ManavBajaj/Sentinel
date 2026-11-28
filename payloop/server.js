// PayLoop: a pretend payment gateway that Sentinel protects. All money is fake.
//   payloop/config.js      settings from .env
//   payloop/flags.js       reads each shop's defence level + rules from Flagsmith
//   payloop/rules.js       applies those rules to a payment
//   payloop/bank.js        pretend bank: does the card work?
//   payloop/store.js       recent payments in memory
//   payloop/routes/api.js  JSON API
//   payloop/public/        the Sentinel control room website
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { api } from './routes/api.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.use(express.json());
app.use('/api', api);
app.use(express.static(path.join(root, 'public')));

app.listen(config.port, () => {
  console.log(`PayLoop running at http://localhost:${config.port}`);
});
