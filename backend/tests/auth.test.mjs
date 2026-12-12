import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const jwt = require('jsonwebtoken');
const secret = randomBytes(32).toString('hex');
const claims = { sub: 'fixture-owner', email: 'owner@example.test', name: 'Owner', role: 'user' };
let verifyToken, requireAdmin;

beforeAll(() => {
  vi.stubEnv('JWT_SECRET', secret);
  ({ verifyToken, requireAdmin } = require('../src/middleware/auth'));
});
afterAll(() => vi.unstubAllEnvs());

function invoke(middleware, req) {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  const next = vi.fn();
  middleware(req, res, next);
  return { req, res, next };
}

it('JWT-01 accepts the signed bearer token and forwards only the public identity', () => {
  const token = jwt.sign(claims, secret, { expiresIn: '5m' });
  const { req, res, next } = invoke(verifyToken, { headers: { authorization: `Bearer ${token}` } });
  expect(req.user).toEqual({ id: claims.sub, email: claims.email, name: claims.name, role: 'user' });
  expect(next).toHaveBeenCalledOnce();
  expect(res.status).not.toHaveBeenCalled();
});

it.each([
  ['JWT-02 missing header', undefined, 'Brak tokena autoryzacji'],
  ['JWT-03 wrong scheme', 'Basic fixture', 'Brak tokena autoryzacji'],
  ['JWT-04 blank bearer', 'Bearer   ', 'Brak tokena autoryzacji'],
  ['JWT-05 malformed token', 'Bearer not-a-token', 'Nieprawidłowy token'],
  ['JWT-06 unrelated signing key', `Bearer ${jwt.sign(claims, 'unrelated-fixture')}`, 'Nieprawidłowy token'],
  ['JWT-07 expired token', `Bearer ${jwt.sign(claims, secret, { expiresIn: -60 })}`, 'Token wygasł'],
])('%s: rejects before setting an identity or calling next', (_id, authorization, error) => {
  const { req, res, next } = invoke(verifyToken, { headers: authorization ? { authorization } : {} });
  expect(res.status).toHaveBeenCalledWith(401);
  expect(res.json).toHaveBeenCalledWith({ error });
  expect(req.user).toBeUndefined();
  expect(next).not.toHaveBeenCalled();
});

it.each([
  ['PERM-01 no identity', {}],
  ['PERM-02 ordinary user', { user: { role: 'user' } }],
])('%s: denies access to the administrator handler', (_id, req) => {
  const { res, next } = invoke(requireAdmin, req);
  expect(res.status).toHaveBeenCalledWith(403);
  expect(next).not.toHaveBeenCalled();
});

it('PERM-03 allows an administrator through the role check', () => {
  const { res, next } = invoke(requireAdmin, { user: { role: 'admin' } });
  expect(next).toHaveBeenCalledOnce();
  expect(res.status).not.toHaveBeenCalled();
});
