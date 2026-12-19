import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: './tests/e2e', retries: 0, workers: 2, use: { browserName: 'chromium', launchOptions: { executablePath: '/opt/pw-browsers/chromium' } }, projects: [{ name: 'chromium' }] });
