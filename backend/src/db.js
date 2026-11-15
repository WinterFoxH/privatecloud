/**
 * Moduł bazy danych SQLite — Faza 3 (+ users, user_id w files).
 */
const Database = require('better-sqlite3');
const crypto = require('crypto');
const argon2 = require('argon2');
const path = require('path');
const fs = require('fs');

/** Argon2id — domyślne timeCost/memoryCost z pakietu argon2 (OWASP-friendly). */
const ARGON2_OPTS = { type: argon2.argon2id };

const dbPath = process.env.DATABASE_PATH || path.join(__dirname, '../data/cloud.db');

const dbDir = path.dirname(dbPath);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');

function columnExists(table, column) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  return cols.some((c) => c.name === column);
}

function initDb() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id            TEXT PRIMARY KEY,
      email         TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name          TEXT NOT NULL,
      role          TEXT NOT NULL DEFAULT 'user',
      created_at    TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS files (
      id           TEXT PRIMARY KEY,
      name         TEXT NOT NULL,
      mime_type    TEXT NOT NULL DEFAULT 'application/octet-stream',
      size_bytes   INTEGER NOT NULL DEFAULT 0,
      storage_path TEXT NOT NULL,
      is_folder    INTEGER NOT NULL DEFAULT 0,
      in_trash     INTEGER NOT NULL DEFAULT 0,
      synced       INTEGER NOT NULL DEFAULT 1,
      created_at   TEXT NOT NULL,
      updated_at   TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_files_in_trash ON files(in_trash);

    CREATE TABLE IF NOT EXISTS disks (
     id TEXT PRIMARY KEY,
     label TEXT NOT NULL,
     interface TEXT NOT NULL CHECK(interface IN ('USB', 'SATA')),
     mount_path TEXT NOT NULL,
     capacity_bytes INTEGER NOT NULL DEFAULT 0,
     used_bytes INTEGER NOT NULL DEFAULT 0,
     status TEXT NOT NULL DEFAULT 'pending'
     CHECK(status IN ('pending', 'active', 'offline')),
   added_at TEXT NOT NULL

   );

      CREATE INDEX IF NOT EXISTS idx_disks_status ON disks(status);

    CREATE TABLE IF NOT EXISTS shares (
      id              TEXT PRIMARY KEY,
      token           TEXT NOT NULL UNIQUE,
      file_id         TEXT NOT NULL REFERENCES files(id),
      owner_id        TEXT NOT NULL REFERENCES users(id),
      password_hash   TEXT,
      expires_at      TEXT NOT NULL,
      download_count  INTEGER NOT NULL DEFAULT 0,
      created_at      TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_shares_token ON shares(token);
    CREATE INDEX IF NOT EXISTS idx_shares_owner ON shares(owner_id);

    CREATE TABLE IF NOT EXISTS sync_jobs (
      id            TEXT PRIMARY KEY,
      user_id       TEXT NOT NULL REFERENCES users(id),
      device        TEXT NOT NULL,
      status        TEXT NOT NULL DEFAULT 'idle'
                    CHECK(status IN ('running', 'idle', 'paused', 'error')),
      progress      INTEGER NOT NULL DEFAULT 0,
      files_queued  INTEGER NOT NULL DEFAULT 0,
      last_sync     TEXT,
      created_at    TEXT NOT NULL,
      updated_at    TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sync_jobs_user ON sync_jobs(user_id);
  `);

  if (!columnExists('files', 'user_id')) {
    db.exec('ALTER TABLE files ADD COLUMN user_id TEXT REFERENCES users(id)');
    console.log('[db] Dodano kolumnę files.user_id');
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_files_user_trash ON files(user_id, in_trash);
  `);

  migrateLegacyFileOwnership();
  console.log('[db] Schemat SQLite gotowy:', dbPath);
}

function migrateLegacyFileOwnership() {
  const orphanCount = db.prepare('SELECT COUNT(*) AS c FROM files WHERE user_id IS NULL').get().c;
  if (orphanCount === 0) return;

  const jan = findUserByEmail('jan@dom.local');
  if (!jan) return;

  db.prepare('UPDATE files SET user_id = ? WHERE user_id IS NULL').run(jan.id);
  console.log(`[db] Przypisano ${orphanCount} starych plików do ${jan.email}`);
}

async function seedUsers() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  if (count > 0) return;

  const now = new Date().toISOString();
  const insert = db.prepare(`
    INSERT INTO users (id, email, password_hash, name, role, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  insert.run(
    crypto.randomUUID(),
    'jan@dom.local',
    await argon2.hash('demo1234', ARGON2_OPTS),
    'Jan Kowalski',
    'user',
    now,
  );

  insert.run(
    crypto.randomUUID(),
    'admin@cloud.local',
    await argon2.hash('admin1234', ARGON2_OPTS),
    'Admin Serwera',
    'admin',
    now,
  );

  console.log('[db] Seed użytkowników demo (Argon2id): jan@dom.local / demo1234, admin@cloud.local / admin1234');
}

function findUserByEmail(email) {
  return db.prepare('SELECT * FROM users WHERE email = ?').get(email);
}

function getUserByEmail(email) {
  return findUserByEmail(email);
}

function findUserById(id) {
  return db.prepare(
    'SELECT id, email, name, role, created_at FROM users WHERE id = ?',
  ).get(id);
}

function userToPublic(row) {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
  };
}

function seedDisks() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM disks').get().c;
  if (count > 0) return;

  const disksRoot = path.resolve(
    process.env.DISKS_ROOT || path.join(__dirname, '../../storage/disks'),
  );
  if (!fs.existsSync(disksRoot)) {
    fs.mkdirSync(disksRoot, { recursive: true });
  }

  const now = new Date().toISOString();
  const insert = db.prepare(`
    INSERT INTO disks (id, label, interface, mount_path, capacity_bytes, used_bytes, status, added_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const demos = [
    ['SSD Systemowy', 'SATA', 'disk-ssd-system', 500e9, 312e9, 'active'],
    ['HDD Archiwum', 'SATA', 'disk-hdd-archive', 2000e9, 1450e9, 'active'],
    ['USB Backup', 'USB', 'disk-usb-backup', 1000e9, 0, 'pending'],
  ];

  for (const [label, iface, mountPath, cap, used, status] of demos) {
    insert.run(crypto.randomUUID(), label, iface, mountPath, cap, used, status, now);
    fs.mkdirSync(path.join(disksRoot, mountPath), { recursive: true });
  }

  console.log('[db] Seed dysków demo (3 wolumeny)');
}

function seedSyncJobs() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM sync_jobs').get().c;
  if (count > 0) return;

  const jan = findUserByEmail('jan@dom.local');
  const admin = findUserByEmail('admin@cloud.local');
  if (!jan) return;

  const now = new Date().toISOString();
  const insert = db.prepare(`
    INSERT INTO sync_jobs (id, user_id, device, status, progress, files_queued, last_sync, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insert.run(crypto.randomUUID(), jan.id, 'Android — Pixel', 'running', 35, 12, now, now, now);
  insert.run(crypto.randomUUID(), jan.id, 'Laptop — Arch', 'idle', 100, 0, now, now, now);
  if (admin) {
    insert.run(crypto.randomUUID(), admin.id, 'Tablet — iPad', 'paused', 20, 5, now, now, now);
  }

  console.log('[db] Seed sync_jobs demo');
}

module.exports = {
  db,
  initDb,
  seedUsers,
  seedDisks,
  seedSyncJobs,
  getUserByEmail,
  findUserByEmail,
  findUserById,
  userToPublic,
  ARGON2_OPTS,
};
