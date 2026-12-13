import { AppError, type AppErrorAction } from '@/gateways/app-error';
import type { ArtifactVersion } from '../view/ArtifactView';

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

/** T-20261212-145：版本列表读模型；不含 storageKey/对象地址。 */
export interface ArtifactVersionList {
  artifactId: string;
  currentVersionId?: string;
  versionCount: number;
  versions: ArtifactVersion[];
}

/** restore 响应只保留版本读模型，避免把完整 ArtifactViewV1 的存储/路径字段带进 UI 状态。 */
export interface ArtifactVersionRestoreResult {
  artifactId?: string;
  versionCount?: number;
  currentVersionId?: string;
  versions?: ArtifactVersion[];
}

/** 版本 API 的具体业务码；基础 code 仍沿用 ArtifactContentError 的四态，便于预览组件消费。 */
export type ArtifactVersionErrorCode =
  | 'VERSION_NOT_FOUND'
  | 'VERSION_STALE'
  | 'VERSION_STORAGE_UNAVAILABLE'
  | 'VERSION_CONFLICT'
  | ArtifactContentErrorCode;

const BASE_CODE_BY_VERSION_ERROR: Record<ArtifactVersionErrorCode, ArtifactContentErrorCode> = {
  VERSION_NOT_FOUND: 'NOT_FOUND',
  VERSION_STALE: 'UNAVAILABLE',
  VERSION_STORAGE_UNAVAILABLE: 'UNAVAILABLE',
  VERSION_CONFLICT: 'UNAVAILABLE',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  UNAVAILABLE: 'UNAVAILABLE',
  NETWORK_ERROR: 'NETWORK_ERROR',
};

const STATUS_BY_VERSION_ERROR: Record<ArtifactVersionErrorCode, number> = {
  VERSION_NOT_FOUND: 404,
  VERSION_STALE: 409,
  VERSION_STORAGE_UNAVAILABLE: 409,
  VERSION_CONFLICT: 409,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  UNAVAILABLE: 409,
  NETWORK_ERROR: 0,
};

/** 保留稳定 versionCode 供版本 UI 分支，同时仍是 ArtifactContentError 以兼容预览组件。 */
export class ArtifactVersionError extends ArtifactContentError {
  readonly versionCode: ArtifactVersionErrorCode;

  constructor(versionCode: ArtifactVersionErrorCode, extra: {
    status?: number;
    retryable?: boolean;
    action?: AppErrorAction;
    traceId?: string;
  } = {}) {
    super(BASE_CODE_BY_VERSION_ERROR[versionCode], {
      status: extra.status ?? STATUS_BY_VERSION_ERROR[versionCode],
      retryable: extra.retryable ?? versionCode === 'NETWORK_ERROR',
      action: extra.action,
      traceId: extra.traceId,
    });
    this.name = 'ArtifactVersionError';
    this.versionCode = versionCode;
  }
}

/** 内容 API 的受控结果：文本不经 URL 转换，图片二进制只在 Reader 生命周期内保留 Blob。 */
export type ArtifactPreviewContent =
  | { kind: 'text'; content: string }
  | { kind: 'binary'; blob: Blob };

/**
 * T-20261213-139c：HEAD 元数据预检结果（可选能力）。
 * ETag 只按响应原样保留供下一跳条件 GET 使用，不进入 URL/DOM/日志。
 */
export interface ArtifactPreviewMetadata {
  /** 强 ETag 原样返回（含引号）；缺失为 undefined。 */
  etag?: string;
  /** HEAD Content-Length；缺失或非法（<0 / NaN）为 undefined。 */
  size?: number;
  /** 去参数、小写的 Content-Type；缺失为 undefined。 */
  contentType?: string;
}

/** 条件 GET 结果：304 与 200 分开表达，避免把“未变化”误判成失败。 */
export type ArtifactPreviewLoadResult =
  | { status: 'ok'; content: ArtifactPreviewContent; etag?: string }
  | { status: 'not-modified' };

/**
 * T-20261213-139d：PDF Range 读取结果。
 * `bytes` 必须恰好是请求区间（服务端返回 200 时由数据源本地切片），
 * `totalSize` 优先取 Content-Range 的 total，缺失时保持 undefined。
 */
export interface ArtifactRangeResult {
  bytes: Uint8Array;
  totalSize?: number;
  etag?: string;
}

/** 版本 API：单独声明为可选能力，旧 mock/测试数据源无需实现。 */
export interface ArtifactVersionDataSource {
  listVersions(runId: string, artifactId: string): Promise<ArtifactVersionList>;
  loadVersionPreview(runId: string, artifactId: string, versionId: string, signal: AbortSignal): Promise<ArtifactPreviewContent>;
  downloadVersion(runId: string, artifactId: string, versionId: string): Promise<Blob>;
  restoreVersion(runId: string, artifactId: string, versionId: string): Promise<ArtifactVersionRestoreResult>;
}

export type ArtifactFullDataSource = ArtifactContentDataSource & ArtifactVersionDataSource;

export interface ArtifactContentDataSource extends Partial<ArtifactVersionDataSource> {
  loadPreview(runId: string, artifactId: string, signal: AbortSignal): Promise<ArtifactPreviewContent>;
  /** 下载同样受认证保护，只能以 Blob 方式读取，不能把令牌放进 URL。 */
  download(runId: string, artifactId: string): Promise<Blob>;
  /**
   * T-20261213-139c 可选能力：HEAD 预检元数据。
   * 数据源未实现时，调用方必须完全回退到现有 loadPreview 行为。
   */
  inspectPreview?(runId: string, artifactId: string, signal: AbortSignal): Promise<ArtifactPreviewMetadata>;
  /**
   * T-20261213-139c 可选能力：带 `If-None-Match` 的条件 GET。
   * 未实现时，调用方必须完全回退到现有 loadPreview 行为。
   */
  loadPreviewConditional?(
    runId: string,
    artifactId: string,
    signal: AbortSignal,
    options?: { ifNoneMatch?: string },
  ): Promise<ArtifactPreviewLoadResult>;
  /**
   * T-20261213-139d 可选能力：按字节区间读取 PDF 预览。
   * `endInclusive` 为闭区间；服务端忽略 Range 返回 200 时必须由实现本地切片。
   * 未实现时，调用方必须回退到整包 loadPreview 行为。
   */
  loadPreviewRange?(
    runId: string,
    artifactId: string,
    signal: AbortSignal,
    range: { start: number; endInclusive: number },
  ): Promise<ArtifactRangeResult>;
}

/** 查看器只在四个版本方法都可用时显示版本入口。 */
export function asArtifactVersionDataSource(source: ArtifactContentDataSource): ArtifactVersionDataSource | undefined {
  return typeof source.listVersions === 'function'
    && typeof source.loadVersionPreview === 'function'
    && typeof source.downloadVersion === 'function'
    && typeof source.restoreVersion === 'function'
    ? source as ArtifactFullDataSource
    : undefined;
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
