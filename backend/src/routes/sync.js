/**
 * Synchronizacja urządzeń (UC-SYNC).
 * Zadania i ich postęp są raportowane wyłącznie przez rzeczywistych klientów
 * (np. aplikację mobilną PrivateCloud Android).
 */
const express = require('express');
const crypto = require('crypto');
const { db } = require('../db');

const router = express.Router();

const ALLOWED_STATUSES = new Set(['running', 'paused', 'idle', 'error']);

function rowToJson(row) {
  return {
    id: row.id,
    device: row.device,
    status: row.status,
    progress: row.progress,
    filesQueued: row.files_queued,
    lastSync: row.last_sync ? row.last_sync.slice(0, 16).replace('T', ' ') : '—',
  };
}

// GET /api/sync/jobs
router.get('/jobs', (req, res, next) => {
  try {
    const rows = db
      .prepare('SELECT * FROM sync_jobs WHERE user_id = ? ORDER BY created_at DESC')
      .all(req.user.id);
    res.json({ jobs: rows.map(rowToJson), total: rows.length });
  } catch (err) {
    next(err);
  }
});

// POST /api/sync/jobs — { device?, filesQueued? }
router.post('/jobs', (req, res, next) => {
  try {
    const rawDevice = req.body && typeof req.body.device === 'string' ? req.body.device.trim() : '';
    const device = rawDevice || `Urządzenie ${new Date().toLocaleTimeString('pl-PL')}`;

    let filesQueued = 0;
    if (req.body && req.body.filesQueued !== undefined) {
      const parsed = Number(req.body.filesQueued);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return res.status(400).json({ error: 'Nieprawidłowa liczba plików w kolejce' });
      }
      filesQueued = Math.floor(parsed);
    }

    const now = new Date().toISOString();
    const id = crypto.randomUUID();

    db.prepare(`
      INSERT INTO sync_jobs (id, user_id, device, status, progress, files_queued, last_sync, created_at, updated_at)
      VALUES (?, ?, ?, 'running', 0, ?, ?, ?, ?)
    `).run(id, req.user.id, device.slice(0, 80), filesQueued, now, now, now);

    const row = db.prepare('SELECT * FROM sync_jobs WHERE id = ?').get(id);
    res.status(201).json({ job: rowToJson(row) });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/sync/jobs/:id — { status?, progress?, filesQueued? }
router.patch('/jobs/:id', (req, res, next) => {
  try {
    const row = db
      .prepare('SELECT * FROM sync_jobs WHERE id = ? AND user_id = ?')
      .get(req.params.id, req.user.id);
    if (!row) {
      return res.status(404).json({ error: 'Zadanie nie istnieje' });
    }

    const body = req.body || {};
    const hasStatus = body.status !== undefined;
    const hasProgress = body.progress !== undefined;
    const hasFilesQueued = body.filesQueued !== undefined;

    if (!hasStatus && !hasProgress && !hasFilesQueued) {
      return res.status(400).json({ error: 'Brak danych do aktualizacji' });
    }

    let status = row.status;
    if (hasStatus) {
      if (typeof body.status !== 'string' || !ALLOWED_STATUSES.has(body.status)) {
        return res.status(400).json({ error: 'Nieprawidłowy status' });
      }
      status = body.status;
    }

    let progress = row.progress;
    if (hasProgress) {
      const parsed = Number(body.progress);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
        return res.status(400).json({ error: 'Postęp musi być liczbą z zakresu 0–100' });
      }
      progress = Math.round(parsed);
    } else if (status === 'idle') {
      progress = 100;
    }

    let filesQueued = row.files_queued;
    if (hasFilesQueued) {
      const parsed = Number(body.filesQueued);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return res.status(400).json({ error: 'Liczba plików w kolejce musi być >= 0' });
      }
      filesQueued = Math.floor(parsed);
    } else if (status === 'idle') {
      filesQueued = 0;
    }

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE sync_jobs
      SET status = ?, progress = ?, files_queued = ?, last_sync = ?, updated_at = ?
      WHERE id = ? AND user_id = ?
    `).run(status, progress, filesQueued, now, now, row.id, req.user.id);

    const updated = db.prepare('SELECT * FROM sync_jobs WHERE id = ?').get(row.id);
    res.json({ job: rowToJson(updated) });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/sync/jobs/:id — owner-scoped usunięcie wpisu zadania
router.delete('/jobs/:id', (req, res, next) => {
  try {
    const info = db
      .prepare('DELETE FROM sync_jobs WHERE id = ? AND user_id = ?')
      .run(req.params.id, req.user.id);
    if (info.changes === 0) {
      return res.status(404).json({ error: 'Zadanie nie istnieje' });
    }
    res.json({ deleted: true, id: req.params.id });
  } catch (err) {
    next(err);
  }
});

module.exports = { router };
