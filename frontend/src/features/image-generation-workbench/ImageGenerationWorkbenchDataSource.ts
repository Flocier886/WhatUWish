import { apiFetch } from '@/gateways/apiFetch';

export type WorkbenchImageArtifact = {
  artifactId: string;
  name?: string;
  mimeType?: string;
  size?: number;
  accessState?: string;
  preview?: { kind?: string; schemaVersion?: string };
  previewSupported?: boolean;
  downloadSupported?: boolean;
};

export type WorkbenchGenerationResult = {
  executionId: string;
  status: 'completed' | 'failed' | string;
  summary?: string;
  mode?: string;
  size?: string;
  requestedCount?: number;
  generatedCount?: number;
  referenceCount?: number;
  maskCount?: number;
  usedFallback?: boolean;
  errorCode?: string;
  errorMessage?: string;
  artifacts: WorkbenchImageArtifact[];
};

export type WorkbenchHistoryItem = WorkbenchGenerationResult & {
  startedAt?: string;
  finishedAt?: string;
};

export type WorkbenchHistoryPage = {
  sessionId: string;
  pageNo: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
  items: WorkbenchHistoryItem[];
};

export type WorkbenchCancelResult = {
  executionId: string;
  status: string;
  accepted: boolean;
  retryable: boolean;
};

export type WorkbenchGenerationCommand = {
  executionId?: string;
  sessionId: string;
  prompt: string;
  mode: 'images' | 'edits';
  size: string;
  count: number;
  outputFileName?: string;
  references: File[];
  masks: File[];
};

export class WorkbenchApiError extends Error {
  readonly code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = 'WorkbenchApiError';
    this.code = code;
  }
}

export interface ImageGenerationWorkbenchDataSource {
  generate(command: WorkbenchGenerationCommand): Promise<WorkbenchGenerationResult>;
  cancel(executionId: string): Promise<WorkbenchCancelResult>;
  history(sessionId: string, pageNo: number, pageSize: number): Promise<WorkbenchHistoryPage>;
  loadPreview(executionId: string, artifactId: string, signal: AbortSignal): Promise<Blob>;
  download(executionId: string, artifactId: string): Promise<Blob>;
}

type ApiResponse<T> = { code?: string | number; info?: string; data?: T };
const forbiddenKeys = new Set(['storagekey', 'storageref', 'objectkey', 'previewurl', 'downloadurl', 'ossurl', 'base64', 'rawresponse', 'endpoint', 'apikey', 'api_key']);

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function assertSafePayload(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach(assertSafePayload);
    return;
  }
  Object.entries(value as Record<string, unknown>).forEach(([key, child]) => {
    if (forbiddenKeys.has(key.toLowerCase())) throw new WorkbenchApiError('工作台接口返回了不允许的内部字段。');
    assertSafePayload(child);
  });
}

/** 服务端 info 里的裸状态码不直接进用户界面；映射为可读结果与下一步。 */
function userFacingApiInfo(info: string, status: number): string {
  const trimmed = info.trim();
  if (trimmed && !/status\s*=\s*\d{3}|\bHTTP\s+\d{3}\b/i.test(trimmed)) return trimmed;
  if (status === 404) return '图片生成服务暂时不可用，请稍后重试；若持续失败请检查图片模型配置。';
  if (status === 413) return '图片请求内容超过大小限制，请调整后重试。';
  if (status === 429) return '请求过于频繁，请稍后重试。';
  if (status >= 500) return '图片生成服务暂时不可用，请稍后重试。';
  return '图片工作台请求失败，请稍后重试。';
}

async function readApi<T>(response: Response): Promise<T> {
  let body: ApiResponse<T> | undefined;
  try {
    body = await response.json() as ApiResponse<T>;
  } catch {
    throw new WorkbenchApiError(response.ok ? '工作台响应格式无效。' : '图片工作台请求失败。');
  }
  if (!response.ok || String(body?.code ?? '') !== '0000' || body?.data === undefined) {
    throw new WorkbenchApiError(userFacingApiInfo(text(body?.info), response.status), String(body?.code ?? ''));
  }
  assertSafePayload(body.data);
  return body.data;
}

function artifactPath(executionId: string, artifactId: string): string {
  return `/api/v1/image-generation-workbench/executions/${encodeURIComponent(executionId)}/artifacts/${encodeURIComponent(artifactId)}`;
}

/** 图片工作台的独立 HTTP 数据源，不使用 Runtime Run/SSE/Replay。 */
export class HttpImageGenerationWorkbenchDataSource implements ImageGenerationWorkbenchDataSource {
  async generate(command: WorkbenchGenerationCommand): Promise<WorkbenchGenerationResult> {
    const form = new FormData();
    if (command.executionId) form.append('executionId', command.executionId);
    form.append('sessionId', command.sessionId);
    form.append('prompt', command.prompt);
    form.append('mode', command.mode);
    form.append('size', command.size);
    form.append('n', String(command.count));
    if (command.outputFileName) form.append('outputFileName', command.outputFileName);
    command.references.forEach((file) => form.append('references', file));
    command.masks.forEach((file) => form.append('masks', file));
    let response: Response;
    try {
      response = await apiFetch('/api/v1/image-generation-workbench/generations', {
        method: 'POST', body: form, headers: { Accept: 'application/json' },
      });
    } catch {
      throw new WorkbenchApiError('无法连接图片工作台服务。');
    }
    return readApi<WorkbenchGenerationResult>(response);
  }

  async cancel(executionId: string): Promise<WorkbenchCancelResult> {
    let response: Response;
    try {
      response = await apiFetch(`/api/v1/image-generation-workbench/executions/${encodeURIComponent(executionId)}/cancel`, {
        method: 'POST', headers: { Accept: 'application/json' },
      });
    } catch {
      throw new WorkbenchApiError('无法连接图片工作台服务，停止失败。');
    }
    return readApi<WorkbenchCancelResult>(response);
  }

  async history(sessionId: string, pageNo: number, pageSize: number): Promise<WorkbenchHistoryPage> {
    let response: Response;
    try {
      const query = new URLSearchParams({ sessionId, pageNo: String(pageNo), pageSize: String(pageSize) });
      response = await apiFetch(`/api/v1/image-generation-workbench/history?${query.toString()}`, {
        headers: { Accept: 'application/json' },
      });
    } catch {
      throw new WorkbenchApiError('无法加载图片工作台历史。');
    }
    return readApi<WorkbenchHistoryPage>(response);
  }

  async loadPreview(executionId: string, artifactId: string, signal: AbortSignal): Promise<Blob> {
    let response: Response;
    try {
      response = await apiFetch(`${artifactPath(executionId, artifactId)}/preview`, { signal });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new WorkbenchApiError('图片预览当前不可用。');
    }
    if (!response.ok) throw new WorkbenchApiError('图片预览当前不可用。');
    return response.blob();
  }

  async download(executionId: string, artifactId: string): Promise<Blob> {
    let response: Response;
    try {
      response = await apiFetch(`${artifactPath(executionId, artifactId)}/download`, { cache: 'no-store' });
    } catch {
      throw new WorkbenchApiError('图片下载当前不可用。');
    }
    if (!response.ok) throw new WorkbenchApiError('图片下载当前不可用。');
    return response.blob();
  }
}
