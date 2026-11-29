import { useCallback, useState } from 'react';
import type { ArtifactReference } from '@/domain/runtime/types';
import { saveArtifactBlob, type ArtifactContentDataSource } from './gateway/ArtifactContentDataSource';

export type ArtifactDownloadState = 'IDLE' | 'LOADING' | 'ERROR';

/**
 * 产物下载必须走带令牌的请求并获得受控 Blob；loading/error 只用于按钮反馈，
 * 不回显底层响应内容。
 */
export function useArtifactDownload(dataSource: ArtifactContentDataSource, artifact?: ArtifactReference) {
  const [state, setState] = useState<ArtifactDownloadState>('IDLE');
  const download = useCallback(async (): Promise<boolean> => {
    if (!artifact?.runId) return false;
    setState('LOADING');
    try {
      saveArtifactBlob(await dataSource.download(artifact.runId, artifact.artifactId), artifact.name);
      setState('IDLE');
      return true;
    } catch {
      setState('ERROR');
      return false;
    }
  }, [artifact, dataSource]);
  return { state, download };
}
