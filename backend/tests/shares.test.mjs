import { createRequire } from 'node:module';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const argon2 = require('argon2');
const { generateShareToken, shareUrl, assertShareAccessible } = require('../src/sharePolicy');
const active = { expires_at: '2030-01-03T00:00:00Z', password_hash: null };
const password = 'fixture-share-password';
let locked;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2030-01-02T00:00:00Z'));
  locked = { ...active, password_hash: await argon2.hash(password, { type: argon2.argon2id }) };
});
afterAll(() => vi.useRealTimers());

it('SHR-01 two generated tokens have the 32-hex format and differ', () => {
  const first = generateShareToken();
  const second = generateShareToken();
  expect(first).toMatch(/^[a-f0-9]{32}$/);
  expect(second).toMatch(/^[a-f0-9]{32}$/);
  expect(first).not.toBe(second);
});

it('SHR-02 URL has exactly one separator before /s/ with either base spelling', () => {
  const token = generateShareToken();
  const base = 'https://cloud.example.test';
  expect(shareUrl(base, token)).toBe(`${base}/s/${token}`);
  expect(shareUrl(`${base}/`, token)).toBe(`${base}/s/${token}`);
});

it('SHR-03 permits an unexpired unprotected share without a password', async () => {
  await expect(assertShareAccessible(active)).resolves.toBeUndefined();
});

it('SHR-04 rejects an unknown or revoked share row (404)', async () => {
  await expect(assertShareAccessible(undefined)).rejects.toMatchObject({ status: 404 });
});

it('SHR-05 rejects an expired share even with the correct password (410)', async () => {
  const expired = { ...locked, expires_at: '2030-01-01T00:00:00Z' };
  await expect(assertShareAccessible(expired, password)).rejects.toMatchObject({ status: 410 });
});

it.each([
  ['SHR-06 missing password', undefined],
  ['SHR-07 incorrect password', 'different-fixture'],
])('%s: protected share denies access (401)', async (_id, supplied) => {
  await expect(assertShareAccessible(locked, supplied)).rejects.toMatchObject({ status: 401 });
});

it('SHR-08 permits a protected share with the correct password', async () => {
  await expect(assertShareAccessible(locked, password)).resolves.toBeUndefined();
});

it('SHR-09 fails closed on an unreadable stored password hash (401)', async () => {
  await expect(assertShareAccessible({ ...active, password_hash: 'invalid-fixture' }, password))
    .rejects.toMatchObject({ status: 401 });
});
