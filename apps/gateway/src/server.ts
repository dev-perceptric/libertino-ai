import { serve } from '@hono/node-server';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { createApp } from './app.js';
import { createAuthenticator } from './auth.js';
import { createStores } from './db.js';

const config = loadConfig(process.env);
const logger = createLogger();
const stores = createStores(config.databaseUrl);
const app = createApp({
  config,
  logger,
  now: () => new Date(),
  auth: createAuthenticator(config.supabaseJwtSecret),
  plans: stores.plans,
  usage: stores.usage,
  safety: stores.safety,
});

serve({ fetch: app.fetch, port: config.port });
logger.info({ msg: 'gateway listening' });
