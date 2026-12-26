import { defineConfig, devices } from '@playwright/test';
import { mkdirSync, mkdtempSync } from 'node:fs';
import path from 'node:path';

const evaluationDirectory = path.resolve(process.cwd(), 'evaluation');
const runtimeDirectory = process.env.PLAYWRIGHT_DATABASE_DIR
  ? path.resolve(process.env.PLAYWRIGHT_DATABASE_DIR)
  : mkdtempSync(path.join(evaluationDirectory, '.runtime-playwright-'));
if (!runtimeDirectory.startsWith(`${evaluationDirectory}${path.sep}`)) {
  throw new Error('PLAYWRIGHT_DATABASE_DIR must point inside evaluation/.');
}
mkdirSync(runtimeDirectory, { recursive: true });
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
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } }
      : {}),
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
        NODE_ENV: 'development',
        PORT: '3000',
        HOST: '127.0.0.1',
        CONFIRMATION_EXPIRY_MINUTES: '10',
        TRAVEL_SPEED_KMH: '25',
        HIGH_TOTAL_THRESHOLD: '2000',
        ETA_BUFFER_MINUTES: '5',
        LIFECYCLE_INTERVAL_MS: '1500',
        LIFECYCLE_STAGES: 'ACCEPTED',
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
