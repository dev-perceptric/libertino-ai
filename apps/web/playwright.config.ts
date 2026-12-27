import { defineConfig } from '@playwright/test';

const PORT = 3100;
const APP = `http://app.libertino.localhost:${PORT}`;

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  use: { baseURL: APP, trace: 'off' },
  webServer: {
    command: `pnpm exec next dev -p ${PORT}`,
    url: `http://localhost:${PORT}/terms`,
    timeout: 180_000,
    reuseExistingServer: !process.env.CI,
    env: {
      NEXT_PUBLIC_SITE_URL: `http://libertino.localhost:${PORT}`,
      NEXT_PUBLIC_APP_URL: APP,
      NEXT_PUBLIC_GATEWAY_URL: 'http://localhost:3999',
      NEXT_PUBLIC_CHAT_OPEN: '1',
      NEXT_PUBLIC_E2E_FAKE_AUTH: '1',
      NEXT_PUBLIC_E2E_FAKE_SEAL: '1',
    },
  },
});
