/**
 * Trasy REST dla lokalnego Asystenta AI (/api/ai/*) — wszystkie chronione JWT.
 */
const express = require('express');
const { db } = require('../db');
const {
  getAiConfig,
  probeLlmStatus,
  indexUserFiles,
  answerQueryForUser,
  getFileAiRecord,
  updateFileTags,
} = require('../aiAssistant');

const router = express.Router();

function safeParseJson(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) ?? fallback;
  } catch {
    return fallback;
  }
}

router.get('/status', async (req, res, next) => {
  try {
    const config = getAiConfig();
    const userId = req.user.id;

    const totalRow = db
      .prepare('SELECT COUNT(*) AS c FROM files WHERE user_id = ? AND in_trash = 0 AND is_folder = 0')
      .get(userId);
    const indexedRow = db
      .prepare(`
        SELECT COUNT(*) AS c
        FROM file_ai_index a
        JOIN files f ON f.id = a.file_id AND f.user_id = a.user_id
        WHERE a.user_id = ? AND a.status = 'indexed' AND f.in_trash = 0 AND f.is_folder = 0
      `)
      .get(userId);

    const probe = await probeLlmStatus({ config });

    res.json({
      provider: config.provider,
      baseUrl: config.baseUrl,
      visionModel: config.visionModel,
      chatModel: config.chatModel,
      llmReachable: probe.reachable,
      availableModels: probe.availableModels,
      indexedCount: indexedRow?.c ?? 0,
      totalFiles: totalRow?.c ?? 0,
      tips: [
        'Każdy plik jest indeksowany raz i zapisywany w SQLite — zapytania działają w milisekundach bez ponownego uruchamiania modelu.',
        'Na słabszym sprzęcie użyj lekkich modeli (AI_VISION_MODEL=moondream, AI_CHAT_MODEL=qwen2.5:1.5b) lub trybu AI_PROVIDER=local.',
      ],
    });
  } catch (err) {
    next(err);
  }
});

router.post('/index', async (req, res, next) => {
  try {
    const force = Boolean(req.body?.force);
    const fileId = typeof req.body?.fileId === 'string' && req.body.fileId.trim()
      ? req.body.fileId.trim()
      : undefined;

    const result = await indexUserFiles(db, req.user.id, { force, fileId });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/query', async (req, res, next) => {
  try {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    if (!query) {
      return res.status(400).json({ error: 'Podaj treść zapytania w polu "query"' });
    }
    if (query.length > 500) {
      return res.status(400).json({ error: 'Zapytanie może mieć maksymalnie 500 znaków' });
    }

    const result = await answerQueryForUser(db, req.user.id, query);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get('/files/:id', (req, res, next) => {
  try {
    const file = db
      .prepare('SELECT id FROM files WHERE id = ? AND user_id = ? AND in_trash = 0')
      .get(req.params.id, req.user.id);
    if (!file) {
      return res.status(404).json({ error: 'Plik nie istnieje' });
    }

    const record = getFileAiRecord(db, req.user.id, req.params.id);
    if (!record) {
      return res.json({
        fileId: req.params.id,
        indexed: false,
        caption: '',
        tags: [],
        exif: {},
        modelUsed: '',
        indexedAt: null,
      });
    }

    res.json({
      fileId: record.file_id,
      indexed: record.status === 'indexed',
      caption: record.caption || '',
      tags: safeParseJson(record.tags_json, []),
      exif: safeParseJson(record.exif_json, {}),
      modelUsed: record.model_used || 'local-index',
      indexedAt: record.indexed_at,
    });
  } catch (err) {
    next(err);
  }
});

router.patch('/files/:id/tags', (req, res, next) => {
  try {
    const rawTags = req.body?.tags;
    if (rawTags === undefined || (!Array.isArray(rawTags) && typeof rawTags !== 'string')) {
      return res.status(400).json({ error: 'Pole "tags" musi być tablicą tekstów lub listą rozdzieloną przecinkami' });
    }

    const updated = updateFileTags(db, req.user.id, req.params.id, rawTags, {
      merge: Boolean(req.body?.merge),
    });
    if (!updated) {
      return res.status(404).json({ error: 'Plik nie istnieje' });
    }

    res.json(updated);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
