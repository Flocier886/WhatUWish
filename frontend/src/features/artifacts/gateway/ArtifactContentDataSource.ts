export type ArtifactContentErrorCode = 'FORBIDDEN' | 'NOT_FOUND' | 'UNAVAILABLE' | 'NETWORK_ERROR';

export class ArtifactContentError extends Error {
  readonly code: ArtifactContentErrorCode;

  constructor(code: ArtifactContentErrorCode) {
    super(code);
    this.name = 'ArtifactContentError';
    this.code = code;
  }
}

export interface ArtifactContentDataSource {
  loadPreview(runId: string, artifactId: string, signal: AbortSignal): Promise<string>;
  buildDownloadHref(runId: string, artifactId: string): string;
}
