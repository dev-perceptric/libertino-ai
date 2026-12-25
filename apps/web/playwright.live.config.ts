import { defineConfig } from '@playwright/test';

const PORT = 3101;
const GATEWAY = 3998;
const APP = `http://app.libertino.localhost:${PORT}`;

export default defineConfig({
  testDir: './e2e-live',
  timeout: 90_000,
  use: { baseURL: APP, trace: 'off' },
  webServer: [
    {
      command: 'pnpm --filter @libertino/gateway serve:sealed',
      url: `http://localhost:${GATEWAY}/sealed/status`,
      env: { PORT: String(GATEWAY), ORIGIN: APP },
    },
    {
      command: `pnpm exec next dev -p ${PORT}`,
      url: `http://localhost:${PORT}/terms`,
      timeout: 180_000,
      env: { NEXT_PUBLIC_SITE_URL: `http://libertino.localhost:${PORT}`, NEXT_PUBLIC_APP_URL: APP, NEXT_PUBLIC_GATEWAY_URL: `http://localhost:${GATEWAY}`, NEXT_PUBLIC_E2E_FAKE_AUTH: '1' },
    },
  ],
});
