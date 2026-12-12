import { useEffect, useState } from 'react';
import { Download, FileText, Plus, Share2, Tag, X } from 'lucide-react';
import { getAiFileMeta, updateAiFileTags, type AiFileMeta } from '../api/aiApi';
import { fetchFileBlob } from '../api/filesApi';
import { mediaStreamUrl } from '../api/mediaApi';
import type { CloudFile } from '../types';

const TEXT_EXTENSIONS = new Set([
  '.txt', '.md', '.csv', '.json', '.xml', '.html', '.htm', '.css',
  '.js', '.mjs', '.ts', '.tsx', '.yml', '.yaml', '.log', '.ini', '.conf',
]);

const MAX_TEXT_PREVIEW_BYTES = 100 * 1024;

function getPreviewKind(file: CloudFile): 'image' | 'video' | 'pdf' | 'text' | 'unsupported' {
  const lower = file.name.toLowerCase();
  const dot = lower.lastIndexOf('.');
  const ext = dot >= 0 ? lower.slice(dot) : '';
  const mime = (file.mimeType || '').toLowerCase();

  if (file.type === 'image' || mime.startsWith('image/')) return 'image';
  if (file.type === 'video' || mime.startsWith('video/')) return 'video';
  if (ext === '.pdf' || mime === 'application/pdf') return 'pdf';
  if (
    TEXT_EXTENSIONS.has(ext) ||
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml'
  ) {
    return 'text';
  }
  return 'unsupported';
}

interface LoadedPreview {
  fileId: string;
  textContent: string | null;
  textTruncated: boolean;
  pdfUrl: string | null;
  error: string | null;
}

interface FilePreviewModalProps {
  file: CloudFile | null;
  onClose: () => void;
  onDownload: (file: CloudFile) => void;
  onShare: (file: CloudFile) => void;
}

export function FilePreviewModal({ file, onClose, onDownload, onShare }: FilePreviewModalProps) {
  const [loaded, setLoaded] = useState<LoadedPreview | null>(null);
  const [aiMeta, setAiMeta] = useState<AiFileMeta | null>(null);
  const [newTag, setNewTag] = useState('');
  const [savingTags, setSavingTags] = useState(false);
  const [tagError, setTagError] = useState<string | null>(null);

  useEffect(() => {
    if (!file) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [file, onClose]);

  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    const targetId = file.id;
    void getAiFileMeta(targetId)
      .then((meta) => {
        if (!cancelled) {
          setAiMeta(meta);
          setTagError(null);
        }
      })
      .catch(() => {
        // Optional AI metadata; keep modal functional if unavailable
      });
    return () => {
      cancelled = true;
    };
  }, [file]);

  useEffect(() => {
    if (!file) return;
    const kind = getPreviewKind(file);
    if (kind !== 'text' && kind !== 'pdf') return;

    let cancelled = false;
    let objectUrl: string | null = null;
    const targetId = file.id;

    void fetchFileBlob(targetId)
      .then(async ({ blob }) => {
        if (cancelled) return;
        if (kind === 'text') {
          const slice = blob.size > MAX_TEXT_PREVIEW_BYTES ? blob.slice(0, MAX_TEXT_PREVIEW_BYTES) : blob;
          const text = await slice.text();
          if (cancelled) return;
          setLoaded({
            fileId: targetId,
            textContent: text,
            textTruncated: blob.size > MAX_TEXT_PREVIEW_BYTES,
            pdfUrl: null,
            error: null,
          });
        } else {
          objectUrl = URL.createObjectURL(blob);
          setLoaded({
            fileId: targetId,
            textContent: null,
            textTruncated: false,
            pdfUrl: objectUrl,
            error: null,
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoaded({
            fileId: targetId,
            textContent: null,
            textTruncated: false,
            pdfUrl: null,
            error: 'Nie udało się załadować podglądu pliku.',
          });
        }
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file]);

  if (!file) return null;

  const kind = getPreviewKind(file);
  const needsFetch = kind === 'text' || kind === 'pdf';
  const current = loaded?.fileId === file.id ? loaded : null;
  const currentAi = aiMeta?.fileId === file.id ? aiMeta : null;
  const tags = currentAi?.tags ?? [];
  const loading = needsFetch && !current;
  const error = current?.error ?? null;

  const saveTags = async (nextTags: string[]) => {
    setSavingTags(true);
    setTagError(null);
    try {
      const updated = await updateAiFileTags(file.id, nextTags);
      setAiMeta(updated);
    } catch {
      setTagError('Nie udało się zapisać tagów.');
    } finally {
      setSavingTags(false);
    }
  };

  const handleAddTag = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newTag.trim().replace(/^#/, '');
    if (!cleaned) return;
    if (tags.some((t) => t.toLowerCase() === cleaned.toLowerCase())) {
      setNewTag('');
      return;
    }
    setNewTag('');
    void saveTags([...tags, cleaned]);
  };

  const handleRemoveTag = (tagToRemove: string) => {
    void saveTags(tags.filter((t) => t !== tagToRemove));
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="preview-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel preview-modal">
        <div className="modal-header">
          <div className="modal-title-wrap">
            <h3 id="preview-modal-title">{file.name}</h3>
            <span className="subtitle">
              {file.size} · {file.modified}
              {file.mimeType ? ` · ${file.mimeType}` : ''}
            </span>
          </div>
          <div className="modal-actions">
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => onDownload(file)}
            >
              <Download size={15} />
              Pobierz
            </button>
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => onShare(file)}
            >
              <Share2 size={15} />
              Udostępnij
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={onClose}
              aria-label="Zamknij podgląd"
              title="Zamknij (Esc)"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="preview-body">
          {loading && (
            <div className="preview-loading">
              <div className="skeleton skeleton-preview" />
            </div>
          )}

          {!loading && error && (
            <div className="preview-fallback">
              <FileText size={40} />
              <p>{error}</p>
            </div>
          )}

          {!loading && !error && kind === 'image' && (
            <img
              src={mediaStreamUrl(file.id)}
              alt={file.name}
              className="preview-media"
            />
          )}

          {!loading && !error && kind === 'video' && (
            <video
              key={file.id}
              controls
              className="preview-media"
              src={mediaStreamUrl(file.id)}
            >
              Twoja przeglądarka nie obsługuje wideo HTML5.
            </video>
          )}

          {!loading && !error && kind === 'pdf' && current?.pdfUrl && (
            <iframe
              title={file.name}
              src={current.pdfUrl}
              className="preview-pdf-frame"
            />
          )}

          {!loading && !error && kind === 'text' && current?.textContent !== null && current && (
            <div className="preview-text-wrap">
              <pre className="preview-text">{current.textContent}</pre>
              {current.textTruncated && (
                <p className="subtitle">Podgląd skrócony do pierwszych 100 KB — pobierz plik, aby zobaczyć całość.</p>
              )}
            </div>
          )}

          {!loading && !error && kind === 'unsupported' && (
            <div className="preview-fallback">
              <FileText size={40} />
              <p>Podgląd w przeglądarce nie jest dostępny dla tego formatu pliku.</p>
              <button type="button" className="btn-primary" onClick={() => onDownload(file)}>
                <Download size={16} />
                Pobierz plik
              </button>
            </div>
          )}
        </div>

        <div className="preview-tags-bar">
          <div className="preview-tags-row">
            <span className="preview-tags-label">
              <Tag size={14} aria-hidden="true" />
              Tagi AI / własne:
            </span>
            <div className="preview-tags-list">
              {tags.length === 0 ? (
                <span className="subtitle">Brak tagów</span>
              ) : (
                tags.map((tag) => (
                  <span key={tag} className="tag-chip">
                    #{tag}
                    <button
                      type="button"
                      className="tag-chip-remove"
                      disabled={savingTags}
                      onClick={() => handleRemoveTag(tag)}
                      aria-label={`Usuń tag ${tag}`}
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))
              )}
            </div>
            <form className="preview-tag-form" onSubmit={handleAddTag}>
              <input
                type="text"
                value={newTag}
                onChange={(e) => setNewTag(e.target.value)}
                placeholder="Dodaj tag…"
                aria-label="Dodaj tag do pliku"
                disabled={savingTags}
              />
              <button
                type="submit"
                className="btn-secondary btn-sm"
                disabled={savingTags || newTag.trim() === ''}
              >
                <Plus size={13} aria-hidden="true" />
                Dodaj
              </button>
            </form>
          </div>
          {currentAi?.caption && (
            <p className="preview-ai-caption">Opis AI: {currentAi.caption}</p>
          )}
          {tagError && <p className="ai-error">{tagError}</p>}
        </div>
      </div>
    </div>
  );
}
