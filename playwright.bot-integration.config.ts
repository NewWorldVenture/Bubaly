import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './tests/e2e', testMatch: ['bubaly-runtime-integration.spec.ts', 'bubaly-runtime-erasure.spec.ts'],
  workers: 1, retries: 0, timeout: 300_000, expect: { timeout: 30_000 },
  reporter: [['list'], ['json', { outputFile: process.env.BUBALY_INTEGRATION_REPORT ?? '/tmp/bubaly-browser-gate.json' }]],
  use: { actionTimeout: 15_000, navigationTimeout: 60_000, baseURL: 'http://localhost:3030', launchOptions: { executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] }, trace: 'off' },
  projects: [ { name: 'desktop', use: { ...devices['Desktop Chrome'] } }, { name: 'mobile', use: { ...devices['Pixel 7'] } } ],
});
