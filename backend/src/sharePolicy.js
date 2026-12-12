const crypto = require('node:crypto');
const argon2 = require('argon2');

function generateShareToken() {
  return crypto.randomBytes(16).toString('hex');
}

function shareUrl(base, token) {
  return `${base.replace(/\/$/, '')}/s/${token}`;
}

function assertShareActive(row) {
  if (!row) {
    throw Object.assign(new Error('Link nie istnieje'), { status: 404 });
  }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    throw Object.assign(new Error('Link wygasł'), { status: 410 });
  }
}

async function assertShareAccessible(row, password) {
  assertShareActive(row);
  if (row.password_hash) {
    let ok = false;
    if (password) {
      try {
        ok = await argon2.verify(row.password_hash, String(password));
      } catch {
        ok = false;
      }
    }
    if (!ok) {
      throw Object.assign(new Error('Wymagane prawidłowe hasło'), { status: 401 });
    }
  }
}

module.exports = { generateShareToken, shareUrl, assertShareActive, assertShareAccessible };
