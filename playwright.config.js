import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  // One server and one data version, shared: a test that publishes must not run beside another.
  workers: 1,
  use: { baseURL: 'http://localhost:4321', httpCredentials: { username: 'demo', password: '' } },
  webServer: { command: 'node e2e/server.js', wait: { stdout: /ready/ }, reuseExistingServer: false },
});