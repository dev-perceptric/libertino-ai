import { serve } from '@hono/node-server';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { createApp } from './app.js';

const config = loadConfig(process.env);
const logger = createLogger();
const app = createApp({ config, logger, now: () => new Date() });

serve({ fetch: app.fetch, port: config.port });
logger.info({ msg: 'gateway listening' });
