import { defineConfig } from '@playwright/test';
import { api, ui } from './tests/e2e/origins.mjs';

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.spec.mjs',
  outputDir: './node_modules/.cache/privatecloud-test-results',
  forbidOnly: Boolean(process.env.CI),
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: { browserName: 'chromium', baseURL: ui },
  webServer: [
    {
      command: 'node tests/e2e/start-backend.mjs',
      url: `${api}/health`,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
    },
    {
      command: `npm run dev -- --host 127.0.0.1 --port ${new URL(ui).port} --strictPort`,
      env: { VITE_API_URL: api },
      url: `${ui}/login`,
      reuseExistingServer: false,
    },
  ],
});
