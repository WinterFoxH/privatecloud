export type UserRole = 'user' | 'admin';

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

export type FileCategory = 'all' | 'image' | 'video' | 'document' | 'other';

export type FileSort = 'newest' | 'oldest' | 'name_asc' | 'name_desc' | 'size_desc' | 'size_asc';

export interface CloudFile {
  id: string;
  name: string;
  type: 'folder' | 'image' | 'video' | 'document' | 'archive';
  mimeType?: string;
  size: string;
  sizeBytes?: number;
  modified: string;
  synced: boolean;
  inTrash?: boolean;
}

export interface ShareLink {
  id: string;
  fileName: string;
  url: string;
  password?: string;
  expiresAt: string;
  downloads: number;
}

export interface DiskVolume {
  id: string;
  label: string;
  interface: 'USB' | 'SATA';
  capacityGb: number;
  usedGb: number;
  status: 'active' | 'pending' | 'offline';
}

export interface SyncJob {
  id: string;
  device: string;
  status: 'running' | 'idle' | 'paused' | 'error';
  progress: number;
  filesQueued: number;
  lastSync: string;
}

export interface SystemMetrics {
  cpuPercent: number;
  ramUsedGb: number;
  ramTotalGb: number;
  uptime: string;
  activeConnections: number;
}

export interface PoolStatfs {
  path?: string;
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  availableBytes: number;
  totalGb: number;
  usedGb: number;
  freeGb: number;
  availableGb: number;
}

export interface StoragePoolStatus {
  enabled?: boolean;
  mode: 'mergerfs' | 'simulated';
  mounted: boolean;
  mountPoint: string;
  activeStorageRoot?: string;
  branches: string[];
  statfs: PoolStatfs | null;
  lastError?: string | null;
}
