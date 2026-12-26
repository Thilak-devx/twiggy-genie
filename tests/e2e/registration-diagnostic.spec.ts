import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';

test('registration diagnostic captures browser and API evidence without storing credentials', async ({ page, request }) => {
  const evidenceDirectory = path.resolve(
    process.env.PLAYWRIGHT_EVIDENCE_DIR ?? 'evaluation/browser-evidence/registration-diagnostic',
  );
  mkdirSync(evidenceDirectory, { recursive: true });
  const evidence: Record<string, unknown> = {
    consoleErrors: [],
    pageErrors: [],
    failedRequests: [],
    responseStatuses: [],
  };
  page.on('console', (message) => {
    if (message.type() === 'error') (evidence.consoleErrors as string[]).push(message.text().slice(0, 300));
  });
  page.on('pageerror', (error) => (evidence.pageErrors as string[]).push(error.message.slice(0, 300)));
  page.on('requestfailed', (requestEvent) => {
    (evidence.failedRequests as unknown[]).push({
      method: requestEvent.method(),
      url: new URL(requestEvent.url()).pathname,
      failure: requestEvent.failure()?.errorText ?? 'unknown',
    });
  });
  page.on('response', (response) => {
    (evidence.responseStatuses as unknown[]).push({
      method: response.request().method(),
      url: new URL(response.url()).pathname,
      status: response.status(),
    });
    if (new URL(response.url()).pathname === '/api/auth/register') {
      evidence.registrationStatus = response.status();
    }
  });

  await page.context().tracing.start({ screenshots: false, snapshots: false, sources: false });
  const pageLoad = await page.goto('http://127.0.0.1:5173');
  evidence.pageLoadStatus = pageLoad?.status() ?? null;
  evidence.documentReadyState = await page.evaluate(() => document.readyState);
  evidence.reactRoot = await page.locator('#root').evaluate((root) => ({
    childCount: root.childElementCount,
    textPresent: Boolean(root.textContent?.trim()),
  }));
  await page.screenshot({ path: path.join(evidenceDirectory, 'page-load.png'), fullPage: true });

  const initialRegister = page.getByRole('button', { name: 'Register', exact: true });
  evidence.registerButton = {
    role: 'button',
    accessibleName: 'Register',
    count: await initialRegister.count(),
    visible: await initialRegister.isVisible(),
    enabled: await initialRegister.isEnabled(),
  };
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  evidence.loginFormVisible = await page.getByLabel('Email', { exact: true }).count() > 0;
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await initialRegister.click();
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  evidence.registrationFormVisible = true;
  evidence.formInputs = await page.locator('input').evaluateAll((inputs) => inputs.map((input) => {
    const element = input as HTMLInputElement;
    return {
      type: element.type,
      label: Array.from(element.labels ?? []).map((label) => label.textContent?.trim()).filter(Boolean).join(' '),
      placeholder: element.placeholder,
      required: element.required,
    };
  }));
  await page.screenshot({ path: path.join(evidenceDirectory, 'registration-form.png'), fullPage: true });
  await page.context().tracing.stop({ path: path.join(evidenceDirectory, 'registration-open.trace.zip') });

  const health = await page.evaluate(async () => {
    const response = await fetch('http://127.0.0.1:3000/health');
    return { status: response.status, body: await response.json() };
  }).catch((error: Error) => ({ status: null, error: error.message }));
  const ready = await page.evaluate(async () => {
    const response = await fetch('http://127.0.0.1:3000/ready');
    return { status: response.status, body: await response.json() };
  }).catch((error: Error) => ({ status: null, error: error.message }));
  evidence.browserHealth = health;
  evidence.browserReadiness = ready;

  const email = `registration-diagnostic-${Date.now()}@example.invalid`;
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill('DisposableOnly-7293!');
  await page.getByLabel('Delivery Address', { exact: true }).fill('42 Disposable Test Street');
  await page.getByLabel('City', { exact: true }).fill('Bengaluru');
  const registrationResponsePromise = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/auth/register');
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  const registrationResponse = await registrationResponsePromise;
  const registrationBody = await registrationResponse.json().catch(() => ({}));
  evidence.registration = {
    status: registrationResponse.status(),
    responseKeys: Object.keys(registrationBody).sort(),
    hasAccessToken: typeof registrationBody.accessToken === 'string',
    hasUser: Boolean(registrationBody.user),
  };
  evidence.authenticatedApplicationVisible = await page.getByText('Genie Chat', { exact: true }).isVisible().catch(() => false);
  await page.screenshot({ path: path.join(evidenceDirectory, 'after-registration.png'), fullPage: true });

  const apiEmail = `registration-api-diagnostic-${Date.now()}@example.invalid`;
  const apiRegistration = await request.post('http://127.0.0.1:3000/api/auth/register', {
    data: { email: apiEmail, password: 'DisposableOnly-8294!', address: '88 Disposable API Street', city: 'Pune', lat: 18.5204, lng: 73.8567 },
  });
  const apiBody = await apiRegistration.json().catch(() => ({}));
  const apiProfile = typeof apiBody.accessToken === 'string'
    ? await request.get('http://127.0.0.1:3000/api/auth/profile', { headers: { Authorization: `Bearer ${apiBody.accessToken}` } })
    : null;
  const profileBody = apiProfile ? await apiProfile.json().catch(() => ({})) : {};
  const profileUpdate = typeof apiBody.accessToken === 'string'
    ? await request.patch('http://127.0.0.1:3000/api/auth/profile', {
      headers: { Authorization: `Bearer ${apiBody.accessToken}` },
      data: { city: 'Chennai' },
    })
    : null;
  const updatedProfileResponse = typeof apiBody.accessToken === 'string'
    ? await request.get('http://127.0.0.1:3000/api/auth/profile', { headers: { Authorization: `Bearer ${apiBody.accessToken}` } })
    : null;
  const updatedProfileBody = updatedProfileResponse ? await updatedProfileResponse.json().catch(() => ({})) : {};
  evidence.directApiRegistration = {
    status: apiRegistration.status(),
    responseKeys: Object.keys(apiBody).sort(),
    hasAccessToken: typeof apiBody.accessToken === 'string',
    profileStatus: apiProfile?.status() ?? null,
    persistedCity: profileBody.profile?.city ?? null,
    profileUpdateStatus: profileUpdate?.status() ?? null,
    persistedCityAfterUpdate: updatedProfileBody.profile?.city ?? null,
  };

  const noCityEmail = `registration-no-city-diagnostic-${Date.now()}@example.invalid`;
  const noCityContext = await page.context().browser()!.newContext();
  const noCityPage = await noCityContext.newPage();
  await noCityPage.goto('http://127.0.0.1:5173');
  await noCityPage.getByRole('button', { name: 'Register', exact: true }).click();
  await noCityPage.getByLabel('Email', { exact: true }).fill(noCityEmail);
  await noCityPage.getByLabel('Password', { exact: true }).fill('DisposableOnly-9295!');
  await noCityPage.getByLabel('Delivery Address', { exact: true }).fill('90 Disposable No City Street');
  const noCityUiResponsePromise = noCityPage.waitForResponse((response) => new URL(response.url()).pathname === '/api/auth/register');
  await noCityPage.getByRole('button', { name: 'Register', exact: true }).click();
  const noCityUiResponse = await noCityUiResponsePromise;
  evidence.registrationWithoutCity = { status: noCityUiResponse.status() };
  await noCityContext.close();

  const noCityApiRegistration = await request.post('http://127.0.0.1:3000/api/auth/register', {
    data: { email: `registration-no-city-api-${Date.now()}@example.invalid`, password: 'DisposableOnly-0396!', address: '91 Disposable API Street' },
  });
  const noCityApiBody = await noCityApiRegistration.json().catch(() => ({}));
  const noCityProfileResponse = typeof noCityApiBody.accessToken === 'string'
    ? await request.get('http://127.0.0.1:3000/api/auth/profile', { headers: { Authorization: `Bearer ${noCityApiBody.accessToken}` } })
    : null;
  const noCityProfileBody = noCityProfileResponse ? await noCityProfileResponse.json().catch(() => ({})) : {};
  evidence.directApiRegistrationWithoutCity = {
    status: noCityApiRegistration.status(),
    profileStatus: noCityProfileResponse?.status() ?? null,
    persistedCity: noCityProfileBody.profile?.city ?? null,
  };

  writeFileSync(path.join(evidenceDirectory, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  expect(registrationResponse.status()).toBe(201);
  expect(evidence.authenticatedApplicationVisible).toBe(true);
  expect(evidence.loginFormVisible).toBe(true);
  expect(apiRegistration.status()).toBe(201);
  expect(profileBody.profile?.city).toBe('pune');
  expect(profileUpdate?.status()).toBe(200);
  expect(updatedProfileBody.profile?.city).toBe('chennai');
  expect(noCityUiResponse.status()).toBe(201);
  expect(noCityApiRegistration.status()).toBe(201);
  expect(noCityProfileResponse?.status()).toBe(200);
  expect(noCityProfileBody.profile?.city).toBe('');
});
