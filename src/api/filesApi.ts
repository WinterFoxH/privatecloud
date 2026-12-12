import { API_BASE, ApiError, apiFetch } from './client';
import { getAccessToken } from './tokenStorage';
import type { CloudFile, FileCategory, FileSort } from '../types';
import { formatFileSize, formatModifiedDate } from '../utils/format';

/** Kształt pojedynczego pliku z backendu (rowToJson). */
export interface ApiFile {
  id: string;
  name: string;
  type: 'folder' | 'image' | 'video' | 'document' | 'archive';
  mimeType?: string;
  sizeBytes: number;
  modifiedAt: string;
  synced: boolean;
  inTrash: boolean;
  path: string;
}

export interface FileListQuery {
  q?: string;
  category?: FileCategory;
  sort?: FileSort;
}

interface ListFilesResponse {
  files: ApiFile[];
  total: number;
}

interface UploadFileResponse {
  file: ApiFile;
}

interface DeleteFileResponse {
  message: string;
  id: string;
}

/** Mapuje JSON API → CloudFile używany w komponentach React. */
export function mapApiFileToCloudFile(row: ApiFile): CloudFile {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    mimeType: row.mimeType,
    size: formatFileSize(row.sizeBytes),
    sizeBytes: row.sizeBytes,
    modified: formatModifiedDate(row.modifiedAt),
    synced: row.synced,
    inTrash: row.inTrash,
  };
}

export async function listFiles(query?: FileListQuery): Promise<CloudFile[]> {
  const params = new URLSearchParams();
  const trimmedQ = query?.q?.trim() ?? '';
  if (trimmedQ) params.set('q', trimmedQ);
  if (query?.category && query.category !== 'all') params.set('category', query.category);
  if (query?.sort && query.sort !== 'newest') params.set('sort', query.sort);

  const qs = params.toString();
  const path = qs ? `/api/files?${qs}` : '/api/files';
  const data = await apiFetch<ListFilesResponse>(path);
  return data.files.map(mapApiFileToCloudFile);
}

export async function uploadFile(file: File): Promise<CloudFile> {
  const formData = new FormData();
  // WAŻNE: nazwa pola musi być "file" — multer upload.single('file')
  formData.append('file', file);

  const data = await apiFetch<UploadFileResponse>('/api/files/upload', {
    method: 'POST',
    body: formData,
  });

  return mapApiFileToCloudFile(data.file);
}

export async function deleteFile(id: string): Promise<void> {
  await apiFetch<DeleteFileResponse>(`/api/files/${id}`, {
    method: 'DELETE',
  });
}

export async function fetchFileBlob(id: string): Promise<{ blob: Blob; contentType: string }> {
  const headers: Record<string, string> = {};
  const token = getAccessToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetch(`${API_BASE}/api/files/${id}/download`, { headers });
  if (!response.ok) {
    let message = response.statusText || 'Nie udało się pobrać pliku';
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      const body = await response.json().catch(() => undefined);
      if (body && typeof body === 'object' && 'error' in body) {
        message = String((body as { error: unknown }).error);
      }
    }
    throw new ApiError(message, response.status);
  }

  const blob = await response.blob();
  const contentType = response.headers.get('content-type') ?? blob.type ?? 'application/octet-stream';
  return { blob, contentType };
}

export async function downloadFileToDevice(id: string, filename: string): Promise<void> {
  const { blob } = await fetchFileBlob(id);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
