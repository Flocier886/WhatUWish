export type ArtifactContentErrorCode = 'FORBIDDEN' | 'NOT_FOUND' | 'UNAVAILABLE' | 'NETWORK_ERROR';

export class ArtifactContentError extends Error {
  readonly code: ArtifactContentErrorCode;

  constructor(code: ArtifactContentErrorCode) {
    super(code);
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
