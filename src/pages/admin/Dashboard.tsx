import { useCallback, useEffect, useState } from 'react';
import { Activity, Cpu, MemoryStick, Users } from 'lucide-react';
import { fetchAdminMetrics } from '../../api/adminMetricsApi';
import { ApiError } from '../../api/client';
import type { DiskVolume, StoragePoolStatus, SystemMetrics } from '../../types';

export function Dashboard() {
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null);
  const [disks, setDisks] = useState<DiskVolume[]>([]);
  const [pool, setPool] = useState<StoragePoolStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const data = await fetchAdminMetrics();
    setMetrics(data.metrics);
    setDisks(data.disks);
    setPool(data.pool);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      try {
        await reload();
        if (!cancelled) setError(null);
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof ApiError ? e.message : 'Nie udało się pobrać metryk');
        }
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 3000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [reload]);

  const totalCapacity = disks.reduce((s, d) => s + d.capacityGb, 0) || 1;
  const totalUsed = disks.reduce((s, d) => s + d.usedGb, 0);
  const usagePercent = Math.round((totalUsed / totalCapacity) * 100);

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h2>Dashboard stanu systemu</h2>
          <p className="subtitle">Monitorowanie zasobów serwera i wykorzystania puli dyskowej</p>
        </div>
      </div>

      {error && <p className="form-error">{error}</p>}

      {!metrics ? (
        <div className="stats-grid" aria-label="Ładowanie metryk">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="stat-card">
              <div className="skeleton skeleton-cell" />
              <div className="skeleton skeleton-name" />
            </div>
          ))}
        </div>
      ) : (
        <div className="stats-grid">
          <div className="stat-card">
            <Cpu size={24} />
            <div>
              <span>CPU</span>
              <strong>{metrics.cpuPercent}%</strong>
            </div>
            <div className="mini-bar">
              <div style={{ width: `${metrics.cpuPercent}%` }} />
            </div>
          </div>

          <div className="stat-card">
            <MemoryStick size={24} />
            <div>
              <span>RAM</span>
              <strong>
                {metrics.ramUsedGb} / {metrics.ramTotalGb} GB
              </strong>
            </div>
            <div className="mini-bar">
              <div
                style={{
                  width: `${(metrics.ramUsedGb / Math.max(metrics.ramTotalGb, 0.1)) * 100}%`,
                }}
              />
            </div>
          </div>

          <div className="stat-card">
            <Users size={24} />
            <div>
              <span>Aktywne połączenia</span>
              <strong>{metrics.activeConnections}</strong>
            </div>
          </div>

          <div className="stat-card">
            <Activity size={24} />
            <div>
              <span>Uptime</span>
              <strong>{metrics.uptime}</strong>
            </div>
          </div>
        </div>
      )}

      <div className="card">
        <div className="pool-status-header">
          <h3>Pula logiczna — wykorzystanie</h3>
          {pool && (
            <span className={`badge ${pool.mounted ? 'success' : 'info'}`}>
              {pool.mounted ? 'Pula MergerFS aktywna' : 'Magazyn lokalny'}
            </span>
          )}
        </div>
        <div className="pool-summary">
          <div className="progress-bar large">
            <div className="progress-fill" style={{ width: `${usagePercent}%` }} />
          </div>
          <p>
            {totalUsed} GB / {totalCapacity} GB ({usagePercent}%)
          </p>
        </div>

        {pool && (
          <div className="pool-meta-grid" style={{ marginBottom: '1.25rem' }}>
            <div>
              <span className="subtitle">Punkt montowania</span>
              <p className="mono">{pool.mountPoint || '—'}</p>
            </div>
            <div>
              <span className="subtitle">Aktywne gałęzie ({pool.branches.length})</span>
              <p className="mono">
                {pool.branches.length > 0 ? pool.branches.join(', ') : 'Brak'}
              </p>
            </div>
            {pool.statfs && (
              <div>
                <span className="subtitle">System plików (statfs)</span>
                <p className="mono">
                  {pool.statfs.usedGb} / {pool.statfs.totalGb} GB · wolne {pool.statfs.freeGb} GB
                </p>
              </div>
            )}
          </div>
        )}

        <div className="disk-bars">
          {disks.length === 0 && <p className="subtitle">Brak aktywnych dysków w puli</p>}
          {disks.map((disk) => {
            const pct =
              disk.capacityGb > 0
                ? Math.min(100, Math.round((disk.usedGb / disk.capacityGb) * 100))
                : 0;
            return (
              <div key={disk.id} className="disk-bar-row">
                <span>{disk.label}</span>
                <div className="progress-bar">
                  <div className="progress-fill" style={{ width: `${pct}%` }} />
                </div>
                <span className="mono">
                  {disk.usedGb}/{disk.capacityGb} GB
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
