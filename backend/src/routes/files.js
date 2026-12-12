/**
 * Trasy REST dla operacji na plikach — Faza 3 (izolacja per user).
 */
const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const { db, findUserByEmail } = require('../db');
const { guessFileType, filterAndSortFiles } = require('../fileQuery');
const { getActiveStorageRoot, getFallbackStorageRoot } = require('../storagePool');
const { indexFileRecord } = require('../aiAssistant');

const router = express.Router();

function getUserStorageRoot(userId) {
  const dir = path.join(getActiveStorageRoot(), userId);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function resolveExistingFilePath(userId, storagePath) {
  const primary = path.join(getActiveStorageRoot(), userId, storagePath);
  if (fs.existsSync(primary)) return primary;

  const fallback = path.join(getFallbackStorageRoot(), userId, storagePath);
  if (fallback !== primary && fs.existsSync(fallback)) return fallback;

  return primary;
}

function migrateLegacyStorage() {
  const legacyDir = path.join(getFallbackStorageRoot(), 'default');
  if (!fs.existsSync(legacyDir)) return;

  const jan = findUserByEmail('jan@dom.local');
  if (!jan) return;

  const userDir = path.join(getFallbackStorageRoot(), jan.id);
  if (!fs.existsSync(userDir)) {
    fs.mkdirSync(userDir, { recursive: true });
  }
  let moved = 0;

  for (const file of fs.readdirSync(legacyDir)) {
    const src = path.join(legacyDir, file);
    if (!fs.statSync(src).isFile()) continue;

    const dest = path.join(userDir, file);
    if (!fs.existsSync(dest)) {
      fs.renameSync(src, dest);
      moved++;
    }
  }

  if (moved > 0) {
    console.log(`[files] Przeniesiono ${moved} plików z default/ do ${jan.id}/`);
  }
}

migrateLegacyStorage();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 },
});

function sanitizeFilename(name) {
  const base = path.basename(name);
  return base.replace(/[^\w.\-() ]+/g, '_') || 'unnamed';
}

function rowToJson(row) {
  return {
    id: row.id,
    name: row.name,
    type: guessFileType(row.name, row.mime_type),
    mimeType: row.mime_type || 'application/octet-stream',
    sizeBytes: row.size_bytes,
    modifiedAt: row.updated_at,
    synced: row.synced === 1,
    inTrash: row.in_trash === 1,
    path: '/',
  };
}

router.get('/', (req, res, next) => {
  try {
    const rows = db
      .prepare(`
        SELECT * FROM files
        WHERE user_id = ? AND in_trash = 0 AND is_folder = 0
        ORDER BY updated_at DESC
      `)
      .all(req.user.id);
    const matched = filterAndSortFiles(rows, req.query);
    const files = matched.map(rowToJson);
    res.json({ files, total: files.length });
  } catch (err) {
    next(err);
  }
});

router.post('/upload', upload.single('file'), (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Brak pliku w polu "file"' });
    }

    const userId = req.user.id;
    const storageRoot = getUserStorageRoot(userId);
    const id = uuidv4();
    const safeName = sanitizeFilename(req.file.originalname);
    const diskFilename = `${id}_${safeName}`;
    const storagePath = diskFilename;
    const absolutePath = path.join(storageRoot, storagePath);

    fs.writeFileSync(absolutePath, req.file.buffer);

    const now = new Date().toISOString();
    const mimeType = req.file.mimetype || 'application/octet-stream';

    db.prepare(`
      INSERT INTO files (id, user_id, name, mime_type, size_bytes, storage_path, is_folder, in_trash, synced, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, 0, 1, ?, ?)
    `).run(id, userId, safeName, mimeType, req.file.size, storagePath, now, now);

    const row = db.prepare('SELECT * FROM files WHERE id = ?').get(id);
    setImmediate(() => {
      indexFileRecord(db, row, { useLlm: false }).catch((indexErr) => {
        console.warn('[ai] Błąd lokalnego indeksowania po uploadzie:', indexErr.message);
      });
    });
    res.status(201).json({ file: rowToJson(row) });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/download', (req, res, next) => {
  try {
    const row = db
      .prepare('SELECT * FROM files WHERE id = ? AND user_id = ? AND in_trash = 0')
      .get(req.params.id, req.user.id);
    if (!row) {
      return res.status(404).json({ error: 'Plik nie istnieje' });
    }

    const absolutePath = resolveExistingFilePath(req.user.id, row.storage_path);
    if (!fs.existsSync(absolutePath)) {
      return res.status(404).json({ error: 'Plik nie istnieje na dysku' });
    }

    res.download(absolutePath, row.name);
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', (req, res, next) => {
  try {
    const row = db
      .prepare('SELECT * FROM files WHERE id = ? AND user_id = ?')
      .get(req.params.id, req.user.id);
    if (!row) {
      return res.status(404).json({ error: 'Plik nie istnieje' });
    }

    const absolutePath = resolveExistingFilePath(req.user.id, row.storage_path);
    if (fs.existsSync(absolutePath)) {
      fs.unlinkSync(absolutePath);
    }

    db.prepare('DELETE FROM file_ai_index WHERE file_id = ? AND user_id = ?').run(req.params.id, req.user.id);
    db.prepare('DELETE FROM files WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
    res.json({ message: 'Plik usunięty', id: req.params.id });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
