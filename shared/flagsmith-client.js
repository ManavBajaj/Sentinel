// ONE Flagsmith server SDK client, shared by PayLoop and Sentinel.
//
// It uses local evaluation: the SDK downloads the environment (all flags, the percentage
// splits and every identity override) every 2 seconds, and answers flag questions from that
// copy in memory. So reading a flag never waits for the network, and Flagsmith only gets
// one request every 2 seconds, however many payments are flowing.
import 'dotenv/config';
import { Flagsmith } from 'flagsmith-nodejs';

// The SDK logs every failed background refresh; print at most one short line a minute.
let lastLog = 0;
const quietLogger = {
  error: (obj, msg) => {
    if (Date.now() - lastLog < 60000) return;
    lastLog = Date.now();
    console.warn(`[flagsmith] ${msg || 'refresh failed'} (using the last copy of the flags)`);
  },
  warn: () => {},
  info: () => {},
  debug: () => {},
};

export const flagsmith = new Flagsmith({
  environmentKey: process.env.FLAGSMITH_SERVER_KEY,
  apiUrl: process.env.FLAGSMITH_API_URL,
  enableLocalEvaluation: true,
  environmentRefreshIntervalSeconds: 2,
  requestTimeoutSeconds: 15,
  logger: quietLogger,
});
