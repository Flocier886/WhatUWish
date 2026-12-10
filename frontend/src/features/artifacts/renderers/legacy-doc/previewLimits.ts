/**
 * 旧版 `.doc` 二进制预览的体积上限与错误分类。
 *
 * 任务卡 `T-20261210-93` §5 规定超限阈值为 50MB（master 的 office 预览是 25MB）；
 * 这里按本卡契约取 50MB。前端无法依赖 `stat()`，优先用 `Content-Length`
 * 在下载前拒绝，拿不到响应头时再按真实字节数兜底。
 */
export const MAX_LEGACY_DOC_PREVIEW_BYTES = 50 * 1024 * 1024;

export const MAX_LEGACY_DOC_PREVIEW_MB = Math.round(
  MAX_LEGACY_DOC_PREVIEW_BYTES / 1024 / 1024,
);

/** 文件超过预览上限。 */
export class LegacyDocFileTooLargeError extends Error {
  readonly sizeBytes: number;

  constructor(sizeBytes: number) {
    super(`文件超过 ${MAX_LEGACY_DOC_PREVIEW_MB}MB 预览上限`);
    this.name = 'LegacyDocFileTooLargeError';
    this.sizeBytes = sizeBytes;
  }
}

/** 文件不存在/已被清理（HTTP 404）。 */
export class LegacyDocFileMissingError extends Error {
  constructor() {
    super('文件不存在或已被清理');
    this.name = 'LegacyDocFileMissingError';
  }
}

/** 无权限（HTTP 403）——正常链路由上游 `FORBIDDEN` 拦截，这里只做兜底。 */
export class LegacyDocForbiddenError extends Error {
  constructor() {
    super('你当前没有权限访问这个文件');
    this.name = 'LegacyDocForbiddenError';
  }
}

export function isLegacyDocFileTooLargeError(
  error: unknown,
): error is LegacyDocFileTooLargeError {
  return error instanceof LegacyDocFileTooLargeError;
}

export function isLegacyDocFileMissingError(
  error: unknown,
): error is LegacyDocFileMissingError {
  return error instanceof LegacyDocFileMissingError;
}

export function isLegacyDocForbiddenError(
  error: unknown,
): error is LegacyDocForbiddenError {
  return error instanceof LegacyDocForbiddenError;
}

/** 体积预检：未知（null / NaN / 0）直接放行。 */
export function assertLegacyDocPreviewSize(sizeBytes: number | null | undefined): void {
  if (
    typeof sizeBytes === 'number'
    && Number.isFinite(sizeBytes)
    && sizeBytes > MAX_LEGACY_DOC_PREVIEW_BYTES
  ) {
    throw new LegacyDocFileTooLargeError(sizeBytes);
  }
}
