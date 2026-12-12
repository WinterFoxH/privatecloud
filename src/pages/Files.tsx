import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Archive,
  CloudUpload,
  Download,
  Eye,
  FileSearch,
  FileText,
  Folder,
  Image,
  Share2,
  Sparkles,
  Trash2,
  Upload,
  Video,
} from 'lucide-react';
import { deleteFile, downloadFileToDevice, listFiles, uploadFile } from '../api/filesApi';
import { ApiError } from '../api/client';
import { AiAssistantPanel } from '../components/AiAssistantPanel';
import { FileSearchBar } from '../components/FileSearchBar';
import { FilePreviewModal } from '../components/FilePreviewModal';
import { ToastStack, type ToastItem } from '../components/ToastStack';
import type { CloudFile, FileCategory, FileSort } from '../types';

const iconMap = {
  folder: Folder,
  image: Image,
  video: Video,
  document: FileText,
  archive: Archive,
};

interface UploadProgress {
  current: number;
  total: number;
  fileName: string;
}

export function Files() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [files, setFiles] = useState<CloudFile[]>([]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [category, setCategory] = useState<FileCategory>('all');
  const [sort, setSort] = useState<FileSort>('newest');

  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiRefreshSignal, setAiRefreshSignal] = useState(0);
  const [previewFile, setPreviewFile] = useState<CloudFile | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CloudFile | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const requestSeqRef = useRef(0);

  const pushToast = useCallback((tone: ToastItem['tone'], message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    if (query === debouncedQuery) return;
    const timer = window.setTimeout(() => setDebouncedQuery(query), 180);
    return () => window.clearTimeout(timer);
  }, [query, debouncedQuery]);

  const queryKey = `${debouncedQuery}|${category}|${sort}|${refreshTick}`;
  const initialLoading = loadedKey === null;
  const fetching = loadedKey !== queryKey;

  useEffect(() => {
    const seq = ++requestSeqRef.current;
    const key = queryKey;

    void listFiles({ q: debouncedQuery, category, sort })
      .then((data) => {
        if (seq !== requestSeqRef.current) return;
        setFiles(data.filter((f) => !f.inTrash));
        setError(null);
      })
      .catch((err) => {
        if (seq !== requestSeqRef.current) return;
        const message =
          err instanceof ApiError
            ? `${err.message} (HTTP ${err.status})`
            : err instanceof Error
              ? err.message
              : 'Nie udało się pobrać listy plików';
        setError(message);
      })
      .finally(() => {
        if (seq === requestSeqRef.current) {
          setLoadedKey(key);
        }
      });
  }, [debouncedQuery, category, sort, queryKey]);

  const reloadFiles = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  // Focus search when arriving via topbar shortcut (/files?focus=search)
  useEffect(() => {
    if (searchParams.get('focus') === 'search') {
      searchInputRef.current?.focus();
      const next = new URLSearchParams(searchParams);
      next.delete('focus');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  // Global keyboard shortcuts: "/" or Ctrl+K / Cmd+K focuses search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const active = document.activeElement;
        const tag = active?.tagName.toLowerCase();
        const isEditable =
          tag === 'input' ||
          tag === 'textarea' ||
          tag === 'select' ||
          (active instanceof HTMLElement && active.isContentEditable);
        if (!isEditable) {
          e.preventDefault();
          searchInputRef.current?.focus();
        }
      }

      if (e.key === 'Escape' && deleteTarget && !deleting) {
        setDeleteTarget(null);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleteTarget, deleting]);

  const hasActiveFilters = query.trim() !== '' || category !== 'all' || sort !== 'newest';

  const resetFilters = () => {
    setQuery('');
    setDebouncedQuery('');
    setCategory('all');
    setSort('newest');
  };

  const uploadBatch = async (fileList: File[]) => {
    if (fileList.length === 0) return;

    setError(null);
    let uploadedCount = 0;
    const createdFiles: CloudFile[] = [];

    for (let i = 0; i < fileList.length; i++) {
      const file = fileList[i];
      setUploadProgress({ current: i + 1, total: fileList.length, fileName: file.name });
      try {
        const created = await uploadFile(file);
        createdFiles.push(created);
        uploadedCount++;
      } catch (err) {
        const message =
          err instanceof ApiError
            ? `${err.message} (HTTP ${err.status})`
            : 'Upload nie powiódł się';
        setError(message);
        pushToast('error', `Błąd przesyłania „${file.name}”: ${message}`);
      }
    }

    setUploadProgress(null);

    if (uploadedCount > 0) {
      if (!hasActiveFilters) {
        setFiles((prev) => [...createdFiles.reverse(), ...prev]);
      } else {
        reloadFiles();
      }
      setAiRefreshSignal((n) => n + 1);
      pushToast(
        'success',
        uploadedCount === 1
          ? `Przesłano plik „${createdFiles[0].name}”.`
          : `Przesłano ${uploadedCount} z ${fileList.length} plików.`,
      );
    }
  };

  const handleUploadClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = '';
    if (selected.length === 0) return;
    await uploadBatch(selected);
  };

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragging(false);
    const dropped = Array.from(e.dataTransfer.files || []);
    if (dropped.length > 0) {
      void uploadBatch(dropped);
    }
  };

  const handleDownload = async (file: CloudFile) => {
    try {
      await downloadFileToDevice(file.id, file.name);
      pushToast('info', `Pobieranie „${file.name}”…`);
    } catch (err) {
      const message =
        err instanceof ApiError ? `${err.message} (HTTP ${err.status})` : 'Pobieranie nie powiodło się';
      pushToast('error', message);
    }
  };

  const handleShare = (file: CloudFile) => {
    setPreviewFile(null);
    navigate(`/sharing?fileId=${encodeURIComponent(file.id)}`);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError(null);
    const target = deleteTarget;
    try {
      await deleteFile(target.id);
      setFiles((prev) => prev.filter((f) => f.id !== target.id));
      setAiRefreshSignal((n) => n + 1);
      if (previewFile?.id === target.id) setPreviewFile(null);
      setDeleteTarget(null);
      pushToast('success', `Usunięto plik „${target.name}”.`);
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `${err.message} (HTTP ${err.status})`
          : 'Usunięcie nie powiodło się';
      setError(message);
      pushToast('error', message);
    } finally {
      setDeleting(false);
    }
  };

  const uploading = uploadProgress !== null;

  const renderRow = (file: CloudFile) => {
    const Icon = iconMap[file.type];
    return (
      <tr key={file.id} className="file-row">
        <td>
          <button
            type="button"
            className="file-name-btn"
            onClick={() => setPreviewFile(file)}
            title={`Podgląd: ${file.name}`}
          >
            <Icon size={18} className={`file-type-icon type-${file.type}`} aria-hidden="true" />
            <span className="file-name-text">{file.name}</span>
          </button>
        </td>
        <td className="mono">{file.size}</td>
        <td className="muted-cell">{file.modified}</td>
        <td>
          <span className={`badge ${file.synced ? 'success' : 'warning'}`}>
            {file.synced ? 'Zsynchronizowany' : 'Oczekuje'}
          </span>
        </td>
        <td>
          <div className="row-actions">
            <button
              type="button"
              className="icon-btn"
              onClick={() => setPreviewFile(file)}
              title="Podgląd"
              aria-label={`Podgląd ${file.name}`}
            >
              <Eye size={16} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => void handleDownload(file)}
              title="Pobierz"
              aria-label={`Pobierz ${file.name}`}
            >
              <Download size={16} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => handleShare(file)}
              title="Udostępnij"
              aria-label={`Udostępnij ${file.name}`}
            >
              <Share2 size={16} />
            </button>
            <button
              type="button"
              className="icon-btn danger"
              onClick={() => setDeleteTarget(file)}
              title="Usuń"
              aria-label={`Usuń ${file.name}`}
            >
              <Trash2 size={16} />
            </button>
          </div>
        </td>
      </tr>
    );
  };

  return (
    <div
      className={`page files-page ${isDragging ? 'is-dragging' : ''}`}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDragging && (
        <div className="drop-overlay" aria-hidden="true">
          <div className="drop-overlay-card">
            <CloudUpload size={44} />
            <strong>Upuść pliki, aby przesłać do chmury</strong>
            <span>Obsługiwany jest upload jednego lub wielu plików naraz</span>
          </div>
        </div>
      )}

      <div className="page-header">
        <div>
          <h2>Zarządzanie plikami</h2>
          <p className="subtitle">Wyszukiwanie, podgląd, przeciąganie plików i szybkie udostępnianie</p>
        </div>
        <button
          type="button"
          className="btn-primary"
          onClick={handleUploadClick}
          disabled={uploading}
        >
          <Upload size={16} />
          {uploading ? 'Wysyłanie…' : 'Prześlij plik'}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(e) => void handleFileSelected(e)}
        />
      </div>

      {uploadProgress && (
        <div className="card upload-banner" role="status" aria-live="polite">
          <div className="upload-banner-header">
            <span className="upload-banner-title">
              <CloudUpload size={16} />
              Przesyłanie {uploadProgress.current} z {uploadProgress.total}:{' '}
              <strong>{uploadProgress.fileName}</strong>
            </span>
            <span className="mono">
              {Math.round((uploadProgress.current / uploadProgress.total) * 100)}%
            </span>
          </div>
          <div className="progress-bar">
            <div
              className="progress-fill"
              style={{ width: `${Math.round((uploadProgress.current / uploadProgress.total) * 100)}%` }}
            />
          </div>
        </div>
      )}

      <FileSearchBar
        query={query}
        onQueryChange={setQuery}
        category={category}
        onCategoryChange={setCategory}
        sort={sort}
        onSortChange={setSort}
        resultCount={files.length}
        loading={fetching && !initialLoading}
        hasActiveFilters={hasActiveFilters}
        onResetFilters={resetFilters}
        inputRef={searchInputRef}
        searchMode={aiOpen ? 'ai' : 'keyword'}
        modeSlot={
          <button
            type="button"
            className={`btn-secondary btn-sm ai-toggle-btn ${aiOpen ? 'active' : ''}`}
            aria-pressed={aiOpen}
            onClick={() => setAiOpen((prev) => !prev)}
          >
            <Sparkles size={15} aria-hidden="true" />
            Asystent AI
          </button>
        }
      />

      {aiOpen && (
        <AiAssistantPanel
          onSelectFile={(file) => setPreviewFile(file)}
          onNotify={pushToast}
          refreshSignal={aiRefreshSignal}
        />
      )}

      {error && (
        <div className="card error-banner" role="alert">
          <p>{error}</p>
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => {
              setError(null);
              reloadFiles();
            }}
          >
            Spróbuj ponownie
          </button>
        </div>
      )}

      <div className="card table-card">
        {initialLoading ? (
          <div className="skeleton-table" aria-label="Ładowanie plików">
            {[0, 1, 2, 3, 4].map((row) => (
              <div key={row} className="skeleton-row">
                <div className="skeleton skeleton-name" />
                <div className="skeleton skeleton-cell" />
                <div className="skeleton skeleton-cell" />
                <div className="skeleton skeleton-pill" />
              </div>
            ))}
          </div>
        ) : files.length === 0 ? (
          hasActiveFilters ? (
            <div className="empty-state">
              <FileSearch size={36} className="empty-state-icon" aria-hidden="true" />
              <h3>Brak pasujących plików</h3>
              <p className="subtitle">
                Nie znaleziono plików dla bieżącego zapytania lub wybranej kategorii.
              </p>
              <button type="button" className="btn-secondary" onClick={resetFilters}>
                Wyczyść wyszukiwanie
              </button>
            </div>
          ) : (
            <div className="empty-state dropzone-empty" onClick={handleUploadClick} role="button" tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') handleUploadClick();
              }}
            >
              <CloudUpload size={38} className="empty-state-icon" aria-hidden="true" />
              <h3>Brak plików w chmurze</h3>
              <p className="subtitle">
                Przeciągnij i upuść pliki tutaj lub użyj przycisku „Prześlij plik”.
              </p>
            </div>
          )
        ) : (
          <div className={fetching ? 'table-updating' : undefined}>
            <table>
              <thead>
                <tr>
                  <th>Nazwa</th>
                  <th>Rozmiar</th>
                  <th>Modyfikacja</th>
                  <th>Sync</th>
                  <th className="actions-col">Akcje</th>
                </tr>
              </thead>
              <tbody>{files.map(renderRow)}</tbody>
            </table>
          </div>
        )}
      </div>

      <FilePreviewModal
        file={previewFile}
        onClose={() => setPreviewFile(null)}
        onDownload={(file) => void handleDownload(file)}
        onShare={handleShare}
      />

      {deleteTarget && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleting) setDeleteTarget(null);
          }}
        >
          <div className="modal-panel confirm-modal">
            <h3 id="delete-modal-title">Usunąć plik?</h3>
            <p className="subtitle">
              Plik <strong>{deleteTarget.name}</strong> ({deleteTarget.size}) zostanie trwale usunięty
              z dysku i przestanie być dostępny pod linkami udostępniania.
            </p>
            <div className="confirm-actions">
              <button
                type="button"
                className="btn-secondary"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
              >
                Anuluj
              </button>
              <button
                type="button"
                className="btn-danger"
                disabled={deleting}
                onClick={() => void confirmDelete()}
              >
                <Trash2 size={15} />
                {deleting ? 'Usuwanie…' : 'Usuń plik'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
