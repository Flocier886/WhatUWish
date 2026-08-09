import { useCallback, useEffect, useRef, useState } from 'react';
import type { ArtifactReference } from '@/domain/runtime/types';
import { ArtifactContentError, type ArtifactContentDataSource, type ArtifactContentErrorCode } from './gateway/ArtifactContentDataSource';

export type ArtifactPreviewStatus = 'IDLE' | 'LOADING' | 'READY' | ArtifactContentErrorCode;

export interface ArtifactPreviewState {
  status: ArtifactPreviewStatus;
  content?: string;
  retry: () => void;
}

interface UseArtifactPreviewOptions {
  artifact?: ArtifactReference;
  open: boolean;
  rendererSupported: boolean;
  dataSource: ArtifactContentDataSource;
}

export function useArtifactPreview({ artifact, open, rendererSupported, dataSource }: UseArtifactPreviewOptions): ArtifactPreviewState {
  const [state, setState] = useState<Omit<ArtifactPreviewState, 'retry'>>({ status: 'IDLE' });
  const [attempt, setAttempt] = useState(0);
  const requestIdentity = useRef(0);

  useEffect(() => {
    const currentRequest = ++requestIdentity.current;
    if (!open) {
      setState({ status: 'IDLE' });
      return;
    }
    if (!artifact?.runId || !rendererSupported) {
      setState({ status: 'UNAVAILABLE' });
      return;
    }

    const controller = new AbortController();
    setState({ status: 'LOADING' });
    void dataSource.loadPreview(artifact.runId, artifact.artifactId, controller.signal).then((content) => {
      if (!controller.signal.aborted && requestIdentity.current === currentRequest) setState({ status: 'READY', content });
    }).catch((error: unknown) => {
      if (controller.signal.aborted || requestIdentity.current !== currentRequest) return;
      const status = error instanceof ArtifactContentError ? error.code : 'NETWORK_ERROR';
      setState({ status });
    });

    return () => {
      controller.abort();
      requestIdentity.current += 1;
    };
  }, [artifact?.artifactId, artifact?.runId, attempt, dataSource, open, rendererSupported]);

  const retry = useCallback(() => setAttempt((current) => current + 1), []);
  return { ...state, retry };
}
