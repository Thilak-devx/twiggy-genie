import { defineConfig, devices } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import path from 'node:path';

const runtimeDirectory = mkdtempSync(path.join(process.cwd(), 'evaluation', '.runtime-playwright-'));
const databaseUrl = `file:../evaluation/${path.basename(runtimeDirectory)}/e2e.db`;

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: 'html',
  use: {
    baseURL: 'http://127.0.0.1:5173',
    trace: 'on-first-retry',
  },
  // Start backend and frontend before tests, stop after
  webServer: [
    {
      name: 'backend',
      command: 'npm run build && npx prisma db push --skip-generate && npm run db:seed && npm run start',
      url: 'http://127.0.0.1:3000/ready',
      timeout: 120 * 1000,
      reuseExistingServer: false,
      env: {
        DATABASE_URL: databaseUrl,
        JWT_SECRET: 'e2e-test-secret-key-for-testing-only-min-32-chars-long',
        NODE_ENV: 'test',
        PORT: '3000',
        HOST: '127.0.0.1',
        CONFIRMATION_EXPIRY_MINUTES: '10',
        TRAVEL_SPEED_KMH: '25',
        HIGH_TOTAL_THRESHOLD: '2000',
        ETA_BUFFER_MINUTES: '5',
        AI_PROVIDER: 'mock',
        AI_MODEL: 'twiggy-deterministic-mock',
        RUST_LOG: 'info',
        MCP_SERVER_URL: 'http://127.0.0.1:3000/mcp',
        CORS_ORIGIN: 'http://127.0.0.1:5173',
      },
    },
    {
      name: 'frontend',
      command: 'npm run dev:frontend -- --host 127.0.0.1 --strictPort',
      url: 'http://127.0.0.1:5173',
      timeout: 120 * 1000,
      reuseExistingServer: false,
      env: {
        ...process.env,
      },
    },
  ],
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
