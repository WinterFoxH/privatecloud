import { apiFetch } from './client';
import type { DiskVolume, PoolStatfs, StoragePoolStatus, SystemMetrics } from '../types';

export interface MetricsResponse {
  metrics: SystemMetrics;
  pool: {
    totalCapacityGb: number;
    totalUsedGb: number;
    mode?: 'mergerfs' | 'simulated';
    mounted?: boolean;
    mountPoint?: string;
    activeStorageRoot?: string;
    branches?: string[];
    statfs?: PoolStatfs | null;
    lastError?: string | null;
    disks: Array<{
      id: string;
      label: string;
      capacityGb: number;
      usedGb: number;
      status: string;
    }>;
  };
}

export async function fetchAdminMetrics(): Promise<{
  metrics: SystemMetrics;
  disks: DiskVolume[];
  pool: StoragePoolStatus;
}> {
  const data = await apiFetch<MetricsResponse>('/api/admin/metrics');
  return {
    metrics: data.metrics,
    disks: data.pool.disks.map((d) => ({
      id: d.id,
      label: d.label,
      interface: 'SATA' as const,
      capacityGb: d.capacityGb,
      usedGb: d.usedGb,
      status: (d.status as DiskVolume['status']) || 'active',
    })),
    pool: {
      mode: data.pool.mode === 'mergerfs' ? 'mergerfs' : 'simulated',
      mounted: Boolean(data.pool.mounted),
      mountPoint: data.pool.mountPoint || data.pool.activeStorageRoot || '',
      activeStorageRoot: data.pool.activeStorageRoot,
      branches: Array.isArray(data.pool.branches) ? data.pool.branches : [],
      statfs: data.pool.statfs ?? null,
      lastError: data.pool.lastError ?? null,
    },
  };
}
