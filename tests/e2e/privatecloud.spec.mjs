import { randomUUID } from 'node:crypto';
import { text } from 'node:stream/consumers';
import { expect, test } from '@playwright/test';
import { api, ui } from './origins.mjs';

const user = { email: 'jan@dom.local', password: 'demo1234' };
const admin = { email: 'admin@cloud.local', password: 'admin1234' };

function responseTo(page, path, method = 'GET') {
  return page.waitForResponse(r => r.url() === `${api}${path}` && r.request().method() === method);
}

async function submitLogin(page, { email, password }) {
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Hasło').fill(password);
  const response = responseTo(page, '/api/auth/login', 'POST');
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  return response;
}

test('E2E-01 user login, protected files, session restore, admin denial and logout', async ({ page, request }) => {
  await page.goto('/files');
  await expect(page).toHaveURL(/\/login$/);
  const files = responseTo(page, '/api/files');
  const response = await submitLogin(page, user);
  expect(response.status()).toBe(200);
  const { accessToken, user: identity } = await response.json();
  expect(identity).toMatchObject({ email: user.email, role: 'user' });
  expect((await files).status()).toBe(200);
  await expect(page).toHaveURL(/\/files$/);
  await expect(page.getByRole('heading', { name: 'Zarządzanie plikami' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Dashboard' })).toHaveCount(0);
  const denied = await request.get(`${api}/api/admin/metrics`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  expect(denied.status()).toBe(403);

  const me = responseTo(page, '/api/auth/me');
  await page.reload();
  expect((await me).status()).toBe(200);
  await expect(page.getByText('Jan Kowalski', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Wyloguj' }).click();
  await page.goto('/files');
  await expect(page).toHaveURL(/\/login$/);
});

test('E2E-02 wrong password returns 401, displays the error and creates no session', async ({ page }) => {
  await page.goto('/login');
  const response = await submitLogin(page, { ...user, password: 'incorrect-fixture' });
  expect(response.status()).toBe(401);
  expect(await response.json()).not.toHaveProperty('accessToken');
  await expect(page.getByText('Nieprawidłowy e-mail lub hasło')).toBeVisible();
  await page.goto('/files');
  await expect(page).toHaveURL(/\/login$/);
});

test('E2E-03 administrator login opens the dashboard with real protected metrics', async ({ page }) => {
  await page.goto('/login');
  const metrics = responseTo(page, '/api/admin/metrics');
  const response = await submitLogin(page, admin);
  expect(response.status()).toBe(200);
  expect((await response.json()).user.role).toBe('admin');
  expect((await metrics).status()).toBe(200);
  await expect(page).toHaveURL(/\/admin\/dashboard$/);
  await expect(page.getByRole('heading', { name: 'Dashboard stanu systemu' })).toBeVisible();
  await expect(page.getByText('CPU', { exact: true })).toBeVisible();
});

test('E2E-04 share ownership, protected public download, counter and revocation', async ({ page, request, browser }) => {
  await page.goto('/login');
  expect((await submitLogin(page, user)).status()).toBe(200);
  const name = `fixture-${randomUUID()}.txt`;
  const contents = 'PrivateCloud disposable test fixture.\n';
  const password = 'public-share-fixture';
  await page.locator('input[type=file]').setInputFiles({
    name, mimeType: 'text/plain', buffer: Buffer.from(contents),
  });
  await expect(page.getByRole('cell', { name, exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Udostępnianie' }).click();
  await page.getByRole('combobox', { name: 'Plik' }).selectOption({ label: name });
  await page.getByLabel('Hasło (opcjonalne)').fill(password);
  await page.getByRole('spinbutton', { name: 'TTL (dni)' }).fill('2');
  const expectedExpiry = () => new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const earliestExpiry = expectedExpiry();
  const created = responseTo(page, '/api/shares', 'POST');
  await page.getByRole('button', { name: 'Utwórz link' }).click();
  const response = await created;
  expect(response.status()).toBe(201);
  const { share } = await response.json();
  expect([earliestExpiry, expectedExpiry()]).toContain(share.expiresAt);
  expect(share.token).toMatch(/^[a-f0-9]{32}$/);
  expect(share.url).toBe(`${ui}/s/${share.token}`);
  const row = page.getByRole('row').filter({ hasText: name });
  await expect(row.getByRole('cell', { name: share.url, exact: true })).toBeVisible();

  // The other seeded identity is an administrator; ownership still applies.
  const other = await request.post(`${api}/api/auth/login`, { data: admin });
  expect(other.status()).toBe(200);
  const headers = { Authorization: `Bearer ${(await other.json()).accessToken}` };
  const list = await request.get(`${api}/api/shares`, { headers });
  expect(list.status()).toBe(200);
  expect((await list.json()).shares.map(s => s.id)).not.toContain(share.id);
  expect((await request.post(`${api}/api/shares`, { headers, data: { fileId: share.fileId } })).status()).toBe(404);
  expect((await request.delete(`${api}/api/shares/${share.id}`, { headers })).status()).toBe(404);

  const publicApi = `${api}/api/s/${share.token}`;
  expect((await request.get(`${publicApi}/download`)).status()).toBe(401);
  const guest = await browser.newContext();
  try {
    const publicPage = await guest.newPage();
    await publicPage.goto(share.url);
    await expect(publicPage.getByText(name, { exact: true })).toBeVisible();
    await publicPage.getByLabel('Hasło').fill('incorrect-fixture');
    await publicPage.getByRole('button', { name: 'Pokaż podgląd' }).click();
    await expect(publicPage.getByText('Wymagane prawidłowe hasło')).toBeVisible();
    await expect(publicPage.getByRole('button', { name: 'Pobierz' })).toHaveCount(0);
    await publicPage.getByLabel('Hasło').fill(password);
    await publicPage.getByRole('button', { name: 'Pokaż podgląd' }).click();
    const ready = publicPage.getByRole('button', { name: 'Pobierz' });
    await expect(ready).toBeVisible();
    expect((await (await request.get(publicApi)).json()).downloads).toBe(0);
    const downloaded = publicPage.waitForEvent('download');
    await ready.click();
    const download = await downloaded;
    expect(download.suggestedFilename()).toBe(name);
    expect(await text(await download.createReadStream())).toBe(contents);
    expect((await (await request.get(publicApi)).json()).downloads).toBe(1);
    await row.getByRole('button', { name: 'Usuń' }).click();
    await expect(row).toHaveCount(0);
    await publicPage.reload();
    await expect(publicPage.getByText('Link nie istnieje')).toBeVisible();
    expect((await request.get(`${publicApi}/download`, {
      headers: { 'X-Share-Password': password },
    })).status()).toBe(404);
  } finally {
    await guest.close();
  }
});

test('E2E-05 file search, category filtering, quick preview and confirmed deletion', async ({ page }) => {
  await page.goto('/login');
  expect((await submitLogin(page, user)).status()).toBe(200);
  await expect(page).toHaveURL(/\/files$/);

  const token = randomUUID().slice(0, 8);
  const name = `notatka-${token}.txt`;
  const contents = `Podgląd testowy ${token}\n`;

  await page.locator('input[type=file]').setInputFiles({
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from(contents),
  });
  await expect(page.getByRole('cell', { name, exact: true })).toBeVisible();

  const searchInput = page.getByRole('searchbox', { name: 'Szukaj plików' });
  await searchInput.fill(token);
  await expect(page.getByRole('cell', { name, exact: true })).toBeVisible();

  // Category mismatch -> empty search state
  await page.getByRole('button', { name: 'Obrazy' }).click();
  await expect(page.getByText('Brak pasujących plików')).toBeVisible();

  // Switch to matching category -> visible again
  await page.getByRole('button', { name: 'Dokumenty' }).click();
  await expect(page.getByRole('cell', { name, exact: true })).toBeVisible();

  // Quick preview modal renders text content
  await page.getByRole('button', { name: `Podgląd ${name}` }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(`Podgląd testowy ${token}`)).toBeVisible();
  await dialog.getByRole('button', { name: 'Zamknij podgląd' }).click();
  await expect(dialog).toHaveCount(0);

  // Confirmed deletion cleans up the disposable fixture
  await page.getByRole('button', { name: `Usuń ${name}` }).click();
  const confirmDialog = page.getByRole('dialog');
  await expect(confirmDialog.getByText('Usunąć plik?')).toBeVisible();
  await confirmDialog.getByRole('button', { name: 'Usuń plik' }).click();
  await expect(page.getByRole('cell', { name, exact: true })).toHaveCount(0);
});

test('E2E-06 local AI assistant indexes uploaded text file and answers Polish natural-language query', async ({ page }) => {
  await page.goto('/login');
  expect((await submitLogin(page, user)).status()).toBe(200);
  await expect(page).toHaveURL(/\/files$/);

  const token = randomUUID().slice(0, 8);
  const name = `notatka-ai-${token}.txt`;
  const uniquePhrase = `bursztynowy_latarnik_${token}`;
  const contents = `Raport z wyprawy nad Bałtyk. Unikalny kod ekspedycji: ${uniquePhrase}.\n`;

  await page.locator('input[type=file]').setInputFiles({
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from(contents),
  });
  await expect(page.getByRole('cell', { name, exact: true })).toBeVisible();

  // Open Asystent AI panel via modeSlot toggle
  const statusReq = responseTo(page, '/api/ai/status');
  await page.getByRole('button', { name: 'Asystent AI' }).click();
  expect((await statusReq).status()).toBe(200);

  const aiPanel = page.getByRole('region', { name: 'Asystent AI — lokalne wyszukiwanie plików' });
  await expect(aiPanel).toBeVisible();

  // Trigger manual indexing
  const indexReq = responseTo(page, '/api/ai/index', 'POST');
  await aiPanel.getByRole('button', { name: 'Indeksuj pliki' }).click();
  expect((await indexReq).status()).toBe(200);

  // Ask natural-language Polish question referencing content inside the uploaded file
  const queryReq = responseTo(page, '/api/ai/query', 'POST');
  await aiPanel.getByLabel('Zapytaj Asystenta AI').fill(`Znajdź plik zawierający ${uniquePhrase}`);
  await aiPanel.getByRole('button', { name: 'Zapytaj' }).click();
  expect((await queryReq).status()).toBe(200);

  // Grounded Polish answer + matched file appear
  await expect(aiPanel.getByText(/Dopasowań:\s*1/)).toBeVisible();
  const matchedBtn = aiPanel.getByRole('button', { name: new RegExp(name) });
  await expect(matchedBtn).toBeVisible();

  // Clicking the matched file opens FilePreviewModal with content
  await matchedBtn.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(uniquePhrase)).toBeVisible();
  await dialog.getByRole('button', { name: 'Zamknij podgląd' }).click();
  await expect(dialog).toHaveCount(0);

  // Clean up disposable fixture
  await page.getByRole('button', { name: `Usuń ${name}` }).click();
  const confirmDialog = page.getByRole('dialog');
  await confirmDialog.getByRole('button', { name: 'Usuń plik' }).click();
  await expect(page.getByRole('cell', { name, exact: true })).toHaveCount(0);
});
