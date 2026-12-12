import { apiFetch } from './client';
import { mapApiFileToCloudFile, type ApiFile } from './filesApi';
import type { CloudFile } from '../types';

export interface AiStatus {
  provider: 'ollama' | 'openai' | 'local';
  baseUrl: string;
  visionModel: string;
  chatModel: string;
  llmReachable: boolean;
  availableModels: string[];
  indexedCount: number;
  totalFiles: number;
  tips: string[];
}

export interface AiIndexResult {
  indexed: number;
  skipped: number;
  total: number;
  llmUsed: boolean;
}

export interface ApiAiMatchedFile extends ApiFile {
  caption: string;
  tags: string[];
  matchedIn: string[];
  snippet: string;
  modelUsed: string;
}

export interface AiMatchedFile {
  file: CloudFile;
  caption: string;
  tags: string[];
  matchedIn: string[];
  snippet: string;
  modelUsed: string;
}

interface ApiAiQueryResponse {
  answer: string;
  intent: 'count' | 'largest' | 'recent' | 'search';
  count: number;
  files: ApiAiMatchedFile[];
  mode: 'llm' | 'local-index';
  modelUsed: string;
}

export interface AiQueryResponse {
  answer: string;
  intent: 'count' | 'largest' | 'recent' | 'search';
  count: number;
  files: AiMatchedFile[];
  mode: 'llm' | 'local-index';
  modelUsed: string;
}

export interface AiFileMeta {
  fileId: string;
  indexed: boolean;
  caption: string;
  tags: string[];
  exif: Record<string, unknown>;
  modelUsed: string;
  indexedAt: string | null;
}

export async function getAiStatus(): Promise<AiStatus> {
  return apiFetch<AiStatus>('/api/ai/status');
}

export async function indexAiFiles(options?: {
  force?: boolean;
  fileId?: string;
}): Promise<AiIndexResult> {
  return apiFetch<AiIndexResult>('/api/ai/index', {
    method: 'POST',
    body: JSON.stringify(options ?? {}),
  });
}

export async function queryAiAssistant(query: string): Promise<AiQueryResponse> {
  const data = await apiFetch<ApiAiQueryResponse>('/api/ai/query', {
    method: 'POST',
    body: JSON.stringify({ query }),
  });

  return {
    ...data,
    files: data.files.map((row) => ({
      file: mapApiFileToCloudFile(row),
      caption: row.caption || '',
      tags: Array.isArray(row.tags) ? row.tags : [],
      matchedIn: Array.isArray(row.matchedIn) ? row.matchedIn : [],
      snippet: row.snippet || '',
      modelUsed: row.modelUsed || 'local-index',
    })),
  };
}

export async function getAiFileMeta(fileId: string): Promise<AiFileMeta> {
  return apiFetch<AiFileMeta>(`/api/ai/files/${encodeURIComponent(fileId)}`);
}

export async function updateAiFileTags(
  fileId: string,
  tags: string[],
): Promise<AiFileMeta> {
  return apiFetch<AiFileMeta>(`/api/ai/files/${encodeURIComponent(fileId)}/tags`, {
    method: 'PATCH',
    body: JSON.stringify({ tags }),
  });
}
