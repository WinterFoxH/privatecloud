/**
 * Pure query, filtering and sorting helpers for GET /api/files.
 */
const path = require('path');

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.bmp', '.avif']);
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mkv', '.avi', '.mov', '.m4v']);
const ARCHIVE_EXTS = new Set(['.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz']);
const DOCUMENT_EXTS = new Set([
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.odt', '.ods', '.odp', '.rtf', '.txt', '.md', '.csv',
  '.json', '.xml', '.html', '.htm', '.css', '.js', '.mjs', '.ts', '.tsx',
  '.yml', '.yaml', '.log', '.ini', '.conf', '.tex',
]);

const VALID_CATEGORIES = new Set(['all', 'image', 'video', 'document', 'other']);
const VALID_SORTS = new Set([
  'newest',
  'oldest',
  'name_asc',
  'name_desc',
  'size_desc',
  'size_asc',
]);

function guessFileType(filename, mimeType) {
  const ext = path.extname(filename || '').toLowerCase();
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (ARCHIVE_EXTS.has(ext)) return 'archive';
  if (mimeType && mimeType.startsWith('image/')) return 'image';
  if (mimeType && mimeType.startsWith('video/')) return 'video';
  return 'document';
}

function classifyFileCategory(filename, mimeType) {
  const ext = path.extname(filename || '').toLowerCase();
  const mime = (mimeType || '').toLowerCase();

  if (IMAGE_EXTS.has(ext) || mime.startsWith('image/')) return 'image';
  if (VIDEO_EXTS.has(ext) || mime.startsWith('video/')) return 'video';
  if (ARCHIVE_EXTS.has(ext)) return 'other';
  if (
    DOCUMENT_EXTS.has(ext) ||
    mime.startsWith('text/') ||
    mime === 'application/pdf' ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime.includes('document') ||
    mime.includes('spreadsheet') ||
    mime.includes('presentation')
  ) {
    return 'document';
  }
  return 'other';
}

function parseFileQuery(query = {}) {
  const rawQ = typeof query.q === 'string' ? query.q.trim() : '';
  const rawCategory = typeof query.category === 'string' ? query.category.trim().toLowerCase() : 'all';
  const rawSort = typeof query.sort === 'string' ? query.sort.trim().toLowerCase() : 'newest';

  return {
    q: rawQ,
    category: VALID_CATEGORIES.has(rawCategory) ? rawCategory : 'all',
    sort: VALID_SORTS.has(rawSort) ? rawSort : 'newest',
  };
}

function compareNames(a, b) {
  return String(a || '').localeCompare(String(b || ''), 'pl', {
    sensitivity: 'base',
    numeric: true,
  });
}

function filterAndSortFiles(rows, query = {}) {
  const { q, category, sort } = parseFileQuery(query);
  const needle = q.toLowerCase();

  const filtered = rows.filter((row) => {
    if (needle) {
      const nameMatch = String(row.name || '').toLowerCase().includes(needle);
      const mimeMatch = String(row.mime_type || '').toLowerCase().includes(needle);
      if (!nameMatch && !mimeMatch) return false;
    }

    if (category !== 'all') {
      if (classifyFileCategory(row.name, row.mime_type) !== category) return false;
    }

    return true;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    switch (sort) {
      case 'oldest':
        return String(a.updated_at || '').localeCompare(String(b.updated_at || '')) || compareNames(a.name, b.name);
      case 'name_asc':
        return compareNames(a.name, b.name);
      case 'name_desc':
        return compareNames(b.name, a.name);
      case 'size_desc':
        return (b.size_bytes || 0) - (a.size_bytes || 0) || compareNames(a.name, b.name);
      case 'size_asc':
        return (a.size_bytes || 0) - (b.size_bytes || 0) || compareNames(a.name, b.name);
      case 'newest':
      default:
        return String(b.updated_at || '').localeCompare(String(a.updated_at || '')) || compareNames(a.name, b.name);
    }
  });

  return sorted;
}

module.exports = {
  guessFileType,
  classifyFileCategory,
  parseFileQuery,
  filterAndSortFiles,
  VALID_CATEGORIES,
  VALID_SORTS,
};
