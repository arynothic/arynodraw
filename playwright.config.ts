import { defineConfig, devices } from '@playwright/test';

const baseURL = 'http://localhost:3000';
const apiProxyTarget = process.env.API_PROXY_TARGET ?? '';
const publicApiOrigin = process.env.NEXT_PUBLIC_API_URL ?? (apiProxyTarget ? '' : 'http://localhost:4000');
const extraEnv = {
  WEB_ORIGIN: baseURL, BETTER_AUTH_URL: publicApiOrigin || baseURL,
  BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? 'test-dedicated-secret-valued-over-32-characters',
  REQUIRE_EMAIL_VERIFICATION: 'false', DEV_LOG_MAIL: 'true', NODE_ENV: 'test', PORT: '4000',
};
export default defineConfig({
  testDir: './e2e',
  timeout: 60000,
  expect: { timeout: 12000 },
  workers: 1,
  reporter: process.env.CI ? [['list', { printSteps: true }], ['html', { open: 'never' }]] : 'list',
  retries: process.env.CI ? 1 : 0,
  use: { baseURL, actionTimeout: 12000, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    { command: 'bun apps/server/src/index.ts', url: 'http://localhost:4000/api/health',
      reuseExistingServer: !process.env.CI, env: extraEnv, timeout: 30000 },
    { command: 'bun --bun next start --port 3000', cwd: 'apps/web', url: apiProxyTarget ? `${baseURL}/api/health` : baseURL,
      reuseExistingServer: !process.env.CI, env: { NEXT_PUBLIC_API_URL: publicApiOrigin, API_PROXY_TARGET: apiProxyTarget, NODE_ENV: 'production' }, timeout: 60000 },
  ],
});
