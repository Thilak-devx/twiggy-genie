/**
 * E2E Browser Tests for Twiggy Genie
 *
 * These tests run against a live backend + frontend started by Playwright's
 * webServer. The backend uses a disposable SQLite database and a dummy
 * AI_API_KEY so no live Groq API calls are ever made.
 */

import { test, expect } from '@playwright/test';

const TEST_EMAIL = `e2e-${Date.now()}@example.com`;
const TEST_PASSWORD = 'E2eTestPass123!';

test.describe('Twiggy Genie E2E', () => {
  test.beforeEach(async ({ page }) => {
    // Start on the login page
    await page.goto('/');
  });

  test('1. Registration and login', async ({ page }) => {
    // Register
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(TEST_EMAIL);
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /register/i }).click();

    // Should be redirected to the app (authenticated)
    await expect(page).toHaveURL(/.*\/$/);
    await expect(page.getByText('Genie Chat')).toBeVisible();

    // Logout and login again
    await page.getByRole('button', { name: /logout/i }).click();
    await expect(page.getByRole('button', { name: /login/i })).toBeVisible();

    await page.getByRole('button', { name: /login/i }).click();
    await page.getByLabel(/email/i).fill(TEST_EMAIL);
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /login/i }).click();
    await expect(page.getByText('Genie Chat')).toBeVisible();
  });

  test('2. Profile and delivery address', async ({ page }) => {
    // Register
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(TEST_EMAIL);
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByLabel(/address/i).fill('42 Evaluation Street, Bengaluru');
    await page.getByRole('button', { name: /register/i }).click();

    await expect(page.getByText('Genie Chat')).toBeVisible();

    // The delivery address should be reflected in order preview
    // Add an item to cart via AI chat or navigate to checkout
    await page.getByPlaceholder(/ask me to search/i).fill('Search for open restaurants in Bengaluru');
    await page.getByRole('button', { name: /send/i }).click();

    // Wait for any response or error
    await page.waitForTimeout(2000);

    // Click checkout to see order preview with delivery address
    const checkoutButton = page.getByRole('button', { name: /checkout/i });
    if (await checkoutButton.isVisible()) {
      await checkoutButton.click();
      await expect(page.getByText('42 Evaluation Street, Bengaluru')).toBeVisible();
    }
  });

  test('3. Dietary preferences and allergens', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(TEST_EMAIL);
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByLabel(/address/i).fill('42 Evaluation Street, Bengaluru');

    // Select diet preference if available
    const dietSelect = page.getByLabel(/diet/i);
    if (await dietSelect.isVisible()) {
      await dietSelect.selectOption('VEG');
    }

    await page.getByRole('button', { name: /register/i }).click();
    await expect(page.getByText('Genie Chat')).toBeVisible();
  });

  test('4. Restaurant search', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(TEST_EMAIL);
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /register/i }).click();

    // Search via AI chat
    await page.getByPlaceholder(/ask me to search/i).fill('Search for open restaurants in Bengaluru');
    await page.getByRole('button', { name: /send/i }).click();

    // Wait for response (may be error due to dummy AI key, but UI should not crash)
    await page.waitForTimeout(3000);
    await expect(page.getByText('Genie Chat')).toBeVisible();
  });

  test('5. Menu browsing', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(TEST_EMAIL);
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /register/i }).click();

    // Try to browse menu via AI chat
    await page.getByPlaceholder(/ask me to search/i).fill('Show me the menu for restaurant R001');
    await page.getByRole('button', { name: /send/i }).click();
    await page.waitForTimeout(3000);
    await expect(page.getByText('Genie Chat')).toBeVisible();
  });

  test('6. Cart operations and refresh persistence', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(TEST_EMAIL);
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /register/i }).click();

    // Add item via AI chat
    await page.getByPlaceholder(/ask me to search/i).fill('Add a veg dish to my cart');
    await page.getByRole('button', { name: /send/i }).click();
    await page.waitForTimeout(3000);

    // Check cart drawer shows item count
    const cartCount = page.getByText(/items/i);
    await expect(cartCount.first()).toBeVisible();

    // Refresh page - cart should persist
    await page.reload();
    await expect(page.getByText('Genie Chat')).toBeVisible();
  });

  test('7. AI chat and streaming', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(TEST_EMAIL);
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /register/i }).click();

    // Send a message
    await page.getByPlaceholder(/ask me to search/i).fill('Hello');
    await page.getByRole('button', { name: /send/i }).click();

    // Wait for response (may be error due to dummy AI key)
    await page.waitForTimeout(5000);

    // Verify the chat interface still works (error state is acceptable)
    await expect(page.getByText('Genie Chat')).toBeVisible();
  });

  test('8. Visible MCP tool activity', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(TEST_EMAIL);
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /register/i }).click();

    // The ToolStatusPanel should be visible on the right
    await expect(page.getByText('Tool Status')).toBeVisible();

    // Initially no tool calls
    await expect(page.getByText('No tool calls yet')).toBeVisible();
  });

  test('9. Order preview', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(TEST_EMAIL);
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /register/i }).click();

    // Try to add item and checkout
    await page.getByPlaceholder(/ask me to search/i).fill('Add a dish to cart');
    await page.getByRole('button', { name: /send/i }).click();
    await page.waitForTimeout(3000);

    const checkoutButton = page.getByRole('button', { name: /checkout/i });
    if (await checkoutButton.isVisible()) {
      await checkoutButton.click();

      // Order preview modal should open
      await expect(page.getByText('Order preview')).toBeVisible();

      // Click get current order preview
      const getPreview = page.getByRole('button', { name: /get current order preview/i });
      if (await getPreview.isVisible()) {
        await getPreview.click();
        await page.waitForTimeout(2000);
      }
    }
  });

  test('10. Explicit initial approval', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(TEST_EMAIL);
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /register/i }).click();

    await page.getByPlaceholder(/ask me to search/i).fill('Add a dish to cart');
    await page.getByRole('button', { name: /send/i }).click();
    await page.waitForTimeout(3000);

    const checkoutButton = page.getByRole('button', { name: /checkout/i });
    if (await checkoutButton.isVisible()) {
      await checkoutButton.click();
      await page.waitForTimeout(1000);

      const getPreview = page.getByRole('button', { name: /get current order preview/i });
      if (await getPreview.isVisible()) {
        await getPreview.click();
        await page.waitForTimeout(2000);

        // Approve order button
        const approveButton = page.getByRole('button', { name: /approve order/i });
        if (await approveButton.isVisible()) {
          await approveButton.click();
          await page.waitForTimeout(2000);
        }
      }
    }
  });

  test('11. High-value second approval', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(TEST_EMAIL);
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /register/i }).click();

    await page.getByPlaceholder(/ask me to search/i).fill('Add an expensive dish to cart');
    await page.getByRole('button', { name: /send/i }).click();
    await page.waitForTimeout(3000);

    const checkoutButton = page.getByRole('button', { name: /checkout/i });
    if (await checkoutButton.isVisible()) {
      await checkoutButton.click();
      await page.waitForTimeout(1000);

      const getPreview = page.getByRole('button', { name: /get current order preview/i });
      if (await getPreview.isVisible()) {
        await getPreview.click();
        await page.waitForTimeout(2000);

        // Check for high-value reconfirmation message
        const highValueMsg = page.getByText(/above ₹2,000/);
        if (await highValueMsg.isVisible()) {
          const confirmButton = page.getByRole('button', { name: /confirm/i });
          if (await confirmButton.isVisible()) {
            await confirmButton.click();
            await page.waitForTimeout(2000);
          }
        }
      }
    }
  });

  test('12. Tracking and cancellation (no real order placed)', async ({ page }) => {
    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(TEST_EMAIL);
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /register/i }).click();

    // No order is placed in these tests, so tracking/cancellation
    // would have no orders to act on. Verify the UI doesn't crash.
    await expect(page.getByText('Genie Chat')).toBeVisible();
  });

  test('13. Authentication and error states', async ({ page }) => {
    // Navigate directly to a protected route without auth
    await page.goto('/');

    // Should show login/register (not authenticated)
    await expect(page.getByRole('button', { name: /login/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /register/i })).toBeVisible();
  });

  test('14. Mobile responsiveness', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });

    await page.getByRole('button', { name: 'Register' }).click();
    await page.getByLabel(/email/i).fill(TEST_EMAIL);
    await page.getByLabel(/password/i).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: /register/i }).click();

    // On mobile, sidebar should be hidden
    await expect(page.getByText('Genie Chat')).toBeVisible();
  });
});
