import { useCallback, useEffect, useState } from 'react';
import { Pause, Play, RefreshCw, Smartphone, Trash2 } from 'lucide-react';
import { deleteSyncJob, listSyncJobs, updateSyncJobStatus } from '../api/syncApi';
import { ApiError } from '../api/client';
import type { SyncJob } from '../types';

const statusLabel: Record<SyncJob['status'], string> = {
  running: 'Synchronizacja',
  idle: 'Zsynchronizowano',
  paused: 'Wstrzymany',
  error: 'Błąd',
};

const statusBadgeClass: Record<SyncJob['status'], string> = {
  running: 'info',
  idle: 'success',
  paused: 'warning',
  error: 'danger',
};

export function Sync() {
  const [jobs, setJobs] = useState<SyncJob[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const list = await listSyncJobs();
    setJobs(list);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      try {
        await reload();
        if (!cancelled) setError(null);
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof ApiError ? e.message : 'Błąd pobierania zadań synchronizacji');
        }
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 2000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [reload]);

  const handleRefresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      await reload();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Błąd pobierania zadań synchronizacji');
    } finally {
      setRefreshing(false);
    }
  };

  const handleTogglePause = async (job: SyncJob) => {
    setBusyId(job.id);
    setError(null);
    try {
      const nextStatus = job.status === 'running' ? 'paused' : 'running';
      await updateSyncJobStatus(job.id, nextStatus);
      await reload();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Błąd zmiany statusu zadania');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (job: SyncJob) => {
    setBusyId(job.id);
    setError(null);
    try {
      await deleteSyncJob(job.id);
      await reload();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Nie udało się usunąć wpisu synchronizacji');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h2>Synchronizacja urządzeń</h2>
          <p className="subtitle">
            Rzeczywisty status i postęp zadań synchronizacji zgłaszanych przez podłączone urządzenia
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => void handleRefresh()}
          disabled={refreshing}
        >
          <RefreshCw size={16} />
          {refreshing ? 'Odświeżanie…' : 'Odśwież'}
        </button>
      </div>

      {error && <p className="form-error">{error}</p>}

      {jobs.length === 0 ? (
        <div className="card empty-state" style={{ marginBottom: '1rem' }}>
          <h3>Brak zadań synchronizacji</h3>
          <p className="subtitle">
            Połącz aplikację mobilną PrivateCloud Android i wybierz folder do synchronizacji —
            rzeczywiste zadania z postępem wysyłania plików pojawią się tutaj automatycznie.
          </p>
        </div>
      ) : (
        <div className="sync-grid">
          {jobs.map((job) => {
            const isBusy = busyId === job.id;
            return (
              <div key={job.id} className="card sync-card">
                <div className="sync-card-header">
                  <Smartphone size={22} />
                  <div>
                    <strong>{job.device}</strong>
                    <span className={`badge ${statusBadgeClass[job.status]}`}>
                      {statusLabel[job.status]}
                    </span>
                  </div>
                </div>

                <div className="progress-bar large">
                  <div className="progress-fill" style={{ width: `${job.progress}%` }} />
                </div>
                <div className="sync-meta">
                  <span>{job.progress}%</span>
                  <span>Pozostało plików: {job.filesQueued}</span>
                  <span>Ostatnia aktualizacja: {job.lastSync}</span>
                </div>

                <div className="sync-actions">
                  {job.status === 'running' && (
                    <button
                      type="button"
                      className="btn-ghost"
                      disabled={isBusy}
                      onClick={() => void handleTogglePause(job)}
                    >
                      <Pause size={14} /> Wstrzymaj
                    </button>
                  )}
                  {job.status === 'paused' && (
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={isBusy}
                      onClick={() => void handleTogglePause(job)}
                    >
                      <Play size={14} /> Wznów
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-ghost"
                    disabled={isBusy}
                    onClick={() => void handleDelete(job)}
                  >
                    <Trash2 size={14} /> Usuń
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="card info-card">
        <h3>Jak działa synchronizacja</h3>
        <ul>
          <li>
            Zadania synchronizacji są tworzone i aktualizowane w czasie rzeczywistym przez podłączone
            urządzenia klienckie (np. aplikację PrivateCloud Android)
          </li>
          <li>
            Po wysłaniu każdego pliku klient raportuje bieżący postęp procentowy oraz liczbę pozostałych
            plików w kolejce
          </li>
          <li>
            Widok odświeża się automatycznie co 2 sekundy; stare lub zakończone wpisy można usunąć z listy
          </li>
        </ul>
      </div>
    </div>
  );
}
