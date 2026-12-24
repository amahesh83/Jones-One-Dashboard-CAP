import { defineConfig } from '@playwright/test';

const port = Number(process.env.JOD_E2E_PORT || 4321);
if (!Number.isInteger(port) || port < 1 || port > 65435) {
  throw new Error(`JOD_E2E_PORT must be a port number no higher than 65435, got "${process.env.JOD_E2E_PORT}"`);
}

export default defineConfig({
  testDir: './e2e',
  // One server and one data version, shared: a test that publishes must not run beside another.
  workers: 1,
  // Screens write clock times in the reader's local time, so the tests fix the reader's zone. A test of another zone sets its own.
  use: { baseURL: `http://localhost:${port}`, httpCredentials: { username: 'demo', password: '' }, timezoneId: 'UTC' },
  webServer: {
    command: 'node e2e/server.js',
    wait: { stdout: /ready/ },
    reuseExistingServer: false,
    env: { ...process.env, JOD_E2E_PORT: String(port) },
  },
});
