import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');
const {
  getAiConfig,
  indexFileRecord,
  indexUserFiles,
  updateFileTags,
  answerQueryForUser,
  parseImageHeaderMetadata,
} = require('../src/aiAssistant');

let tmpDir;
let storageDir;
let testDb;

// Minimal valid 1x1 PNG buffer (width=1, height=1)
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8cfc000000301010018dd8db00000000049454e44ae426082',
  'hex',
);

function resolveTestPath(userId, storagePath) {
  return path.join(storageDir, userId, storagePath);
}

function addTestFile({
  id,
  userId,
  name,
  mimeType,
  content,
  sizeBytes,
  updatedAt = '2026-04-10T10:00:00.000Z',
}) {
  const userDir = path.join(storageDir, userId);
  fs.mkdirSync(userDir, { recursive: true });
  const storagePath = `${id}_${name}`;
  const fullPath = path.join(userDir, storagePath);
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content ?? '', 'utf8');
  fs.writeFileSync(fullPath, buf);

  const actualSize = sizeBytes ?? buf.length;
  testDb
    .prepare(`
      INSERT INTO files (
        id, user_id, name, mime_type, size_bytes, storage_path,
        is_folder, in_trash, synced, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, 0, 0, 1, ?, ?)
    `)
    .run(id, userId, name, mimeType, actualSize, storagePath, updatedAt, updatedAt);

  return testDb.prepare('SELECT * FROM files WHERE id = ?').get(id);
}

beforeAll(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'privatecloud-ai-test-'));
  storageDir = path.join(tmpDir, 'storage');
  testDb = new Database(path.join(tmpDir, 'test.db'));

  testDb.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      created_at TEXT NOT NULL
    );

    CREATE TABLE files (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      storage_path TEXT NOT NULL,
      is_folder INTEGER NOT NULL DEFAULT 0,
      in_trash INTEGER NOT NULL DEFAULT 0,
      synced INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE file_ai_index (
      file_id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      caption TEXT DEFAULT '',
      tags_json TEXT DEFAULT '[]',
      extracted_text TEXT DEFAULT '',
      exif_json TEXT DEFAULT '{}',
      model_used TEXT DEFAULT '',
      indexed_at TEXT NOT NULL
    );

    CREATE INDEX idx_file_ai_index_user ON file_ai_index(user_id);
  `);

  // User A fixtures
  addTestFile({
    id: 'a-cat-1',
    userId: 'user-a',
    name: 'rudy_kot_na_kanapie.png',
    mimeType: 'image/png',
    content: TINY_PNG,
    sizeBytes: 2_200_000,
    updatedAt: '2026-04-05T12:00:00.000Z',
  });

  addTestFile({
    id: 'a-cat-2',
    userId: 'user-a',
    name: 'IMG_20260401.png',
    mimeType: 'image/png',
    content: TINY_PNG,
    sizeBytes: 1_800_000,
    updatedAt: '2026-04-06T12:00:00.000Z',
  });

  addTestFile({
    id: 'a-sunset-1',
    userId: 'user-a',
    name: 'wakacje_zachod_slonca.png',
    mimeType: 'image/png',
    content: TINY_PNG,
    sizeBytes: 3_400_000,
    updatedAt: '2026-04-09T18:30:00.000Z',
  });

  addTestFile({
    id: 'a-txt-1',
    userId: 'user-a',
    name: 'notatki_projekt.txt',
    mimeType: 'text/plain',
    content: 'Architektura MergerFS oraz szyfrowanie Argon2id. Kluczowe hasło: kwantowy_teleskop_2026.\n',
    sizeBytes: 4_096,
    updatedAt: '2026-04-08T09:00:00.000Z',
  });

  addTestFile({
    id: 'a-md-1',
    userId: 'user-a',
    name: 'plan_podrozy.md',
    mimeType: 'text/markdown',
    content: '# Wakacje w Tatrach\nLista rzeczy: plecak, termos, mapa szlaków górskich.\n',
    sizeBytes: 2_048,
    updatedAt: '2026-04-07T14:00:00.000Z',
  });

  addTestFile({
    id: 'a-pdf-1',
    userId: 'user-a',
    name: 'Faktura_2026_04.pdf',
    mimeType: 'application/pdf',
    content: Buffer.from('%PDF-1.4\n'),
    sizeBytes: 512_000,
    updatedAt: '2026-04-10T08:00:00.000Z',
  });

  // User B fixtures (must NEVER leak to User A)
  addTestFile({
    id: 'b-cat-secret',
    userId: 'user-b',
    name: 'kot_user_b.png',
    mimeType: 'image/png',
    content: TINY_PNG,
    sizeBytes: 9_900_000,
    updatedAt: '2026-04-11T12:00:00.000Z',
  });

  addTestFile({
    id: 'b-txt-secret',
    userId: 'user-b',
    name: 'sekret_b.txt',
    mimeType: 'text/plain',
    content: 'Tajna notatka innego użytkownika zawierająca kwantowy_teleskop_2026 oraz sunset.\n',
    sizeBytes: 1024,
    updatedAt: '2026-04-11T12:00:00.000Z',
  });
});

afterAll(() => {
  if (testDb?.open) testDb.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('AI Assistant engine (local SQLite index + swappable Ollama/OpenAI)', () => {
  it('AI-01 parses PNG dimensions in pure JS and indexes files sequentially in local mode', async () => {
    expect(parseImageHeaderMetadata(TINY_PNG)).toEqual({
      format: 'png',
      width: 1,
      height: 1,
    });

    const localEnv = { AI_PROVIDER: 'local' };
    const firstPass = await indexUserFiles(testDb, 'user-a', {
      env: localEnv,
      resolveFilePath: resolveTestPath,
    });
    expect(firstPass).toEqual({
      indexed: 6,
      skipped: 0,
      total: 6,
      llmUsed: false,
    });

    // Second pass skips already indexed files (SQLite cache optimization)
    const secondPass = await indexUserFiles(testDb, 'user-a', {
      env: localEnv,
      resolveFilePath: resolveTestPath,
    });
    expect(secondPass).toEqual({
      indexed: 0,
      skipped: 6,
      total: 6,
      llmUsed: false,
    });

    // Also index user B so tenant isolation is tested against populated index rows
    await indexUserFiles(testDb, 'user-b', {
      env: localEnv,
      resolveFilePath: resolveTestPath,
    });

    // Add manual tags to IMG_20260401.png and wakacje_zachod_slonca.png
    const taggedCat = updateFileTags(testDb, 'user-a', 'a-cat-2', ['kot', 'dom'], {
      merge: true,
      resolveFilePath: resolveTestPath,
    });
    expect(taggedCat.tags).toContain('kot');

    const taggedSunset = updateFileTags(testDb, 'user-a', 'a-sunset-1', ['sunset', 'morze'], {
      merge: true,
      resolveFilePath: resolveTestPath,
    });
    expect(taggedSunset.tags).toContain('sunset');
  });

  it('AI-02 answers Polish and English count queries accurately', async () => {
    const localEnv = { AI_PROVIDER: 'local' };

    const plCats = await answerQueryForUser(testDb, 'user-a', 'Ile mam zdjęć z kotem?', {
      env: localEnv,
    });
    expect(plCats.intent).toBe('count');
    expect(plCats.count).toBe(2);
    expect(plCats.files.map((f) => f.id).sort()).toEqual(['a-cat-1', 'a-cat-2']);
    expect(plCats.mode).toBe('local-index');
    expect(plCats.answer).toContain('2 zdjęcia');

    const enSunset = await answerQueryForUser(testDb, 'user-a', 'how many pictures with sunset', {
      env: localEnv,
    });
    expect(enSunset.intent).toBe('count');
    expect(enSunset.count).toBe(1);
    expect(enSunset.files.map((f) => f.id)).toEqual(['a-sunset-1']);

    const pdfCount = await answerQueryForUser(testDb, 'user-a', 'Ile mam plików PDF?', {
      env: localEnv,
    });
    expect(pdfCount.intent).toBe('count');
    expect(pdfCount.count).toBe(1);
    expect(pdfCount.files[0].id).toBe('a-pdf-1');
  });

  it('AI-03 performs full-text content search inside uploaded .txt and .md files', async () => {
    const localEnv = { AI_PROVIDER: 'local' };

    const txtSearch = await answerQueryForUser(
      testDb,
      'user-a',
      'Znajdź plik zawierający kwantowy_teleskop_2026',
      { env: localEnv },
    );
    expect(txtSearch.count).toBe(1);
    expect(txtSearch.files[0].id).toBe('a-txt-1');
    expect(txtSearch.files[0].matchedIn).toContain('treść');
    expect(txtSearch.files[0].snippet).toContain('kwantowy_teleskop_2026');

    const mdSearch = await answerQueryForUser(testDb, 'user-a', 'szukaj termos w Tatrach', {
      env: localEnv,
    });
    expect(mdSearch.count).toBe(1);
    expect(mdSearch.files[0].id).toBe('a-md-1');
  });

  it('AI-04 supports largest and recent queries with accurate ordering', async () => {
    const localEnv = { AI_PROVIDER: 'local' };

    const largest = await answerQueryForUser(testDb, 'user-a', 'Największe pliki', {
      env: localEnv,
    });
    expect(largest.intent).toBe('largest');
    expect(largest.files[0].id).toBe('a-sunset-1');
    expect(largest.files[1].id).toBe('a-cat-1');

    const recentImages = await answerQueryForUser(testDb, 'user-a', 'ostatnie zdjęcia', {
      env: localEnv,
    });
    expect(recentImages.intent).toBe('recent');
    expect(recentImages.count).toBe(3);
    expect(recentImages.files[0].id).toBe('a-sunset-1');
  });

  it('AI-05 strictly enforces tenant isolation across queries and tag updates', async () => {
    const localEnv = { AI_PROVIDER: 'local' };

    const userACats = await answerQueryForUser(testDb, 'user-a', 'Ile mam zdjęć z kotem?', {
      env: localEnv,
    });
    expect(userACats.files.map((f) => f.id)).not.toContain('b-cat-secret');

    const userATeleskop = await answerQueryForUser(testDb, 'user-a', 'kwantowy_teleskop_2026', {
      env: localEnv,
    });
    expect(userATeleskop.files.map((f) => f.id)).toEqual(['a-txt-1']);

    const userBCats = await answerQueryForUser(testDb, 'user-b', 'Ile mam zdjęć z kotem?', {
      env: localEnv,
    });
    expect(userBCats.count).toBe(1);
    expect(userBCats.files[0].id).toBe('b-cat-secret');

    // User B cannot modify tags on User A's file
    const forbiddenTagUpdate = updateFileTags(testDb, 'user-b', 'a-cat-1', ['hacked'], {
      resolveFilePath: resolveTestPath,
    });
    expect(forbiddenTagUpdate).toBeNull();
  });

  it('AI-06 integrates mocked Ollama vision/chat provider and falls back cleanly when offline', async () => {
    const ollamaEnv = {
      AI_PROVIDER: 'ollama',
      AI_BASE_URL: 'http://127.0.0.1:11434',
      AI_VISION_MODEL: 'moondream',
      AI_CHAT_MODEL: 'qwen2.5:1.5b',
    };
    const config = getAiConfig(ollamaEnv);
    expect(config.visionModel).toBe('moondream');
    expect(config.chatModel).toBe('qwen2.5:1.5b');

    const mockFetch = vi.fn(async (url, init) => {
      if (url.endsWith('/api/tags')) {
        return {
          ok: true,
          json: async () => ({ models: [{ name: 'moondream' }, { name: 'qwen2.5:1.5b' }] }),
        };
      }
      if (url.endsWith('/api/generate')) {
        const body = JSON.parse(init.body);
        if (body.model === 'moondream') {
          expect(Array.isArray(body.images)).toBe(true);
          expect(body.images[0]).toBe(TINY_PNG.toString('base64'));
          return {
            ok: true,
            json: async () => ({
              response: JSON.stringify({
                caption: 'A golden retriever dog running on a sunny beach',
                tags: ['dog', 'beach', 'sunny'],
              }),
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({
            response: 'Masz dokładnie 1 zdjęcie przedstawiające psa na plaży: bez_nazwy_01.png.',
          }),
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const dogFile = addTestFile({
      id: 'a-dog-vision',
      userId: 'user-a',
      name: 'bez_nazwy_01.png',
      mimeType: 'image/png',
      content: TINY_PNG,
      sizeBytes: 900_000,
    });

    const idxRes = await indexFileRecord(testDb, dogFile, {
      env: ollamaEnv,
      fetchImpl: mockFetch,
      resolveFilePath: resolveTestPath,
      force: true,
    });
    expect(idxRes.indexed).toBe(true);
    expect(idxRes.llmUsed).toBe(true);
    expect(idxRes.record.model_used).toBe('ollama:moondream');
    expect(idxRes.record.caption).toContain('golden retriever dog');

    // Polish query ("pies") matches English vision tag ("dog") + uses mocked Ollama chat summary
    const onlineAnswer = await answerQueryForUser(testDb, 'user-a', 'Ile mam zdjęć z psem?', {
      env: ollamaEnv,
      fetchImpl: mockFetch,
    });
    expect(onlineAnswer.count).toBe(1);
    expect(onlineAnswer.files[0].id).toBe('a-dog-vision');
    expect(onlineAnswer.mode).toBe('llm');
    expect(onlineAnswer.modelUsed).toBe('ollama:qwen2.5:1.5b');
    expect(onlineAnswer.answer).toContain('bez_nazwy_01.png');

    // Clean fallback when Ollama goes offline (network error) — SQLite cache still answers instantly!
    const offlineFetch = vi.fn(async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:11434');
    });

    const offlineAnswer = await answerQueryForUser(testDb, 'user-a', 'Ile mam zdjęć z psem?', {
      env: ollamaEnv,
      fetchImpl: offlineFetch,
    });
    expect(offlineAnswer.count).toBe(1);
    expect(offlineAnswer.files[0].id).toBe('a-dog-vision');
    expect(offlineAnswer.mode).toBe('local-index');
    expect(offlineAnswer.modelUsed).toBe('local-index');
    expect(offlineAnswer.answer).toContain('1 zdjęcie');
  });
});
