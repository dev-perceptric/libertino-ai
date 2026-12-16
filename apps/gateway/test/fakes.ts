import type { Hono } from 'hono';
import { Writable } from 'node:stream';
import { createApp, type AppDeps } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';

export const testConfig = loadConfig({
  DATABASE_URL: 'postgres://unused',
  REDIS_URL: 'redis://unused',
  SUPABASE_JWT_SECRET: 'test-secret-at-least-32-characters-long!!',
  DEEPINFRA_API_KEY: 'test-deepinfra-key',
  OPENROUTER_API_KEY: 'test-openrouter-key',
  FALLBACK_MODEL_FAST: 'openrouter/fast',
  FALLBACK_MODEL_SMART: 'openrouter/smart',
});

export const silentLogger = () => createLogger(new Writable({ write: (_chunk, _enc, done) => done() }));

export const makeDeps = (overrides: Partial<AppDeps> = {}): AppDeps => ({
  config: testConfig,
  logger: silentLogger(),
  now: () => new Date('2026-12-16T10:00:30Z'),
  ...overrides,
});

export const makeTestApp = (overrides: Partial<AppDeps> = {}): Hono => createApp(makeDeps(overrides));
