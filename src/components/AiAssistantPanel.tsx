import { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  Cpu,
  Database,
  FileText,
  Folder,
  Image,
  Loader2,
  RefreshCw,
  Send,
  Sparkles,
  Video,
} from 'lucide-react';
import {
  getAiStatus,
  indexAiFiles,
  queryAiAssistant,
  type AiQueryResponse,
  type AiStatus,
} from '../api/aiApi';
import { ApiError } from '../api/client';
import type { CloudFile } from '../types';

const QUICK_PROMPTS = [
  'Ile mam zdjęć?',
  'Największe pliki',
  'Znajdź dokumenty',
];

const iconMap = {
  folder: Folder,
  image: Image,
  video: Video,
  document: FileText,
  archive: Archive,
};

interface AiAssistantPanelProps {
  onSelectFile: (file: CloudFile) => void;
  onNotify?: (tone: 'success' | 'error' | 'info', message: string) => void;
  refreshSignal?: number;
}

export function AiAssistantPanel({
  onSelectFile,
  onNotify,
  refreshSignal = 0,
}: AiAssistantPanelProps) {
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [indexing, setIndexing] = useState(false);
  const [indexNotice, setIndexNotice] = useState<string | null>(null);

  const [prompt, setPrompt] = useState('');
  const [querying, setQuerying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AiQueryResponse | null>(null);

  const refreshStatus = useCallback(async () => {
    try {
      const data = await getAiStatus();
      setStatus(data);
    } catch {
      // Keep panel usable even if status probe temporarily fails
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void getAiStatus()
      .then((data) => {
        if (!cancelled) setStatus(data);
      })
      .catch(() => {
        // Keep panel usable even if status probe temporarily fails
      })
      .finally(() => {
        if (!cancelled) setStatusLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshSignal]);

  const runQuery = useCallback(async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setQuerying(true);
    setError(null);
    try {
      const res = await queryAiAssistant(trimmed);
      setResult(res);
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `${err.message} (HTTP ${err.status})`
          : 'Nie udało się przetworzyć zapytania AI';
      setError(message);
    } finally {
      setQuerying(false);
    }
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runQuery(prompt);
  };

  const handleChipClick = (chip: string) => {
    setPrompt(chip);
    void runQuery(chip);
  };

  const handleIndex = async () => {
    setIndexing(true);
    setError(null);
    setIndexNotice('Indeksowanie plików (kolejka 1×1, bezpieczna dla CPU)…');
    try {
      const res = await indexAiFiles();
      const summary =
        res.indexed > 0
          ? `Zindeksowano ${res.indexed} z ${res.total} plików${res.llmUsed ? ' (z opisem modelu wizyjnego)' : ' (lokalny indeks SQLite)'}.`
          : `Wszystkie pliki (${res.total}) są już aktualne w indeksie SQLite.`;
      setIndexNotice(summary);
      onNotify?.('success', summary);
      await refreshStatus();
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `${err.message} (HTTP ${err.status})`
          : 'Nie udało się zindeksować plików';
      setError(message);
      setIndexNotice(null);
      onNotify?.('error', message);
    } finally {
      setIndexing(false);
    }
  };

  const engineLabel = status
    ? status.llmReachable
      ? `${status.provider === 'openai' ? 'OpenAI-compat' : 'Ollama'}: ${status.visionModel}`
      : 'Lokalny indeks'
    : statusLoading
      ? 'Sprawdzanie…'
      : 'Lokalny indeks';

  return (
    <section
      className="card ai-panel"
      aria-label="Asystent AI — lokalne wyszukiwanie plików"
    >
      <div className="ai-panel-header">
        <div className="ai-panel-title">
          <Sparkles size={18} className="ai-accent-icon" aria-hidden="true" />
          <div>
            <h3>Asystent AI (prywatny, lokalny)</h3>
            <p className="subtitle">
              Wyszukuje w treści dokumentów, nazwach, metadanych i tagach wyłącznie w Twoich plikach
            </p>
          </div>
        </div>

        <div className="ai-panel-controls">
          <span
            className={`badge ${status?.llmReachable ? 'success' : 'info'} ai-engine-badge`}
            title={
              status
                ? `Provider: ${status.provider}, Vision: ${status.visionModel}, Chat: ${status.chatModel}`
                : 'Lokalny indeks SQLite'
            }
          >
            {status?.llmReachable ? (
              <Cpu size={12} aria-hidden="true" />
            ) : (
              <Database size={12} aria-hidden="true" />
            )}
            {engineLabel}
          </span>

          {status && (
            <span className="ai-index-count mono">
              Indeks: {status.indexedCount}/{status.totalFiles}
            </span>
          )}

          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => void handleIndex()}
            disabled={indexing}
          >
            {indexing ? (
              <Loader2 size={14} className="spin" aria-hidden="true" />
            ) : (
              <RefreshCw size={14} aria-hidden="true" />
            )}
            {indexing ? 'Indeksowanie…' : 'Indeksuj pliki'}
          </button>
        </div>
      </div>

      <form className="ai-query-form" onSubmit={handleSubmit}>
        <input
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Zapytaj o swoje pliki, np. Ile mam zdjęć z wakacji?"
          aria-label="Zapytaj Asystenta AI"
          disabled={querying}
        />
        <button
          type="submit"
          className="btn-primary btn-sm"
          disabled={querying || prompt.trim() === ''}
        >
          {querying ? (
            <Loader2 size={15} className="spin" aria-hidden="true" />
          ) : (
            <Send size={15} aria-hidden="true" />
          )}
          {querying ? 'Szukam…' : 'Zapytaj'}
        </button>
      </form>

      <div className="ai-chips" role="group" aria-label="Przykładowe pytania AI">
        {QUICK_PROMPTS.map((chip) => (
          <button
            key={chip}
            type="button"
            className="filter-chip"
            disabled={querying}
            onClick={() => handleChipClick(chip)}
          >
            {chip}
          </button>
        ))}
      </div>

      {indexNotice && (
        <p className="ai-status-note" role="status" aria-live="polite">
          {indexNotice}
        </p>
      )}

      {error && (
        <div className="ai-error" role="alert">
          {error}
        </div>
      )}

      {result && (
        <div className="ai-answer-card" aria-live="polite">
          <div className="ai-answer-header">
            <span className="ai-answer-label">Odpowiedź asystenta</span>
            <div className="ai-answer-meta">
              <span className="badge neutral">
                {result.mode === 'llm' ? result.modelUsed : 'Lokalny indeks'}
              </span>
              <span className="mono ai-match-count">Dopasowań: {result.count}</span>
            </div>
          </div>

          <p className="ai-answer-text">{result.answer}</p>

          {result.files.length > 0 && (
            <ul className="ai-match-list" aria-label="Dopasowane pliki">
              {result.files.map((item) => {
                const Icon = iconMap[item.file.type];
                return (
                  <li key={item.file.id}>
                    <button
                      type="button"
                      className="ai-match-item"
                      onClick={() => onSelectFile(item.file)}
                    >
                      <Icon
                        size={17}
                        className={`file-type-icon type-${item.file.type}`}
                        aria-hidden="true"
                      />
                      <div className="ai-match-main">
                        <div className="ai-match-top">
                          <strong className="ai-match-name">{item.file.name}</strong>
                          <span className="mono ai-match-size">{item.file.size}</span>
                        </div>
                        {(item.caption || item.snippet) && (
                          <p className="ai-match-snippet">
                            {item.caption || item.snippet}
                          </p>
                        )}
                        {item.tags.length > 0 && (
                          <div className="ai-match-tags">
                            {item.tags.slice(0, 6).map((tag) => (
                              <span key={tag} className="tag-pill">
                                #{tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
