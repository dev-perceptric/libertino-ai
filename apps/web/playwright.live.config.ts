import { defineConfig } from '@playwright/test';

const PORT = 3101;
const GATEWAY = 3998;

export default defineConfig({
  testDir: './e2e-live',
  timeout: 90_000,
  use: { baseURL: `http://localhost:${PORT}`, trace: 'off' },
  webServer: [
    {
      command: 'pnpm --filter @libertino/gateway serve:sealed',
      url: `http://localhost:${GATEWAY}/sealed/status`,
      env: { PORT: String(GATEWAY), ORIGIN: `http://localhost:${PORT}` },
    },
    {
      command: `pnpm exec next dev -p ${PORT}`,
      url: `http://localhost:${PORT}/login`,
      timeout: 180_000,
      env: { NEXT_PUBLIC_GATEWAY_URL: `http://localhost:${GATEWAY}`, NEXT_PUBLIC_E2E_FAKE_AUTH: '1' },
    },
  ],
});
