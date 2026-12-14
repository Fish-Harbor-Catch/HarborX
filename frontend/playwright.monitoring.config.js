import { defineConfig } from '@playwright/test';
import base from './playwright.config.js';

export default defineConfig({
  ...base,
  testIgnore: [],
  testMatch: '**/monitoring-preview.spec.js',
  use: { ...base.use, baseURL: 'http://127.0.0.1:4174', serviceWorkers: 'block' },
  webServer: {
    command: 'node tests/serve-pwa.mjs',
    url: 'http://127.0.0.1:4174/api/health',
    reuseExistingServer: false,
    env: { HARBORX_BROWSER_TEST_PORT: '4174', PAYMENT_MONITORING_PREVIEW: 'true' },
  },
});
