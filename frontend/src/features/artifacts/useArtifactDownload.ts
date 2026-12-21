import { useCallback, useEffect, useRef, useState } from 'react';
import type { ArtifactReference } from '@/domain/runtime/types';
import { saveArtifactBlob, type ArtifactContentDataSource } from './gateway/ArtifactContentDataSource';

export type ArtifactDownloadState = 'IDLE' | 'LOADING' | 'ERROR';

/**
 * 产物下载必须走带令牌的请求并获得受控 Blob；loading/error 只用于按钮反馈，
 * 不回显底层响应内容。切换产物时重置状态，进行中不重复触发。
 */
export function useArtifactDownload(dataSource: ArtifactContentDataSource, artifact?: ArtifactReference) {
  const [state, setState] = useState<ArtifactDownloadState>('IDLE');
  const inFlightRef = useRef(false);
  const artifactKey = `${artifact?.runId ?? ''}:${artifact?.artifactId ?? ''}`;
  const keyRef = useRef(artifactKey);
  keyRef.current = artifactKey;

  useEffect(() => {
    inFlightRef.current = false;
    setState('IDLE');
  }, [artifactKey]);

  const download = useCallback(async (): Promise<boolean> => {
    if (!artifact?.runId || inFlightRef.current) return false;
    const requestKey = artifactKey;
    inFlightRef.current = true;
    setState('LOADING');
    try {
      saveArtifactBlob(await dataSource.download(artifact.runId, artifact.artifactId), artifact.name);
      if (keyRef.current === requestKey) setState('IDLE');
      return true;
    } catch {
      if (keyRef.current === requestKey) setState('ERROR');
      return false;
    } finally {
      if (keyRef.current === requestKey) inFlightRef.current = false;
    }
  }, [artifact, artifactKey, dataSource]);
  return { state, download };
}
