// All PayLoop settings in one place, read from .env
import 'dotenv/config';

export const config = {
  mode: process.env.PAYLOOP_MODE === 'fixed' ? 'fixed' : 'vulnerable',
  port: Number(process.env.PAYLOOP_PORT || 3000),
  flagsmith: {
    apiUrl: process.env.FLAGSMITH_API_URL,
    clientKey: process.env.FLAGSMITH_CLIENT_KEY, // public, safe to send to the browser
    serverKey: process.env.FLAGSMITH_SERVER_KEY, // secret, server only
  },
};
