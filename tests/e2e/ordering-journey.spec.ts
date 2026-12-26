import { expect, test, type Page } from '@playwright/test';

const password = 'OrderingJourney-Only-83!';
const newEmail = () => `ordering-${Date.now()}-${Math.random().toString(36).slice(2, 9)}@example.invalid`;

async function register(page: Page): Promise<string> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await page.getByLabel('Email', { exact: true }).fill(newEmail());
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Delivery Address', { exact: true }).fill('42 Ordering Journey Street');
  await page.getByLabel('City', { exact: true }).fill('Bengaluru');
  const responsePromise = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/auth/register');
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  const response = await responsePromise;
  expect(response.status()).toBe(201);
  const body = await response.json();
  await expect(page.getByText('Genie Chat', { exact: true })).toBeVisible();
  return body.accessToken as string;
}

async function addDishThroughAgent(page: Page, dishId: string): Promise<string> {
  await page.getByPlaceholder(/ask me to search/i).fill(`Add dish ${dishId} to my cart`);
  const responsePromise = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/agent/stream' && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: /send/i }).click();
  const response = await responsePromise;
  const stream = await response.text();
  expect(response.status(), stream).toBe(200);
  expect(stream).toContain('"toolName":"add_to_cart"');
  expect(stream).toContain('"type":"tool_result"');
  return stream;
}

async function openPreview(page: Page): Promise<Record<string, any>> {
  await page.getByRole('button', { name: 'Checkout', exact: true }).click();
  const responsePromise = page.waitForResponse((response) => {
    const request = response.request();
    return new URL(response.url()).pathname === '/mcp' && request.postData()?.includes('"name":"preview_order"') === true;
  });
  await page.getByRole('button', { name: 'Get current order preview', exact: true }).click();
  const response = await responsePromise;
  expect(response.status()).toBe(200);
  const rpc = await response.json();
  return JSON.parse(rpc.result.content[0].text) as Record<string, any>;
}

async function browserApi(page: Page, token: string, url: string, method: string, body?: unknown) {
  return page.evaluate(async ({ token, url, method, body }) => {
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json().catch(() => ({})) };
  }, { token, url, method, body });
}

test.describe('Complete disposable ordering journey', () => {
  test('cart adds multiple same-restaurant dishes, updates, removes, and restores after reload', async ({ page }) => {
    await register(page);
    const cart = page.getByRole('region', { name: 'Cart' });

    await addDishThroughAgent(page, 'D0001');
    await expect(cart.getByText('Mysore Masala Dosa', { exact: true })).toBeVisible();
    await expect(cart.getByText('From Chaat Hub 1', { exact: true })).toBeVisible();

    await addDishThroughAgent(page, 'D0003');
    await expect(cart.getByText('Rava Upma', { exact: true })).toBeVisible();
    await expect(cart.getByText('2 items', { exact: true })).toBeVisible();

    await cart.getByRole('button', { name: 'Increase Mysore Masala Dosa quantity' }).click();
    await expect(cart.getByText('₹343 × 2 = ₹686', { exact: true })).toBeVisible();
    await expect(cart.getByText('From Chaat Hub 1', { exact: true })).toBeVisible();

    await page.reload();
    await expect(page.getByText('Genie Chat', { exact: true })).toBeVisible();
    const restoredCart = page.getByRole('region', { name: 'Cart' });
    await expect(restoredCart.getByText('Mysore Masala Dosa', { exact: true })).toBeVisible();
    await expect(restoredCart.getByText('Rava Upma', { exact: true })).toBeVisible();
    await expect(restoredCart.getByText('3 items', { exact: true })).toBeVisible();

    await restoredCart.getByRole('button', { name: 'Remove Rava Upma' }).click();
    await expect(restoredCart.getByText('Rava Upma', { exact: true })).toHaveCount(0);
    await expect(restoredCart.getByText('2 items', { exact: true })).toBeVisible();
  });

  test('server preview, explicit ordinary approval, tracking, isolation, replay rejection, and cancellation', async ({ page }) => {
    const token = await register(page);
    await addDishThroughAgent(page, 'D0001');

    const preview = await openPreview(page);
    expect(preview.restaurant).toEqual({ id: 'R001', name: 'Chaat Hub 1' });
    expect(preview.items).toEqual([
      expect.objectContaining({ dishId: 'D0001', dishName: 'Mysore Masala Dosa', quantity: 1, unitPrice: 343, lineTotal: 343 }),
    ]);
    expect(preview.total).toBe(343);
    expect(preview.delivery_address).toBe('42 Ordering Journey Street');
    expect(preview.eta_minutes).toBeGreaterThanOrEqual(10);
    expect(preview.eta_minutes).toBeLessThanOrEqual(60);
    expect(preview.requires_reconfirmation).toBe(false);

    const pendingPlacement = await browserApi(page, token, '/api/orders/place', 'POST', { confirmationId: preview.confirmation_id });
    expect(pendingPlacement.status).toBe(409);
    expect(pendingPlacement.body.code).toBe('INVALID_CONFIRMATION');

    await page.getByRole('button', { name: 'Approve order', exact: true }).click();
    await expect(page.getByText('Order placed successfully', { exact: true })).toBeVisible();
    await expect(page.getByText('Order status: PLACED', { exact: true })).toBeVisible();

    const orderIdMatch = (await page.locator('[role="status"]').innerText()).match(/Order ([0-9a-f-]{36}) at/);
    expect(orderIdMatch).not.toBeNull();
    const orderId = orderIdMatch![1];

    const replay = await browserApi(page, token, '/api/orders/place', 'POST', { confirmationId: preview.confirmation_id });
    expect(replay.status).toBe(409);

    const otherUser = await page.evaluate(async () => {
      const response = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: `other-order-${Date.now()}@example.invalid`, password: 'OtherOrdering-Only-83!',
          address: 'Other Street', city: 'Bengaluru', lat: 12.9716, lng: 77.5946,
          diet: 'VEG', allergens: [], defaultBudget: 10000,
        }),
      });
      return { status: response.status, body: await response.json() };
    });
    expect(otherUser.status).toBe(201);
    const crossUserTrack = await browserApi(page, otherUser.body.accessToken, `/api/orders/${orderId}`, 'GET');
    expect(crossUserTrack.status).toBe(403);

    await page.getByRole('button', { name: 'Track order', exact: true }).click();
    await expect(page.getByText(/^Order status: (PLACED|ACCEPTED)$/)).toBeVisible();
    await page.getByRole('button', { name: 'Cancel order', exact: true }).click();
    await expect(page.getByText('Order status: CANCELLED', { exact: true })).toBeVisible();
    const cancelledAgain = await browserApi(page, token, `/api/orders/${orderId}/cancel`, 'POST');
    expect(cancelledAgain.status).toBe(409);
  });

  test('high-value order requires two distinct approvals before placement', async ({ page }) => {
    await register(page);
    await addDishThroughAgent(page, 'D0001');
    const cart = page.getByRole('region', { name: 'Cart' });
    const increase = cart.getByRole('button', { name: 'Increase Mysore Masala Dosa quantity' });
    for (let quantity = 1; quantity < 6; quantity += 1) await increase.click();
    await expect(cart.getByText('₹343 × 6 = ₹2,058', { exact: true })).toBeVisible();

    const preview = await openPreview(page);
    expect(preview.total).toBe(2058);
    expect(preview.requires_reconfirmation).toBe(true);
    await page.getByRole('button', { name: 'Approve order', exact: true }).click();
    await expect(page.getByText('This order is above ₹2,000. Confirm this amount once more to continue.')).toBeVisible();
    await expect(page.getByText('Order placed successfully', { exact: true })).toHaveCount(0);

    await page.getByRole('button', { name: /Confirm/ }).click();
    await expect(page.getByText('Order placed successfully', { exact: true })).toBeVisible();
  });

  test('cart mutation invalidates an old preview and concurrent placement is single-use', async ({ page }) => {
    const token = await register(page);
    await addDishThroughAgent(page, 'D0001');
    const stalePreview = await openPreview(page);
    const changedCart = await browserApi(page, token, '/api/cart/items/D0001', 'PATCH', { quantity: 2 });
    expect(changedCart.status).toBe(200);
    const changedApproval = await browserApi(page, token, `/api/orders/${stalePreview.confirmation_id}/approve`, 'POST', { stage: 'INITIAL' });
    expect(changedApproval.status).toBe(409);

    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.reload();
    await expect(page.getByText('Genie Chat', { exact: true })).toBeVisible();
    const freshPreview = await openPreview(page);
    expect(freshPreview.total).toBe(686);
    const approval = await browserApi(page, token, `/api/orders/${freshPreview.confirmation_id}/approve`, 'POST', { stage: 'INITIAL' });
    expect(approval.status).toBe(200);

    const placements = await Promise.all([
      browserApi(page, token, '/api/orders/place', 'POST', { confirmationId: freshPreview.confirmation_id }),
      browserApi(page, token, '/api/orders/place', 'POST', { confirmationId: freshPreview.confirmation_id }),
    ]);
    expect(placements.map((result) => result.status).sort()).toEqual([201, 409]);
    const replay = await browserApi(page, token, '/api/orders/place', 'POST', { confirmationId: freshPreview.confirmation_id });
    expect(replay.status).toBe(409);
  });

  test('lifecycle simulator advances a placed order and tracking shows the new status', async ({ page }) => {
    await register(page);
    await addDishThroughAgent(page, 'D0001');
    await openPreview(page);
    await page.getByRole('button', { name: 'Approve order', exact: true }).click();
    await expect(page.getByText('Order placed successfully', { exact: true })).toBeVisible();
    await expect(page.getByText('Order status: PLACED', { exact: true })).toBeVisible();

    await page.waitForTimeout(2200);
    await page.getByRole('button', { name: 'Track order', exact: true }).click();
    await expect(page.getByText('Order status: ACCEPTED', { exact: true })).toBeVisible();
  });
});
