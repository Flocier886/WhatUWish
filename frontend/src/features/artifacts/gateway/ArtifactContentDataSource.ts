import { AppError, type AppErrorAction } from '@/gateways/app-error';

export type ArtifactContentErrorCode = 'FORBIDDEN' | 'NOT_FOUND' | 'UNAVAILABLE' | 'NETWORK_ERROR';

const STATUS_BY_CODE: Record<ArtifactContentErrorCode, number> = {
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  UNAVAILABLE: 409,
  NETWORK_ERROR: 0,
};

const ACTION_BY_CODE: Record<ArtifactContentErrorCode, AppErrorAction> = {
  FORBIDDEN: 'BACK',
  NOT_FOUND: 'BACK',
  UNAVAILABLE: 'REFRESH',
  NETWORK_ERROR: 'RETRY',
};

/** 保留 Renderer 依赖的 code/statusMessage 语义，同时作为 AppError 携带 traceId/retryable。 */
export class ArtifactContentError extends AppError {
  readonly code: ArtifactContentErrorCode;

  constructor(code: ArtifactContentErrorCode, extra: {
    status?: number;
    retryable?: boolean;
    action?: AppErrorAction;
    traceId?: string;
  } = {}) {
    super({
      status: extra.status ?? STATUS_BY_CODE[code],
      code,
      message: code,
      retryable: extra.retryable ?? code === 'NETWORK_ERROR',
      action: extra.action ?? ACTION_BY_CODE[code],
      traceId: extra.traceId,
    });
    this.name = 'ArtifactContentError';
    this.code = code;
  }
}

/** 内容 API 的受控结果：文本不经 URL 转换，图片二进制只在 Reader 生命周期内保留 Blob。 */
export type ArtifactPreviewContent =
  | { kind: 'text'; content: string }
  | { kind: 'binary'; blob: Blob };

export interface ArtifactContentDataSource {
  loadPreview(runId: string, artifactId: string, signal: AbortSignal): Promise<ArtifactPreviewContent>;
  /** 下载同样受认证保护，只能以 Blob 方式读取，不能把令牌放进 URL。 */
  download(runId: string, artifactId: string): Promise<Blob>;
}

/** 把受控 Blob 交给浏览器保存；对象 URL 只在这一刻存在。 */
export function saveArtifactBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
