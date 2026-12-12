import { useCallback, useEffect, useState } from 'react';
import { HardDrive, Layers, Plus, Usb } from 'lucide-react';
import { createDisk, listDisksWithPool, updateDiskStatus } from '../../api/disksApi';
import { ApiError } from '../../api/client';
import type { DiskVolume, StoragePoolStatus } from '../../types';

export function DiskPool() {
  const [disks, setDisks] = useState<DiskVolume[]>([]);
  const [pool, setPool] = useState<StoragePoolStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const data = await listDisksWithPool();
    setDisks(data.disks);
    setPool(data.pool);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setError(null);
      try {
        await reload();
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof ApiError ? e.message : 'Nie udało się pobrać dysków');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reload]);

  const addDisk = async () => {
    setBusy(true);
    setError(null);
    try {
      const created = await createDisk({
        label: `USB Dysk ${disks.length + 1}`,
        interface: 'USB',
        capacityGb: 500,
      });
      setDisks((prev) => [...prev, created]);

      await new Promise((r) => setTimeout(r, 1500));
      const { disk: activated, pool: updatedPool } = await updateDiskStatus(created.id, 'active');
      setDisks((prev) => prev.map((d) => (d.id === activated.id ? activated : d)));
      if (updatedPool) setPool(updatedPool);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Błąd dodawania dysku');
    } finally {
      setBusy(false);
    }
  };

  const statusLabel = {
    active: 'Aktywny',
    pending: 'Wykrywanie…',
    offline: 'Offline',
  };

  const statfs = pool?.statfs ?? null;
  const statfsPercent =
    statfs && statfs.totalBytes > 0
      ? Math.min(100, Math.round((statfs.usedBytes / statfs.totalBytes) * 100))
      : 0;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h2>Rozszerzenie puli dyskowej</h2>
          <p className="subtitle">
            Wykrywanie nośników USB/SATA i zarządzanie logiczną pulą dyskową (MergerFS)
          </p>
        </div>
        <button
          type="button"
          className="btn-primary"
          onClick={() => void addDisk()}
          disabled={busy || loading}
        >
          <Plus size={16} />
          {busy ? 'Dodawanie…' : 'Dodaj dysk do puli'}
        </button>
      </div>

      {error && <p className="form-error">{error}</p>}

      {!loading && pool && (
        <div className="card pool-status-card" style={{ marginBottom: '1rem' }}>
          <div className="pool-status-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Layers size={18} />
              <h3>Status puli dyskowej</h3>
            </div>
            <span className={`badge ${pool.mounted ? 'success' : 'info'}`}>
              {pool.mounted ? 'Pula MergerFS aktywna' : 'Magazyn lokalny'}
            </span>
          </div>

          <div className="pool-meta-grid">
            <div>
              <span className="subtitle">Punkt montowania</span>
              <p className="mono">{pool.mountPoint || '—'}</p>
            </div>
            <div>
              <span className="subtitle">Aktywne gałęzie ({pool.branches.length})</span>
              {pool.branches.length === 0 ? (
                <p className="mono">Brak aktywnych gałęzi</p>
              ) : (
                <div className="branch-list">
                  {pool.branches.map((branch) => (
                    <span key={branch} className="badge neutral mono">
                      {branch}
                    </span>
                  ))}
                </div>
              )}
            </div>
            {statfs && (
              <div>
                <span className="subtitle">Pojemność rzeczywista (statfs)</span>
                <p className="mono">
                  {statfs.usedGb} / {statfs.totalGb} GB ({statfsPercent}% · wolne {statfs.freeGb} GB)
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {loading && (
        <div className="disk-grid" aria-label="Ładowanie dysków">
          {[0, 1, 2].map((i) => (
            <div key={i} className="card disk-card">
              <div className="skeleton skeleton-circle" />
              <div className="skeleton skeleton-name" style={{ margin: '0.75rem auto 0.5rem' }} />
              <div className="skeleton skeleton-pill" style={{ margin: '0 auto' }} />
            </div>
          ))}
        </div>
      )}

      {!loading && (
        <div className="disk-grid">
          {disks.map((disk) => (
            <div key={disk.id} className={`card disk-card status-${disk.status}`}>
              <div className="disk-icon">
                {disk.interface === 'USB' ? <Usb size={28} /> : <HardDrive size={28} />}
              </div>
              <h3>{disk.label}</h3>
              <p className="mono">
                {disk.interface} · {disk.capacityGb} GB
              </p>
              <span
                className={`badge ${
                  disk.status === 'active'
                    ? 'success'
                    : disk.status === 'pending'
                      ? 'warning'
                      : 'danger'
                }`}
              >
                {statusLabel[disk.status]}
              </span>
              {disk.status === 'active' && disk.capacityGb > 0 && (
                <div className="progress-bar">
                  <div
                    className="progress-fill"
                    style={{
                      width: `${Math.min(100, Math.round((disk.usedGb / disk.capacityGb) * 100))}%`,
                    }}
                  />
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="card info-card">
        <h3>Przepływ dołączania nośników (udev + MergerFS)</h3>
        <ol>
          <li>System Linux wykrywa nowy nośnik (udev / wolumen LVM)</li>
          <li>Administrator potwierdza dołączenie do puli</li>
          <li>MergerFS scala aktywne gałęzie w jeden punkt montowania ({pool?.mountPoint || '/data/pool'})</li>
          <li>Istniejące dane pozostają nienaruszone</li>
        </ol>
        <p className="subtitle" style={{ marginTop: '0.75rem' }}>
          {pool?.mounted
            ? 'Pula MergerFS aktywna: pliki użytkowników trafiają bezpośrednio przez FUSE MergerFS do gałęzi dyskowych.'
            : 'Magazyn lokalny: pliki użytkowników są przechowywane w lokalnym katalogu serwera.'}
        </p>
      </div>
    </div>
  );
}
