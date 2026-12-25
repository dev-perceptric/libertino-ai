// The real sealed routes with everything around them faked, for the live checks. TEST_TOKEN signs in as a Pro user.
import { serve } from '@hono/node-server';
import type { AddressInfo } from 'node:net';
import { createSealedUpstream } from '../src/sealedUpstream.js';
import { fakePlans, fakeUsage, makeTestApp, testConfig } from '../test/fakes.js';

export const startSealedGateway = async (opts: { port?: number; origin?: string } = {}) => {
  const usage = fakeUsage();
  const hosts = new Set<string>();
  const spend = { usd: 0 };
  const app = makeTestApp({
    ...(opts.origin ? { config: { ...testConfig, allowedOrigins: [opts.origin] } } : {}),
    plans: fakePlans('pro'),
    usage,
    sealed: {
      upstream: createSealedUpstream({ apiKey: process.env.TINFOIL_API_KEY || 'no-key' }),
      hosts: { remember: async (h) => void hosts.add(h), known: async (h) => h === 'inference.tinfoil.sh' || hosts.has(h) },
      spend: { today: async () => spend.usd, add: async (_user, usd) => void (spend.usd += usd) },
    },
  });
  const server = serve({ fetch: app.fetch, port: opts.port ?? 0, hostname: '127.0.0.1' });
  await new Promise<void>((ready) => server.once('listening', ready));
  return { app, usage, hosts, spend, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
};
