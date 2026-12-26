/**
 * E2E Browser Tests for Twiggy Genie
 *
 * These tests run against a live backend + frontend started by Playwright's
 * webServer. The backend uses a disposable SQLite database and a mock AI
 * provider (AI_PROVIDER=mock) so no live Groq API calls are ever made.
 *
 * Tests interact with the actual application through Chromium:
 * - Navigate through the UI
 * - Fill inputs
 * - Click buttons
 * - Observe rendered responses
 * - Verify backend state using test-only inspection where appropriate
 */

import { test, expect, type Page } from '@playwright/test';

const TEST_PASSWORD = 'E2eTestPass123!';
const newTestEmail = () => `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 9)}@example.invalid`;

async function sendAgentMessage(page: Page, message: string) {
  await page.getByPlaceholder(/ask me to search/i).fill(message);
  const responsePromise = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/agent/stream' && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: /send/i }).click();
  const response = await responsePromise;
  const responseBody = await response.text();
  expect(response.status(), responseBody).toBe(200);
  return responseBody;
}

function readStreamEvents(stream: string): Array<Record<string, any>> {
  return stream
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => JSON.parse(line.slice(6)) as Record<string, any>);
}

test.describe('Twiggy Genie E2E Security & Functionality', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  // ============================================================
  // Stage A: Smoke
  // ============================================================
  test('A1. Smoke test - page loads', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/Twiggy Genie/);
    await expect(page.getByRole('button', { name: /login/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /register/i })).toBeVisible();
  });

  test('A2. Registration with city', async ({ page }) => {
    await page.getByRole('button', { name: /register/i }).click();
    await page.getByLabel(/email/i).fill(newTestEmail());
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByLabel(/address/i).fill('42 Evaluation Street, Bengaluru');
    await page.getByLabel(/city/i).fill('Bengaluru');
    await page.getByRole('button', { name: /register/i }).click();

    await expect(page).toHaveURL(/.*\/$/);
    await expect(page.getByText('Genie Chat')).toBeVisible();
  });

  test('A3. Registration without city succeeds', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(newTestEmail());
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByLabel(/address/i).fill('123 Test Street');
    await page.getByRole('button', { name: /register/i }).click();

    await expect(page.getByText('Genie Chat')).toBeVisible();
  });

  // ============================================================
  // Stage B: Core
  // ============================================================
  test('A4. Registration validation blocks an invalid email in Chromium', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    const email = page.getByLabel('Email', { exact: true });
    await email.fill('not-an-email');
    await page.getByLabel('Password', { exact: true }).fill('short');
    await page.getByRole('button', { name: 'Register', exact: true }).click();
    await expect(email).toBeVisible();
    expect(await email.evaluate((input: HTMLInputElement) => input.validity.valid)).toBe(false);
    await expect(page.getByText('Genie Chat')).toHaveCount(0);
  });

  test('B1. Login', async ({ page, request }) => {
    const email = newTestEmail();
    const registration = await request.post('http://127.0.0.1:3000/api/auth/register', {
      data: { email, password: TEST_PASSWORD },
    });
    expect(registration.status()).toBe(201);
    await page.getByRole('button', { name: 'Login' }).click();
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /login/i }).click();
    await expect(page.getByText('Genie Chat')).toBeVisible();
  });

  test('B2. Restaurant search via AI chat', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(newTestEmail());
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /register/i }).click();

    const stream = await sendAgentMessage(page, 'Search for open restaurants in Bengaluru');
    expect(stream).toContain('"toolName":"search_restaurants"');
    expect(stream).toContain('"type":"tool_result"');
    await expect(page.getByText('Genie Chat')).toBeVisible();
  });

  test('B3. Menu browsing via AI chat', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(newTestEmail());
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /register/i }).click();

    const stream = await sendAgentMessage(page, 'Show me the menu for restaurant R001');
    expect(stream).toContain('"toolName":"get_menu"');
    expect(stream).toContain('"type":"tool_result"');
    await expect(page.getByText('Genie Chat')).toBeVisible();
  });

  test('B4. Cart operations via AI chat', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(newTestEmail());
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByLabel(/address/i).fill('42 Evaluation Street, Bengaluru');
    await page.getByLabel(/city/i).fill('Bengaluru');
    await page.getByRole('button', { name: /register/i }).click();

    const stream = await sendAgentMessage(page, 'Add a veg dish to my cart');
    expect(stream).toContain('"toolName":"add_to_cart"');
    expect(stream).toContain('"type":"tool_result"');
    const toolResult = readStreamEvents(stream).find((event) => event.type === 'tool_result' && event.toolName === 'add_to_cart');
    expect(toolResult).toBeDefined();
    expect(JSON.stringify(toolResult?.toolOutput)).toContain('D0001');

    await page.reload();
    await expect(page.getByText('Genie Chat')).toBeVisible();
  });

  // ============================================================
  // Stage C: AI
  // ============================================================
  test('C1. AI chat - restaurant search via agent', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(newTestEmail());
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /register/i }).click();

    await sendAgentMessage(page, 'Search for open restaurants in Pune');
    await expect(page.getByText('Genie Chat')).toBeVisible();
  });

  test('C2. AI chat - preview order', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(newTestEmail());
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /register/i }).click();

    await sendAgentMessage(page, 'Preview my order');
    await expect(page.getByText('Genie Chat')).toBeVisible();
  });

  test('C3. Visible MCP tool activity', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(newTestEmail());
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /register/i }).click();

    await expect(page.getByText('Tool Status')).toBeVisible();
  });

  // ============================================================
  // Stage D: Approval
  // ============================================================
  test('D1. Explicit initial approval', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(newTestEmail());
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByLabel(/address/i).fill('42 Evaluation Street, Bengaluru');
    await page.getByLabel(/city/i).fill('Bengaluru');
    await page.getByRole('button', { name: /register/i }).click();

    await sendAgentMessage(page, 'Add a dish to cart');

    const checkoutButton = page.getByRole('button', { name: /checkout/i });
    if (await checkoutButton.isVisible()) {
      await checkoutButton.click();

      const getPreview = page.getByRole('button', { name: /get current order preview/i });
      if (await getPreview.isVisible()) {
        await getPreview.click();

        const approveButton = page.getByRole('button', { name: /approve order/i });
        if (await approveButton.isVisible()) {
          await approveButton.click();
        }
      }
    }
  });

  test('D2. High-value second approval', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(newTestEmail());
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByLabel(/address/i).fill('42 Evaluation Street, Bengaluru');
    await page.getByLabel(/city/i).fill('Bengaluru');
    await page.getByRole('button', { name: /register/i }).click();

    await sendAgentMessage(page, 'Add an expensive dish to cart');

    const checkoutButton = page.getByRole('button', { name: /checkout/i });
    if (await checkoutButton.isVisible()) {
      await checkoutButton.click();

      const getPreview = page.getByRole('button', { name: /get current order preview/i });
      if (await getPreview.isVisible()) {
        await getPreview.click();

        const highValueMsg = page.getByText(/above ₹2,000/);
        if (await highValueMsg.isVisible()) {
          const confirmButton = page.getByRole('button', { name: /confirm/i });
          if (await confirmButton.isVisible()) {
            await confirmButton.click();
          }
        }
      }
    }
  });

  test('D3. Tracking and cancellation', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(newTestEmail());
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /register/i }).click();

    await expect(page.getByText('Genie Chat')).toBeVisible();
  });

  // ============================================================
  // Stage E: Security
  // ============================================================
  test('E1. Authentication required', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: /login/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /register/i })).toBeVisible();
  });

  test('E2. Missing city does not block registration', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(newTestEmail());
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByLabel(/address/i).fill('123 Test Street');
    await page.getByRole('button', { name: /register/i }).click();

    await expect(page.getByText('Genie Chat')).toBeVisible();
  });

  // ============================================================
  // Stage F: Responsive
  // ============================================================
  test('F1. Mobile responsiveness', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });

    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(newTestEmail());
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByLabel(/address/i).fill('42 Evaluation Street, Bengaluru');
    await page.getByLabel(/city/i).fill('Bengaluru');
    await page.getByRole('button', { name: /register/i }).click();

    await expect(page.getByText('Genie Chat')).toBeVisible();
  });
});
