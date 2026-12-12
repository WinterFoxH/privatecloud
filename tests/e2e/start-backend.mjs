import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { api, ui } from './origins.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const run = mkdtempSync(path.join(root, 'node_modules/.privatecloud-e2e-'));
let db;
process.chdir(run); // dotenv must not read the developer's .env
process.on('exit', () => {
  if (db?.open) db.close();
  process.chdir(root);
  rmSync(run, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => process.exit(0));
}

Object.assign(process.env, {
  DATABASE_PATH: path.join(run, 'fixture.db'),
  STORAGE_ROOT: path.join(run, 'uploads'),
  DISKS_ROOT: path.join(run, 'disks'),
  JWT_SECRET: randomBytes(32).toString('hex'),
  JWT_EXPIRES_IN: '10m',
  CORS_ORIGINS: ui,
  PUBLIC_BASE_URL: ui,
  BIND_ADDRESS: new URL(api).hostname,
  PORT: new URL(api).port,
});
({ db } = (await import('../../backend/src/db.js')).default);
await import('../../backend/src/index.js');
