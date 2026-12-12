/**
 * Privacy-first local AI Assistant engine for PrivateCloud.
 *
 * Designed for weak/CPU-only hardware:
 * - Indexes each file once and caches caption/tags/text/metadata in SQLite (`file_ai_index`)
 * - Sequential concurrency=1 indexing queue to prevent CPU thrashing / OOM
 * - Zero-LLM local fallback (pure-JS text extraction, PNG/JPEG/GIF header inspection, Polish+English NLP)
 * - Optional swappable Ollama or OpenAI-compatible vision & chat models via env vars
 */
const fs = require('fs');
const path = require('path');
const { guessFileType, classifyFileCategory } = require('./fileQuery');
const { getActiveStorageRoot, getFallbackStorageRoot } = require('./storagePool');

const TEXT_EXTENSIONS = new Set([
  '.txt', '.md', '.markdown', '.csv', '.json', '.xml', '.html', '.htm', '.css',
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.java', '.kt', '.go',
  '.rs', '.c', '.cpp', '.h', '.hpp', '.sh', '.bash', '.sql', '.yml', '.yaml',
  '.toml', '.ini', '.conf', '.log', '.tex', '.env', '.gitignore',
]);

const CODE_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.java', '.kt', '.go',
  '.rs', '.c', '.cpp', '.h', '.hpp', '.sh', '.bash', '.sql', '.css', '.html',
  '.htm', '.json', '.yml', '.yaml', '.xml', '.toml',
]);

const DEFAULT_MAX_TEXT_BYTES = 32 * 1024;
const DEFAULT_MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_PROBE_TIMEOUT_MS = 1500;

const STOP_WORDS = new Set([
  // Polish question / filler words
  'ile', 'policz', 'liczba', 'ilosc', 'mam', 'masz', 'mamy', 'jest', 'sa', 'bylo',
  'znajdz', 'pokaz', 'szukaj', 'wyszukaj', 'wyswietl', 'daj', 'lista', 'listuj',
  'wszystkie', 'wszystkich', 'moje', 'moich', 'moj', 'moja', 'swoje', 'swoich',
  'plik', 'pliki', 'plikow', 'pliku', 'plikami', 'rzeczy',
  'z', 'ze', 'w', 'we', 'na', 'o', 'do', 'od', 'po', 'za', 'pod', 'nad', 'przy',
  'i', 'oraz', 'lub', 'albo', 'czy', 'jak', 'jaki', 'jakie', 'jakich',
  'ktory', 'ktora', 'ktore', 'ktorych', 'gdzie', 'co', 'to', 'ten', 'ta', 'te',
  'tego', 'temu', 'tym', 'tej', 'tych', 'sie', 'mi', 'mnie', 'prosze',
  'najwieksze', 'najwiekszy', 'najwieksza', 'najwiekszych', 'najciezsze',
  'najnowsze', 'najnowszy', 'najnowsza', 'najnowszych',
  'ostatnie', 'ostatni', 'ostatnia', 'ostatnich', 'duze', 'duzych', 'nowe', 'nowych',
  'zawierajace', 'zawierajacy', 'zawiera', 'maja', 'majace', 'slowo', 'fraza',
  'temat', 'dotyczace', 'zwiazane', 'chmurze', 'mojej', 'tutaj',
  // English question / filler words
  'how', 'many', 'much', 'count', 'do', 'does', 'did', 'i', 'we', 'you', 'have',
  'has', 'find', 'show', 'search', 'list', 'get', 'give', 'all', 'my', 'the',
  'a', 'an', 'of', 'with', 'in', 'on', 'at', 'for', 'about', 'from', 'to', 'by',
  'and', 'or', 'are', 'is', 'was', 'were', 'there', 'file', 'files',
  'largest', 'biggest', 'heaviest', 'recent', 'latest', 'newest', 'last',
  'containing', 'contains', 'that', 'which', 'what', 'where', 'me', 'please',
]);

const PURE_CATEGORY_WORDS = {
  image: new Set([
    'zdjec', 'zdjecie', 'zdjecia', 'zdjeciu', 'zdjeciami', 'zdjeciach',
    'fotka', 'fotki', 'fotek', 'foto', 'fotografia', 'fotografie', 'fotografii',
    'obraz', 'obrazy', 'obrazow', 'obrazek', 'obrazki', 'obrazkow',
    'grafika', 'grafiki', 'grafik',
    'photo', 'photos', 'picture', 'pictures', 'pic', 'pics', 'image', 'images', 'img',
  ]),
  video: new Set([
    'wideo', 'video', 'videos', 'film', 'filmy', 'filmow', 'nagranie', 'nagrania',
    'nagran', 'klip', 'klipy', 'klipow', 'movie', 'movies', 'clip', 'clips',
  ]),
  document: new Set([
    'dokument', 'dokumenty', 'dokumentow', 'dokumentacja', 'document', 'documents',
    'doc', 'docs',
  ]),
};

const POLISH_SUFFIXES = [
  'iami', 'ami', 'ach', 'owi', 'ego', 'emu', 'ych', 'ich', 'owy', 'owe', 'owa',
  'iem', 'ow', 'em', 'om', 'ie', 'ii', 'ej', 'iu', 'ia', 'io', 'im', 'ym',
  'ing', 'ies', 'es', 'ed',
  'y', 'i', 'a', 'e', 'o', 'u', 's',
];

/**
 * Small bilingual synonym bridge so Polish queries match English vision captions/tags
 * (e.g. moondream outputs "cat", "sunset") and vice versa.
 */
const SYNONYM_GROUPS = [
  ['kot', 'kotek', 'kociak', 'cat', 'kitten', 'feline'],
  ['pies', 'psa', 'psem', 'psu', 'psy', 'psow', 'psami', 'piesek', 'psiak', 'dog', 'puppy', 'canine'],
  ['wakacj', 'urlop', 'podroz', 'wycieczk', 'vacation', 'holiday', 'trip', 'travel'],
  ['zachod', 'slonc', 'sunset', 'sunrise'],
  ['plaz', 'morz', 'ocean', 'beach', 'sea', 'coast'],
  ['gor', 'szczyt', 'mountain', 'mountains', 'hill'],
  ['las', 'drzew', 'forest', 'woods', 'tree', 'trees'],
  ['faktur', 'rachunek', 'paragon', 'invoice', 'receipt', 'bill'],
  ['raport', 'sprawozdani', 'report', 'summary'],
  ['notatk', 'zapisk', 'note', 'notes', 'memo'],
  ['kod', 'skrypt', 'program', 'code', 'script', 'source'],
  ['samochod', 'aut', 'car', 'vehicle'],
  ['dom', 'mieszkan', 'budynk', 'house', 'home', 'building'],
  ['rodzin', 'ludzi', 'osob', 'family', 'people', 'person', 'portrait'],
  ['jedzen', 'obiad', 'kawa', 'food', 'meal', 'coffee'],
  ['kwiat', 'ogrod', 'flower', 'garden', 'plant'],
  ['jezior', 'rzek', 'wod', 'lake', 'river', 'water'],
  ['snig', 'snieg', 'zim', 'snow', 'winter'],
  ['noc', 'nieb', 'gwiazd', 'night', 'sky', 'star'],
];

const SYNONYM_LOOKUP = new Map();
for (const group of SYNONYM_GROUPS) {
  const stems = group.map((w) => stemWord(w));
  const unique = Array.from(new Set([...group, ...stems]));
  for (const key of unique) {
    SYNONYM_LOOKUP.set(key, unique);
  }
}

/** Sequential concurrency=1 queue for CPU/RAM protection on weak hardware. */
let indexingTail = Promise.resolve();

function enqueueIndexTask(taskFn) {
  const next = indexingTail.then(taskFn, taskFn);
  indexingTail = next.catch(() => {});
  return next;
}

function parsePositiveInt(raw, fallback) {
  const n = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function getAiConfig(env = process.env) {
  const rawProvider = String(env.AI_PROVIDER || 'ollama').trim().toLowerCase();
  const provider = ['ollama', 'openai', 'local'].includes(rawProvider) ? rawProvider : 'ollama';
  const baseUrl = String(env.AI_BASE_URL || 'http://127.0.0.1:11434').trim().replace(/\/+$/, '');
  const visionModel = String(env.AI_VISION_MODEL || 'moondream').trim() || 'moondream';
  const chatModel = String(env.AI_CHAT_MODEL || 'qwen2.5:1.5b').trim() || 'qwen2.5:1.5b';
  const apiKey = String(env.AI_API_KEY || '').trim();
  const timeoutMs = parsePositiveInt(env.AI_TIMEOUT_MS, DEFAULT_TIMEOUT_MS);
  const probeTimeoutMs = parsePositiveInt(env.AI_PROBE_TIMEOUT_MS, DEFAULT_PROBE_TIMEOUT_MS);
  const maxImageBytes = parsePositiveInt(env.AI_MAX_IMAGE_BYTES, DEFAULT_MAX_IMAGE_BYTES);
  const maxTextBytes = parsePositiveInt(env.AI_MAX_TEXT_BYTES, DEFAULT_MAX_TEXT_BYTES);

  return {
    provider,
    baseUrl,
    visionModel,
    chatModel,
    apiKey,
    timeoutMs,
    probeTimeoutMs,
    maxImageBytes,
    maxTextBytes,
  };
}

function foldDiacritics(input) {
  return String(input || '')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function tokenize(input) {
  const folded = foldDiacritics(input);
  const matches = folded.match(/[a-z0-9]+/g);
  return matches ? matches : [];
}

function stemWord(rawWord) {
  const word = foldDiacritics(rawWord).replace(/[^a-z0-9]/g, '');
  if (word.length <= 3) return word;
  for (const suffix of POLISH_SUFFIXES) {
    if (word.endsWith(suffix) && word.length - suffix.length >= 3) {
      return word.slice(0, word.length - suffix.length);
    }
  }
  return word;
}

function expandTermVariants(rawTerm) {
  const folded = foldDiacritics(rawTerm);
  const stemmed = stemWord(folded);
  const variants = new Set([folded, stemmed]);
  const synByFolded = SYNONYM_LOOKUP.get(folded);
  const synByStem = SYNONYM_LOOKUP.get(stemmed);
  if (synByFolded) synByFolded.forEach((v) => variants.add(v));
  if (synByStem) synByStem.forEach((v) => variants.add(v));
  return Array.from(variants).filter((v) => v.length >= 2);
}

function safeParseJson(raw, fallback) {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function normalizeTags(input) {
  const list = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(/[,;\n]+/)
      : [];

  const seen = new Set();
  const out = [];
  for (const item of list) {
    const cleaned = String(item || '')
      .trim()
      .replace(/^#/, '')
      .replace(/\s+/g, ' ')
      .slice(0, 48);
    if (!cleaned) continue;
    const key = foldDiacritics(cleaned);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= 30) break;
  }
  return out;
}

function defaultResolveFilePath(userId, storagePath) {
  const primary = path.join(getActiveStorageRoot(), userId, storagePath);
  if (fs.existsSync(primary)) return primary;
  const fallback = path.join(getFallbackStorageRoot(), userId, storagePath);
  if (fallback !== primary && fs.existsSync(fallback)) return fallback;
  return primary;
}

async function fetchWithTimeout(fetchImpl, url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function probeLlmStatus(opts = {}) {
  const config = opts.config || getAiConfig(opts.env);
  const fetchImpl = opts.fetchImpl || globalThis.fetch;

  if (config.provider === 'local' || typeof fetchImpl !== 'function') {
    return {
      reachable: false,
      availableModels: [],
      reason: config.provider === 'local' ? 'local-only' : 'no-fetch',
    };
  }

  try {
    if (config.provider === 'openai') {
      const headers = {};
      if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
      const res = await fetchWithTimeout(
        fetchImpl,
        `${config.baseUrl}/v1/models`,
        { method: 'GET', headers },
        config.probeTimeoutMs,
      );
      if (!res.ok) return { reachable: false, availableModels: [], reason: `http-${res.status}` };
      const body = await res.json().catch(() => ({}));
      const models = Array.isArray(body?.data)
        ? body.data.map((m) => m?.id).filter(Boolean)
        : [];
      return { reachable: true, availableModels: models };
    }

    // Ollama default
    const res = await fetchWithTimeout(
      fetchImpl,
      `${config.baseUrl}/api/tags`,
      { method: 'GET' },
      config.probeTimeoutMs,
    );
    if (!res.ok) return { reachable: false, availableModels: [], reason: `http-${res.status}` };
    const body = await res.json().catch(() => ({}));
    const models = Array.isArray(body?.models)
      ? body.models.map((m) => m?.name).filter(Boolean)
      : [];
    return { reachable: true, availableModels: models };
  } catch {
    return { reachable: false, availableModels: [], reason: 'unreachable' };
  }
}

/**
 * Reads up to `maxBytes` from a file safely.
 */
function readHeadBytes(filePath, maxBytes) {
  let fd;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0) return Buffer.alloc(0);
    const toRead = Math.min(stat.size, maxBytes);
    const buf = Buffer.allocUnsafe(toRead);
    fd = fs.openSync(filePath, 'r');
    const bytesRead = fs.readSync(fd, buf, 0, toRead, 0);
    return buf.subarray(0, bytesRead);
  } catch {
    return Buffer.alloc(0);
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close error
      }
    }
  }
}

/**
 * Pure-JS safe image header inspection (PNG, JPEG, GIF, WEBP).
 */
function parseImageHeaderMetadata(buf) {
  if (!buf || buf.length < 12) return {};

  // PNG signature: 89 50 4E 47 0D 0A 1A 0A + IHDR
  if (
    buf.length >= 24 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return {
      format: 'png',
      width: buf.readUInt32BE(16),
      height: buf.readUInt32BE(20),
    };
  }

  // GIF87a / GIF89a
  if (
    buf.length >= 10 &&
    buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38
  ) {
    return {
      format: 'gif',
      width: buf.readUInt16LE(6),
      height: buf.readUInt16LE(8),
    };
  }

  // WEBP (RIFF....WEBP)
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { format: 'webp' };
  }

  // JPEG SOI: FF D8
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    const meta = { format: 'jpeg' };
    let offset = 2;
    while (offset + 4 < buf.length) {
      if (buf[offset] !== 0xff) break;
      while (offset < buf.length && buf[offset] === 0xff) offset += 1;
      if (offset >= buf.length) break;
      const marker = buf[offset];
      offset += 1;
      // Standalone markers without length
      if (marker === 0xd9 || marker === 0xda) break;
      if (offset + 2 > buf.length) break;
      const segLen = buf.readUInt16BE(offset);
      if (segLen < 2 || offset + segLen > buf.length) break;

      // APP1 EXIF marker
      if (marker === 0xe1 && segLen >= 8) {
        const header = buf.toString('ascii', offset + 2, offset + 6);
        if (header === 'Exif') {
          meta.hasExif = true;
          const exifSlice = buf.toString('latin1', offset + 2, Math.min(offset + segLen, offset + 512));
          const dateMatch = exifSlice.match(/\b(20\d{2}:\d{2}:\d{2}\s+\d{2}:\d{2}:\d{2})\b/);
          if (dateMatch) {
            meta.dateTaken = dateMatch[1].replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3');
          }
        }
      }

      // SOF0 / SOF1 / SOF2 frame header -> dimensions
      if ((marker === 0xc0 || marker === 0xc1 || marker === 0xc2) && segLen >= 7) {
        meta.height = buf.readUInt16BE(offset + 3);
        meta.width = buf.readUInt16BE(offset + 5);
        break;
      }

      offset += segLen;
    }
    return meta;
  }

  return {};
}

function isTextExtractable(filename, mimeType) {
  const ext = path.extname(filename || '').toLowerCase();
  const mime = String(mimeType || '').toLowerCase();
  return (
    TEXT_EXTENSIONS.has(ext) ||
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime === 'application/javascript'
  );
}

/**
 * Pure-JS local extractor: reads UTF-8 text snippets, parses basic image metadata,
 * and derives initial filename/category keywords.
 */
function extractLocalMetadata(fileRow, absolutePath, config = getAiConfig()) {
  const filename = String(fileRow?.name || '');
  const mimeType = String(fileRow?.mime_type || 'application/octet-stream');
  const ext = path.extname(filename).toLowerCase();
  const baseName = path.basename(filename, ext);
  const category = classifyFileCategory(filename, mimeType);

  const tags = [];
  if (category === 'image') tags.push('obraz');
  else if (category === 'video') tags.push('wideo');
  else if (category === 'document') tags.push('dokument');
  if (CODE_EXTENSIONS.has(ext)) tags.push('kod');
  if (ext && ext.length <= 8) tags.push(ext.slice(1));

  // Extract meaningful words from filename
  const nameTokens = baseName
    .split(/[^A-Za-zÀ-ž0-9]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !/^\d{5,}$/.test(t));
  for (const tok of nameTokens.slice(0, 8)) {
    tags.push(tok.toLowerCase());
  }

  let extractedText = '';
  let exif = {};

  if (absolutePath && fs.existsSync(absolutePath)) {
    if (isTextExtractable(filename, mimeType)) {
      const buf = readHeadBytes(absolutePath, config.maxTextBytes);
      if (buf.length > 0) {
        extractedText = buf
          .toString('utf8')
          .split('\0')
          .join(' ')
          .replace(/\r\n/g, '\n')
          .trim()
          .slice(0, config.maxTextBytes);
      }
    } else if (category === 'image') {
      const head = readHeadBytes(absolutePath, 64 * 1024);
      exif = parseImageHeaderMetadata(head);
    }
  }

  let caption = '';
  if (category === 'image' && exif.width && exif.height) {
    caption = `Obraz ${exif.format ? exif.format.toUpperCase() : ''} (${exif.width}×${exif.height} px)`
      .replace(/\s+/g, ' ')
      .trim();
  }

  return {
    category,
    caption,
    tags: normalizeTags(tags),
    extractedText,
    exif,
  };
}

function parseVisionOutput(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  // Try JSON extraction first
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const obj = JSON.parse(jsonMatch[0]);
      const caption = typeof obj.caption === 'string'
        ? obj.caption.trim()
        : typeof obj.description === 'string'
          ? obj.description.trim()
          : '';
      const tags = normalizeTags(obj.tags || obj.keywords || []);
      if (caption || tags.length > 0) {
        return { caption: caption.slice(0, 300), tags };
      }
    } catch {
      // fall through to line parsing
    }
  }

  let caption = '';
  let tags = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (/^(tags|tagi|keywords|słowa kluczowe)\s*:/i.test(trimmed)) {
      tags = normalizeTags(trimmed.replace(/^[^:]+:/, ''));
    } else if (/^(caption|opis|description)\s*:/i.test(trimmed)) {
      caption = trimmed.replace(/^[^:]+:/, '').trim();
    } else if (!caption && trimmed) {
      caption = trimmed;
    }
  }

  if (!caption && tags.length === 0) return null;
  return { caption: caption.slice(0, 300), tags };
}

async function describeImageWithLlm(absolutePath, mimeType, config, fetchImpl = globalThis.fetch) {
  if (!absolutePath || config.provider === 'local' || typeof fetchImpl !== 'function') {
    return null;
  }

  let stat;
  try {
    stat = fs.statSync(absolutePath);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.size === 0 || stat.size > config.maxImageBytes) {
    return null;
  }

  const base64 = fs.readFileSync(absolutePath).toString('base64');
  const prompt =
    'Describe this image concisely in 1 short sentence and provide 4 to 8 descriptive comma-separated tags. ' +
    'Reply as JSON: {"caption":"...","tags":["..."]}.';

  try {
    if (config.provider === 'openai') {
      const headers = { 'Content-Type': 'application/json' };
      if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
      const res = await fetchWithTimeout(
        fetchImpl,
        `${config.baseUrl}/v1/chat/completions`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: config.visionModel,
            temperature: 0.2,
            max_tokens: 140,
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'text', text: prompt },
                  {
                    type: 'image_url',
                    image_url: { url: `data:${mimeType || 'image/jpeg'};base64,${base64}` },
                  },
                ],
              },
            ],
          }),
        },
        config.timeoutMs,
      );
      if (!res.ok) return null;
      const body = await res.json().catch(() => null);
      const content = body?.choices?.[0]?.message?.content;
      return parseVisionOutput(content);
    }

    // Ollama /api/generate
    const res = await fetchWithTimeout(
      fetchImpl,
      `${config.baseUrl}/api/generate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: config.visionModel,
          prompt,
          images: [base64],
          stream: false,
          options: { num_predict: 140, temperature: 0.2 },
        }),
      },
      config.timeoutMs,
    );
    if (!res.ok) return null;
    const body = await res.json().catch(() => null);
    return parseVisionOutput(body?.response);
  } catch {
    return null;
  }
}

function getFileAiRecord(db, userId, fileId) {
  return db
    .prepare('SELECT * FROM file_ai_index WHERE file_id = ? AND user_id = ?')
    .get(fileId, userId);
}

/**
 * Indexes a single file into `file_ai_index` via sequential queue (concurrency=1).
 */
async function indexFileRecord(db, fileRow, opts = {}) {
  return enqueueIndexTask(async () => {
    if (!fileRow || !fileRow.id || !fileRow.user_id) {
      return { indexed: false, skipped: true, llmUsed: false, record: null };
    }

    const config = opts.config || getAiConfig(opts.env);
    const fetchImpl = opts.fetchImpl || globalThis.fetch;
    const resolveFilePath = opts.resolveFilePath || defaultResolveFilePath;
    const existing = getFileAiRecord(db, fileRow.user_id, fileRow.id);

    if (existing && existing.status === 'indexed' && !opts.force) {
      return { indexed: false, skipped: true, llmUsed: false, record: existing };
    }

    const absolutePath = resolveFilePath(fileRow.user_id, fileRow.storage_path);
    const local = extractLocalMetadata(fileRow, absolutePath, config);

    let caption = local.caption;
    let modelUsed = 'local-index';
    let llmUsed = false;
    let mergedTags = [...local.tags];

    // Preserve any previously saved custom user tags on re-index
    if (existing) {
      const existingExif = safeParseJson(existing.exif_json, {});
      if (Array.isArray(existingExif.userTags)) {
        mergedTags = normalizeTags([...existingExif.userTags, ...mergedTags]);
      }
    }

    const canUseVision =
      opts.useLlm !== false &&
      opts.llmReachable !== false &&
      config.provider !== 'local' &&
      local.category === 'image';

    if (canUseVision) {
      const vision = await describeImageWithLlm(
        absolutePath,
        fileRow.mime_type,
        config,
        fetchImpl,
      );
      if (vision) {
        if (vision.caption) caption = vision.caption;
        mergedTags = normalizeTags([...vision.tags, ...mergedTags]);
        modelUsed = `${config.provider}:${config.visionModel}`;
        llmUsed = true;
      }
    }

    const exifToStore = { ...local.exif };
    if (existing) {
      const existingExif = safeParseJson(existing.exif_json, {});
      if (Array.isArray(existingExif.userTags) && existingExif.userTags.length > 0) {
        exifToStore.userTags = existingExif.userTags;
      }
    }

    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO file_ai_index (
        file_id, user_id, status, caption, tags_json, extracted_text, exif_json, model_used, indexed_at
      )
      VALUES (?, ?, 'indexed', ?, ?, ?, ?, ?, ?)
      ON CONFLICT(file_id) DO UPDATE SET
        user_id = excluded.user_id,
        status = excluded.status,
        caption = excluded.caption,
        tags_json = excluded.tags_json,
        extracted_text = excluded.extracted_text,
        exif_json = excluded.exif_json,
        model_used = excluded.model_used,
        indexed_at = excluded.indexed_at
    `).run(
      fileRow.id,
      fileRow.user_id,
      caption,
      JSON.stringify(mergedTags),
      local.extractedText,
      JSON.stringify(exifToStore),
      modelUsed,
      now,
    );

    const saved = getFileAiRecord(db, fileRow.user_id, fileRow.id);
    return { indexed: true, skipped: false, llmUsed, record: saved };
  });
}

/**
 * Indexes all unindexed (or forced / single) files for a specific user sequentially.
 */
async function indexUserFiles(db, userId, opts = {}) {
  const config = opts.config || getAiConfig(opts.env);
  const fetchImpl = opts.fetchImpl || globalThis.fetch;

  const rows = opts.fileId
    ? db
        .prepare(
          'SELECT * FROM files WHERE id = ? AND user_id = ? AND in_trash = 0 AND is_folder = 0',
        )
        .all(opts.fileId, userId)
    : db
        .prepare(
          'SELECT * FROM files WHERE user_id = ? AND in_trash = 0 AND is_folder = 0 ORDER BY updated_at DESC',
        )
        .all(userId);

  const hasImageWork = rows.some((r) => {
    if (classifyFileCategory(r.name, r.mime_type) !== 'image') return false;
    if (opts.force) return true;
    const existing = getFileAiRecord(db, userId, r.id);
    return !existing || existing.status !== 'indexed';
  });

  // Probe once before looping so offline endpoints never stall each image
  let llmReachable = false;
  if (opts.useLlm !== false && config.provider !== 'local' && hasImageWork) {
    if (typeof opts.llmReachable === 'boolean') {
      llmReachable = opts.llmReachable;
    } else {
      const probe = await probeLlmStatus({ config, fetchImpl });
      llmReachable = probe.reachable;
    }
  }

  let indexed = 0;
  let skipped = 0;
  let llmUsed = false;

  for (const row of rows) {
    const res = await indexFileRecord(db, row, {
      ...opts,
      config,
      fetchImpl,
      llmReachable,
    });
    if (res.indexed) indexed += 1;
    if (res.skipped) skipped += 1;
    if (res.llmUsed) llmUsed = true;
  }

  return {
    indexed,
    skipped,
    total: rows.length,
    llmUsed,
  };
}

/**
 * Saves custom user tags for a file owned by `userId`, preserving existing AI index data.
 */
function updateFileTags(db, userId, fileId, rawTags, opts = {}) {
  const fileRow = db
    .prepare('SELECT * FROM files WHERE id = ? AND user_id = ? AND in_trash = 0')
    .get(fileId, userId);
  if (!fileRow) return null;

  const cleanedTags = normalizeTags(rawTags);
  const existing = getFileAiRecord(db, userId, fileId);
  const now = new Date().toISOString();

  if (existing) {
    const exif = safeParseJson(existing.exif_json, {});
    exif.userTags = cleanedTags;
    const nextTags = opts.merge
      ? normalizeTags([...safeParseJson(existing.tags_json, []), ...cleanedTags])
      : cleanedTags;

    db.prepare(`
      UPDATE file_ai_index
      SET tags_json = ?, exif_json = ?, status = 'indexed', indexed_at = ?
      WHERE file_id = ? AND user_id = ?
    `).run(JSON.stringify(nextTags), JSON.stringify(exif), now, fileId, userId);
  } else {
    const resolveFilePath = opts.resolveFilePath || defaultResolveFilePath;
    const absolutePath = resolveFilePath(userId, fileRow.storage_path);
    const local = extractLocalMetadata(fileRow, absolutePath, opts.config || getAiConfig(opts.env));
    const nextTags = opts.merge
      ? normalizeTags([...local.tags, ...cleanedTags])
      : cleanedTags;
    const exif = { ...local.exif, userTags: cleanedTags };

    db.prepare(`
      INSERT INTO file_ai_index (
        file_id, user_id, status, caption, tags_json, extracted_text, exif_json, model_used, indexed_at
      )
      VALUES (?, ?, 'indexed', ?, ?, ?, ?, 'local-index', ?)
    `).run(
      fileId,
      userId,
      local.caption,
      JSON.stringify(nextTags),
      local.extractedText,
      JSON.stringify(exif),
      now,
    );
  }

  const saved = getFileAiRecord(db, userId, fileId);
  return {
    fileId: saved.file_id,
    indexed: saved.status === 'indexed',
    caption: saved.caption || '',
    tags: safeParseJson(saved.tags_json, []),
    exif: safeParseJson(saved.exif_json, {}),
    modelUsed: saved.model_used || 'local-index',
    indexedAt: saved.indexed_at,
  };
}

/**
 * Parses natural-language Polish & English queries into structured search intent.
 */
function parseNaturalQuery(rawQuery) {
  const query = String(rawQuery || '').trim();
  const folded = foldDiacritics(query);
  const tokens = tokenize(query);

  let intent = 'search';
  if (/\b(ile|policz|liczba|ilosc)\b/.test(folded) || /\bhow\s+(many|much)\b/.test(folded) || /\bcount\b/.test(folded)) {
    intent = 'count';
  } else if (/\b(najwieksz\w*|najciezsz\w*|largest|biggest|heaviest)\b/.test(folded)) {
    intent = 'largest';
  } else if (/\b(ostatni\w*|najnowsz\w*|recent|latest|newest)\b/.test(folded)) {
    intent = 'recent';
  }

  let category = null;
  let extensionFilter = null;
  let codeFilter = false;
  const topicTerms = [];

  for (const tok of tokens) {
    if (PURE_CATEGORY_WORDS.image.has(tok)) {
      category = category || 'image';
      continue;
    }
    if (PURE_CATEGORY_WORDS.video.has(tok)) {
      category = category || 'video';
      continue;
    }
    if (PURE_CATEGORY_WORDS.document.has(tok)) {
      category = category || 'document';
      continue;
    }

    if (tok === 'pdf' || tok === 'pdfy' || tok === 'pdfow' || tok === 'pdfa') {
      extensionFilter = '.pdf';
      continue;
    }
    if (tok === 'kod' || tok === 'kodem' || tok === 'kodu' || tok === 'code') {
      codeFilter = true;
      continue;
    }

    if (STOP_WORDS.has(tok) || tok.length < 2) {
      continue;
    }

    topicTerms.push(tok);
  }

  return {
    raw: query,
    folded,
    intent,
    category,
    extensionFilter,
    codeFilter,
    topicTerms: Array.from(new Set(topicTerms)),
  };
}

function matchVariantsAgainstTokens(variants, targetTokens, targetStems, targetFolded) {
  for (const variant of variants) {
    if (targetTokens.has(variant) || targetStems.has(variant)) {
      return 'exact';
    }
    if (variant.length >= 3) {
      for (const tok of targetTokens) {
        if (tok.startsWith(variant) || (tok.length >= 4 && variant.startsWith(tok))) {
          return 'prefix';
        }
      }
      if (variant.length >= 4 && targetFolded.includes(variant)) {
        return 'substring';
      }
    }
  }
  return null;
}

function buildSnippet(extractedText, topicTerms) {
  if (!extractedText) return '';
  const clean = extractedText.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (topicTerms.length === 0) return clean.slice(0, 140);

  const folded = foldDiacritics(clean);
  let pos = -1;
  for (const term of topicTerms) {
    const variants = expandTermVariants(term);
    for (const v of variants) {
      const idx = folded.indexOf(v);
      if (idx >= 0) {
        pos = idx;
        break;
      }
    }
    if (pos >= 0) break;
  }

  if (pos < 0) return clean.slice(0, 140);
  const start = Math.max(0, pos - 40);
  const end = Math.min(clean.length, pos + 110);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < clean.length ? '…' : '';
  return `${prefix}${clean.slice(start, end).trim()}${suffix}`;
}

function formatBytesPl(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function pluralizePl(count, singular, paucal, plural) {
  if (count === 1) return `${count} ${singular}`;
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${count} ${paucal}`;
  }
  return `${count} ${plural}`;
}

function nounForFilter(parsed, count) {
  if (parsed.extensionFilter === '.pdf') return pluralizePl(count, 'plik PDF', 'pliki PDF', 'plików PDF');
  if (parsed.codeFilter) return pluralizePl(count, 'plik z kodem', 'pliki z kodem', 'plików z kodem');
  if (parsed.category === 'image') return pluralizePl(count, 'zdjęcie', 'zdjęcia', 'zdjęć');
  if (parsed.category === 'video') return pluralizePl(count, 'plik wideo', 'pliki wideo', 'plików wideo');
  if (parsed.category === 'document') return pluralizePl(count, 'dokument', 'dokumenty', 'dokumentów');
  return pluralizePl(count, 'plik', 'pliki', 'plików');
}

function buildDeterministicAnswer(parsed, matches) {
  const count = matches.length;
  const topicDesc = parsed.topicTerms.length > 0 ? ` dla hasła „${parsed.topicTerms.join(' ')}”` : '';

  if (count === 0) {
    if (parsed.category === 'image') {
      return `Nie znalazłem żadnych zdjęć${topicDesc} w Twojej chmurze.`;
    }
    if (parsed.extensionFilter === '.pdf') {
      return `Nie znalazłem żadnych plików PDF${topicDesc} w Twojej chmurze.`;
    }
    if (parsed.category === 'document') {
      return `Nie znalazłem żadnych dokumentów${topicDesc} w Twojej chmurze.`;
    }
    return `Nie znalazłem żadnych plików${topicDesc} w Twojej chmurze.`;
  }

  const noun = nounForFilter(parsed, count);
  const topPreview = matches
    .slice(0, 4)
    .map((m) => m.name)
    .join(', ');
  const moreSuffix = count > 4 ? ` oraz ${count - 4} więcej` : '';

  if (parsed.intent === 'count') {
    return `Masz ${noun}${topicDesc}: ${topPreview}${moreSuffix}.`;
  }

  if (parsed.intent === 'largest') {
    const topWithSize = matches
      .slice(0, 4)
      .map((m) => `${m.name} (${formatBytesPl(m.sizeBytes)})`)
      .join(', ');
    return `Największe pasujące pliki (${noun}): ${topWithSize}${moreSuffix}.`;
  }

  if (parsed.intent === 'recent') {
    return `Ostatnio zmodyfikowane (${noun}): ${topPreview}${moreSuffix}.`;
  }

  return `Znalazłem ${noun}${topicDesc}: ${topPreview}${moreSuffix}.`;
}

async function enrichAnswerWithLlm(query, parsed, matches, fallbackAnswer, config, fetchImpl) {
  if (config.provider === 'local' || typeof fetchImpl !== 'function') {
    return null;
  }

  const metadataSummary = matches.slice(0, 8).map((f) => ({
    name: f.name,
    type: f.type,
    size: formatBytesPl(f.sizeBytes),
    tags: f.tags.slice(0, 6),
    caption: f.caption ? f.caption.slice(0, 120) : '',
    snippet: f.snippet ? f.snippet.slice(0, 120) : '',
  }));

  const prompt = [
    'Jesteś lokalnym asystentem plików w aplikacji PrivateCloud.',
    'Odpowiedz po polsku w 1-2 krótkich, konkretnych zdaniach WYŁĄCZNIE na podstawie poniższych faktów.',
    'Nie wymyślaj żadnych plików ani liczb innych niż podana liczba dopasowań.',
    `Pytanie użytkownika: ${query}`,
    `Dokładna liczba dopasowanych plików: ${matches.length}`,
    `Dopasowane pliki (JSON): ${JSON.stringify(metadataSummary)}`,
    `Podstawowa odpowiedź: ${fallbackAnswer}`,
  ].join('\n');

  try {
    if (config.provider === 'openai') {
      const headers = { 'Content-Type': 'application/json' };
      if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
      const res = await fetchWithTimeout(
        fetchImpl,
        `${config.baseUrl}/v1/chat/completions`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: config.chatModel,
            temperature: 0.2,
            max_tokens: 140,
            messages: [{ role: 'user', content: prompt }],
          }),
        },
        config.timeoutMs,
      );
      if (!res.ok) return null;
      const body = await res.json().catch(() => null);
      const text = String(body?.choices?.[0]?.message?.content || '').trim();
      return text || null;
    }

    // Ollama /api/generate
    const res = await fetchWithTimeout(
      fetchImpl,
      `${config.baseUrl}/api/generate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: config.chatModel,
          prompt,
          stream: false,
          options: { num_predict: 140, temperature: 0.2 },
        }),
      },
      config.timeoutMs,
    );
    if (!res.ok) return null;
    const body = await res.json().catch(() => null);
    const text = String(body?.response || '').trim();
    return text || null;
  } catch {
    return null;
  }
}

/**
 * Natural-language query engine scoped strictly to `userId`.
 */
async function answerQueryForUser(db, userId, query, opts = {}) {
  const config = opts.config || getAiConfig(opts.env);
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  const parsed = parseNaturalQuery(query);

  // Strictly tenant-isolated SQL query
  const rows = db
    .prepare(`
      SELECT
        f.id, f.user_id, f.name, f.mime_type, f.size_bytes, f.storage_path,
        f.synced, f.in_trash, f.created_at, f.updated_at,
        a.caption, a.tags_json, a.extracted_text, a.exif_json, a.model_used, a.indexed_at
      FROM files f
      LEFT JOIN file_ai_index a
        ON a.file_id = f.id AND a.user_id = f.user_id
      WHERE f.user_id = ? AND f.in_trash = 0 AND f.is_folder = 0
    `)
    .all(userId);

  const scoredCandidates = [];

  for (const row of rows) {
    const category = classifyFileCategory(row.name, row.mime_type);
    const ext = path.extname(row.name || '').toLowerCase();
    const mime = String(row.mime_type || '').toLowerCase();

    if (parsed.category && category !== parsed.category) {
      continue;
    }

    if (parsed.extensionFilter) {
      const isPdf = ext === '.pdf' || mime === 'application/pdf';
      if (!isPdf) continue;
    }

    const tags = safeParseJson(row.tags_json, []);
    const caption = String(row.caption || '');
    const extractedText = String(row.extracted_text || '');

    if (parsed.codeFilter) {
      const hasCodeTag = tags.some((t) => {
        const ft = foldDiacritics(t);
        return ft === 'kod' || ft === 'code';
      });
      if (!CODE_EXTENSIONS.has(ext) && !hasCodeTag) {
        continue;
      }
    }

    const nameFolded = foldDiacritics(row.name);
    const nameTokens = new Set(tokenize(row.name));
    const nameStems = new Set(Array.from(nameTokens).map(stemWord));

    const tagsFolded = foldDiacritics(tags.join(' '));
    const tagTokens = new Set(tokenize(tags.join(' ')));
    const tagStems = new Set(Array.from(tagTokens).map(stemWord));

    const captionFolded = foldDiacritics(caption);
    const captionTokens = new Set(tokenize(caption));
    const captionStems = new Set(Array.from(captionTokens).map(stemWord));

    const textFolded = foldDiacritics(extractedText);
    const textTokens = new Set(tokenize(extractedText));
    const textStems = new Set(Array.from(textTokens).map(stemWord));

    const mimeFolded = foldDiacritics(mime);

    let score = 0;
    let matchedTermCount = 0;
    const matchedIn = new Set();

    if (parsed.topicTerms.length === 0) {
      score = 1;
    } else {
      for (const term of parsed.topicTerms) {
        const variants = expandTermVariants(term);
        let termScore = 0;

        const nameHit = matchVariantsAgainstTokens(variants, nameTokens, nameStems, nameFolded);
        if (nameHit) {
          termScore += nameHit === 'exact' ? 12 : nameHit === 'prefix' ? 9 : 6;
          matchedIn.add('nazwa');
        }

        const tagHit = matchVariantsAgainstTokens(variants, tagTokens, tagStems, tagsFolded);
        if (tagHit) {
          termScore += tagHit === 'exact' ? 14 : tagHit === 'prefix' ? 10 : 7;
          matchedIn.add('tagi');
        }

        const captionHit = matchVariantsAgainstTokens(variants, captionTokens, captionStems, captionFolded);
        if (captionHit) {
          termScore += captionHit === 'exact' ? 10 : captionHit === 'prefix' ? 7 : 5;
          matchedIn.add('opis AI');
        }

        const textHit = matchVariantsAgainstTokens(variants, textTokens, textStems, textFolded);
        if (textHit) {
          termScore += textHit === 'exact' ? 8 : textHit === 'prefix' ? 6 : 4;
          matchedIn.add('treść');
        }

        if (variants.some((v) => v.length >= 3 && mimeFolded.includes(v))) {
          termScore += 3;
          matchedIn.add('typ MIME');
        }

        if (termScore > 0) {
          matchedTermCount += 1;
          score += termScore;
        }
      }
    }

    if (parsed.topicTerms.length > 0 && matchedTermCount === 0) {
      continue;
    }

    scoredCandidates.push({
      row,
      tags,
      caption,
      extractedText,
      score,
      matchedTermCount,
      matchedIn: Array.from(matchedIn),
    });
  }

  // If multiple topic terms were specified, prefer strict ALL-terms matches when available
  let finalMatches = scoredCandidates;
  if (parsed.topicTerms.length > 1) {
    const allMatched = scoredCandidates.filter((c) => c.matchedTermCount === parsed.topicTerms.length);
    if (allMatched.length > 0) {
      finalMatches = allMatched;
    } else if (parsed.intent === 'count') {
      // For count queries, require at least half of topic terms (rounded up) to avoid false positives
      const minRequired = Math.ceil(parsed.topicTerms.length / 2);
      finalMatches = scoredCandidates.filter((c) => c.matchedTermCount >= minRequired);
    }
  }

  // Sort results according to intent
  finalMatches.sort((a, b) => {
    if (parsed.intent === 'largest') {
      return (b.row.size_bytes || 0) - (a.row.size_bytes || 0) || b.score - a.score;
    }
    if (parsed.intent === 'recent') {
      return String(b.row.updated_at || '').localeCompare(String(a.row.updated_at || '')) || b.score - a.score;
    }
    return (
      b.score - a.score ||
      String(b.row.updated_at || '').localeCompare(String(a.row.updated_at || ''))
    );
  });

  const formattedFiles = finalMatches.map((entry) => ({
    id: entry.row.id,
    name: entry.row.name,
    type: guessFileType(entry.row.name, entry.row.mime_type),
    mimeType: entry.row.mime_type || 'application/octet-stream',
    sizeBytes: entry.row.size_bytes,
    modifiedAt: entry.row.updated_at,
    synced: entry.row.synced === 1,
    inTrash: entry.row.in_trash === 1,
    path: '/',
    caption: entry.caption,
    tags: entry.tags,
    matchedIn: entry.matchedIn,
    snippet: buildSnippet(entry.extractedText, parsed.topicTerms),
    modelUsed: entry.row.model_used || 'local-index',
  }));

  const deterministicAnswer = buildDeterministicAnswer(parsed, formattedFiles);
  let answer = deterministicAnswer;
  let mode = 'local-index';
  let modelUsed = 'local-index';

  // Optional local chat LLM enrichment (short probe + safe fallback)
  if (opts.useLlm !== false && config.provider !== 'local') {
    const reachable =
      typeof opts.llmReachable === 'boolean'
        ? opts.llmReachable
        : (await probeLlmStatus({ config, fetchImpl })).reachable;

    if (reachable) {
      const enriched = await enrichAnswerWithLlm(
        parsed.raw,
        parsed,
        formattedFiles,
        deterministicAnswer,
        config,
        fetchImpl,
      );
      if (enriched) {
        answer = enriched;
        mode = 'llm';
        modelUsed = `${config.provider}:${config.chatModel}`;
      }
    }
  }

  return {
    answer,
    intent: parsed.intent,
    count: formattedFiles.length,
    files: formattedFiles,
    mode,
    modelUsed,
  };
}

module.exports = {
  getAiConfig,
  probeLlmStatus,
  foldDiacritics,
  stemWord,
  normalizeTags,
  parseImageHeaderMetadata,
  extractLocalMetadata,
  describeImageWithLlm,
  getFileAiRecord,
  indexFileRecord,
  indexUserFiles,
  updateFileTags,
  parseNaturalQuery,
  answerQueryForUser,
};
