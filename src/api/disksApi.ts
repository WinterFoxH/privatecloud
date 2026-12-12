import { apiFetch } from './client';
import type { DiskVolume, StoragePoolStatus } from '../types';

export interface ApiDisk {
  id: string;
  label: string;
  interface: 'USB' | 'SATA';
  capacityGb: number;
  usedGb: number;
  status: 'active' | 'pending' | 'offline';
  mountPath?: string;
  addedAt?: string;
}

interface ListDisksResponse {
  disks: ApiDisk[];
  total: number;
  pool?: StoragePoolStatus;
}

interface DiskResponse {
  disk: ApiDisk;
  pool?: StoragePoolStatus;
}

export function mapApiDisk(d: ApiDisk): DiskVolume {
  return {
    id: d.id,
    label: d.label,
    interface: d.interface,
    capacityGb: d.capacityGb,
    usedGb: d.usedGb,
    status: d.status,
  };
}

export async function listDisksWithPool(): Promise<{
  disks: DiskVolume[];
  pool: StoragePoolStatus | null;
}> {
  const data = await apiFetch<ListDisksResponse>('/api/admin/disks');
  return {
    disks: data.disks.map(mapApiDisk),
    pool: data.pool ?? null,
  };
}

export async function listDisks(): Promise<DiskVolume[]> {
  const { disks } = await listDisksWithPool();
  return disks;
}

export async function createDisk(input: {
  label: string;
  interface: 'USB' | 'SATA';
  capacityGb: number;
}): Promise<DiskVolume> {
  const data = await apiFetch<DiskResponse>('/api/admin/disks', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return mapApiDisk(data.disk);
}

export async function updateDiskStatus(
  id: string,
  status: DiskVolume['status'],
): Promise<{ disk: DiskVolume; pool: StoragePoolStatus | null }> {
  const data = await apiFetch<DiskResponse>(`/api/admin/disks/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
  return {
    disk: mapApiDisk(data.disk),
    pool: data.pool ?? null,
  };
}

export async function detachDisk(id: string): Promise<void> {
  await apiFetch(`/api/admin/disks/${id}`, { method: 'DELETE' });
}
