import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: 'html',
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'on-first-retry',
  },
  // Start backend and frontend before tests, stop after
  webServer: [
    {
      name: 'backend',
      command: 'npm run build && npm run start',
      port: 3000,
      timeout: 120 * 1000,
      reuseExistingServer: !process.env.CI,
      env: {
        DATABASE_URL: 'file:./e2e-dev.db',
        JWT_SECRET: 'e2e-test-secret-key-for-testing-only-min-32-chars-long',
        NODE_ENV: 'test',
        PORT: '3000',
        HOST: '0.0.0.0',
        CONFIRMATION_EXPIRY_MINUTES: '10',
        TRAVEL_SPEED_KMH: '25',
        HIGH_TOTAL_THRESHOLD: '2000',
        ETA_BUFFER_MINUTES: '5',
        AI_PROVIDER: 'groq',
        // Dummy key - no live Groq calls will succeed, testing error handling
        AI_API_KEY: 'e2e-dummy-key-not-for-live-use',
        AI_MODEL: 'openai/gpt-oss-120b',
        MCP_SERVER_URL: 'http://localhost:3000/mcp',
        CORS_ORIGIN: 'http://localhost:5173',
      },
    },
    {
      name: 'frontend',
      command: 'npm run dev:frontend',
      port: 5173,
      timeout: 120 * 1000,
      reuseExistingServer: !process.env.CI,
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
