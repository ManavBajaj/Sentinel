// All PayLoop settings in one place, read from .env
import 'dotenv/config';

export const config = {
  port: Number(process.env.PAYLOOP_PORT || 3000),
  flagsmith: {
    apiUrl: process.env.FLAGSMITH_API_URL,
    serverKey: process.env.FLAGSMITH_SERVER_KEY, // secret, server only
  },
  // How long PayLoop remembers a shop's defence rules before asking Flagsmith again.
  // Short, so Sentinel's changes take effect within seconds.
  defenceCacheMs: 2000,
};
