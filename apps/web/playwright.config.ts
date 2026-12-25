import { defineConfig } from '@playwright/test';

const PORT = 3100;

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  use: { baseURL: `http://localhost:${PORT}`, trace: 'off' },
  webServer: {
    command: `pnpm exec next dev -p ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    timeout: 180_000,
    reuseExistingServer: !process.env.CI,
    env: {
      NEXT_PUBLIC_GATEWAY_URL: 'http://localhost:3999',
      NEXT_PUBLIC_E2E_FAKE_AUTH: '1',
      NEXT_PUBLIC_E2E_FAKE_SEAL: '1',
    },
  },
});
