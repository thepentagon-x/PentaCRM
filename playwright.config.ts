import { defineConfig, devices } from '@playwright/test';

export const ADMIN_STATE = 'test-results/.auth/admin.json';

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  workers: 4,
  timeout: 45_000,
  outputDir: 'test-results',
  use: { baseURL: 'http://localhost:3100', trace: 'retain-on-failure' },
  // Starts the built apps on a fresh test database. Stop your own dev servers first: the ports are the same.
  webServer: {
    command: 'pnpm exec tsx tests/e2e/server.ts',
    url: 'http://localhost:3100/api/v1/auth/me',
    reuseExistingServer: false,
    timeout: 60_000,
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      name: 'desktop',
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, storageState: ADMIN_STATE },
    },
    { name: 'phone', dependencies: ['setup'], use: { ...devices['Pixel 7'], storageState: ADMIN_STATE } },
  ],
});
