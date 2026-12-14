import { defineConfig, devices } from "@playwright/test";
import { testOrigin } from "./tests/test-origin.mjs";
export default defineConfig({
  testDir: "./tests/browser",
  testIgnore: "**/monitoring-preview.spec.js",
  timeout: 45000,
  workers: 1,
  use: {
    baseURL: testOrigin,
    serviceWorkers: "allow",
    trace: "off",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "node tests/serve-pwa.mjs",
    url: `${testOrigin}/api/health`,
    reuseExistingServer: false,
  },
  projects: [
    {
      name: "android-chromium",
      use: { ...devices["Pixel 7"], browserName: "chromium" },
    },
    {
      name: "iphone-webkit",
      use: { ...devices["iPhone 13"], browserName: "webkit" },
    },
    {
      name: "desktop-chromium",
      use: { viewport: { width: 1440, height: 900 }, browserName: "chromium" },
    },
  ],
});
