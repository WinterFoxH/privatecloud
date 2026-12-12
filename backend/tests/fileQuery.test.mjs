import { createRequire } from 'node:module';
import { expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { classifyFileCategory, filterAndSortFiles, parseFileQuery } = require('../src/fileQuery');

const fixtures = [
  {
    id: '1',
    name: 'Wakacje_2026.jpg',
    mime_type: 'image/jpeg',
    size_bytes: 2_500_000,
    updated_at: '2026-04-02T10:00:00.000Z',
  },
  {
    id: '2',
    name: 'Raport_Kwartalny.pdf',
    mime_type: 'application/pdf',
    size_bytes: 450_000,
    updated_at: '2026-04-04T12:00:00.000Z',
  },
  {
    id: '3',
    name: 'Prezentacja_Demo.mp4',
    mime_type: 'video/mp4',
    size_bytes: 18_000_000,
    updated_at: '2026-04-01T08:00:00.000Z',
  },
  {
    id: '4',
    name: 'backup_serwer.tar.gz',
    mime_type: 'application/gzip',
    size_bytes: 9_000_000,
    updated_at: '2026-04-03T15:30:00.000Z',
  },
  {
    id: '5',
    name: 'notatki.txt',
    mime_type: 'text/plain',
    size_bytes: 1_200,
    updated_at: '2026-04-05T09:00:00.000Z',
  },
];

it('FQ-01 parseFileQuery applies safe defaults for missing or invalid params', () => {
  expect(parseFileQuery()).toEqual({ q: '', category: 'all', sort: 'newest' });
  expect(parseFileQuery({ q: '  raport  ', category: 'bogus', sort: 'unknown' })).toEqual({
    q: 'raport',
    category: 'all',
    sort: 'newest',
  });
});

it('FQ-02 classifyFileCategory maps images, videos, documents and other files', () => {
  expect(classifyFileCategory('foto.png', 'image/png')).toBe('image');
  expect(classifyFileCategory('clip.webm', 'video/webm')).toBe('video');
  expect(classifyFileCategory('notes.md', 'text/markdown')).toBe('document');
  expect(classifyFileCategory('sprawozdanie.pdf', 'application/pdf')).toBe('document');
  expect(classifyFileCategory('archive.zip', 'application/zip')).toBe('other');
  expect(classifyFileCategory('unknown.bin', 'application/octet-stream')).toBe('other');
});

it('FQ-03 filters case-insensitively by filename and mime type', () => {
  const byName = filterAndSortFiles(fixtures, { q: 'RAPORT' });
  expect(byName.map((r) => r.id)).toEqual(['2']);

  const byMime = filterAndSortFiles(fixtures, { q: 'video/mp4' });
  expect(byMime.map((r) => r.id)).toEqual(['3']);
});

it('FQ-04 filters by category and combines with search query', () => {
  expect(filterAndSortFiles(fixtures, { category: 'image' }).map((r) => r.id)).toEqual(['1']);
  expect(filterAndSortFiles(fixtures, { category: 'video' }).map((r) => r.id)).toEqual(['3']);
  expect(filterAndSortFiles(fixtures, { category: 'document' }).map((r) => r.id)).toEqual(['5', '2']);
  expect(filterAndSortFiles(fixtures, { category: 'other' }).map((r) => r.id)).toEqual(['4']);
  expect(filterAndSortFiles(fixtures, { category: 'document', q: 'txt' }).map((r) => r.id)).toEqual(['5']);
});

it('FQ-05 sorts by newest, oldest, name and size without mutating input', () => {
  const originalOrder = fixtures.map((r) => r.id);

  expect(filterAndSortFiles(fixtures, { sort: 'newest' }).map((r) => r.id)).toEqual(['5', '2', '4', '1', '3']);
  expect(filterAndSortFiles(fixtures, { sort: 'oldest' }).map((r) => r.id)).toEqual(['3', '1', '4', '2', '5']);
  expect(filterAndSortFiles(fixtures, { sort: 'name_asc' }).map((r) => r.id)).toEqual(['4', '5', '3', '2', '1']);
  expect(filterAndSortFiles(fixtures, { sort: 'name_desc' }).map((r) => r.id)).toEqual(['1', '2', '3', '5', '4']);
  expect(filterAndSortFiles(fixtures, { sort: 'size_desc' }).map((r) => r.id)).toEqual(['3', '4', '1', '2', '5']);
  expect(filterAndSortFiles(fixtures, { sort: 'size_asc' }).map((r) => r.id)).toEqual(['5', '2', '1', '4', '3']);

  expect(fixtures.map((r) => r.id)).toEqual(originalOrder);
});
