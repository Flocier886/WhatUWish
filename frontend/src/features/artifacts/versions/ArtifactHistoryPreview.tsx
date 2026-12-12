import { ArrowLeft, Download, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Dialog } from '@/components/ui';
import type { ArtifactReference } from '@/domain/runtime/types';
import { ArtifactPreviewContent } from '../ArtifactPreviewContent';
import {
  ArtifactVersionError,
  saveArtifactBlob,
  type ArtifactContentDataSource,
} from '../gateway/ArtifactContentDataSource';
import type { ArtifactVersion, ArtifactView } from '../view/ArtifactView';
import { ArtifactVersionNoticeLine, versionTimeLabel } from './ArtifactVersionHistoryPanel';
import type { ArtifactVersionHistory } from './useArtifactVersionHistory';
import styles from './ArtifactVersionHistory.module.css';

export interface ArtifactHistoryPreviewProps {
  history: ArtifactVersionHistory;
  version: ArtifactVersion;
  artifact: ArtifactReference;
  view: ArtifactView;
  runId: string;
  dataSource: ArtifactContentDataSource;
}

/**
 * 历史版本只读预览：复用统一 renderer 与内容 API，只把内容请求指向版本端点。
 * 不提供编辑/源码改写；恢复入口在这里二次确认。
 */
export function ArtifactHistoryPreview({
  history, version, artifact, view, runId, dataSource,
}: ArtifactHistoryPreviewProps) {
  const [downloadState, setDownloadState] = useState<'IDLE' | 'LOADING' | 'ERROR'>('IDLE');
  const cancelRef = useRef<HTMLButtonElement>(null);
  const versionId = version.versionId;
  const reportContentError = history.reportContentError;

  // 历史内容只读：复用 ArtifactPreviewContent 的 renderer，内容请求路由到版本端点。
  const versionDataSource = useMemo<ArtifactContentDataSource>(() => ({
    loadPreview: (_runId, _artifactId, signal) => {
      if (!dataSource.loadVersionPreview) return Promise.reject(new ArtifactVersionError('NETWORK_ERROR'));
      return dataSource.loadVersionPreview(runId, artifact.artifactId, versionId, signal)
        .catch((error: unknown) => {
          reportContentError(error);
          throw error;
        });
    },
    download: async () => {
      if (!dataSource.downloadVersion) throw new ArtifactVersionError('NETWORK_ERROR');
      try {
        return await dataSource.downloadVersion(runId, artifact.artifactId, versionId);
      } catch (error) {
        reportContentError(error);
        throw error;
      }
    },
  }), [artifact.artifactId, dataSource, reportContentError, runId, versionId]);

  const historyArtifact = useMemo<ArtifactReference>(() => ({
    ...artifact,
    runId,
    name: view.name,
    artifactType: view.artifactType,
    mimeType: view.mimeType,
    size: version.size ?? view.size,
    visibility: view.visibility,
    accessState: 'AVAILABLE',
    previewSupported: view.capabilities.preview,
    downloadSupported: true,
    preview: view.preview,
  }), [artifact, runId, version.size, view]);

  const download = async () => {
    if (!dataSource.downloadVersion || downloadState === 'LOADING') return;
    setDownloadState('LOADING');
    try {
      saveArtifactBlob(await dataSource.downloadVersion(runId, artifact.artifactId, versionId), artifact.name);
      setDownloadState('IDLE');
    } catch (error) {
      history.reportContentError(error);
      setDownloadState('ERROR');
    }
  };

  const restoreTarget = history.restoreTarget;
  const closeRestore = history.closeRestore;
  const restoring = history.restoring;

  // 查看器可能嵌在 Radix 外壳 Dialog 内；Radix 在 document capture 处理 Escape，
  // 会在我们窗口级处理器之前连带关闭整个检查器。确认框打开时先在 window capture
  // 拦截 Escape，只关闭确认框并保留检查器与面板。
  useEffect(() => {
    if (!restoreTarget) return;
    // 窄屏检查器是 z-index 70 的 Radix 模态；确认框是独立 portal，必须在它之上。
    document.body.dataset.artifactRestoreDialog = 'true';
    return () => { delete document.body.dataset.artifactRestoreDialog; };
  }, [restoreTarget]);

  useEffect(() => {
    if (!restoreTarget) return;
    const onEscapeCapture = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (!restoring) closeRestore();
    };
    window.addEventListener('keydown', onEscapeCapture, true);
    return () => window.removeEventListener('keydown', onEscapeCapture, true);
  }, [closeRestore, restoreTarget, restoring]);

  const dialogNotice = history.notice && (history.notice.tone === 'warning' || history.notice.tone === 'error')
    ? history.notice : undefined;

  return <div className={styles.historyPreview} data-testid="artifact-history-preview">
    <div className={styles.historyBanner} role="status" data-testid="artifact-history-banner">
      <div className={styles.historyCopy}>
        <strong>历史版本 · 只读</strong>
        <p>正在查看版本 {version.index}（{versionTimeLabel(version.createdAt)}）。</p>
      </div>
      <div className={styles.historyActions}>
        <button type="button" onClick={() => { void download(); }} disabled={downloadState === 'LOADING'}>
          <Download size={14} aria-hidden="true" />{downloadState === 'LOADING' ? '下载中…' : '下载此版本'}
        </button>
        <button type="button" onClick={() => history.requestRestore(version.versionId)}>
          <RotateCcw size={14} aria-hidden="true" />恢复此版本
        </button>
        <button type="button" onClick={history.showCurrent}>
          <ArrowLeft size={14} aria-hidden="true" />返回当前版本
        </button>
      </div>
    </div>
    {downloadState === 'ERROR' && <p className={styles.historyError} role="alert">版本下载失败，请重试。</p>}
    <div className={styles.historyBody}>
      <ArtifactPreviewContent artifact={historyArtifact} dataSource={versionDataSource} />
    </div>

    <Dialog
      open={Boolean(restoreTarget)}
      onClose={history.closeRestore}
      title="恢复到此版本？"
      description={restoreTarget ? `版本 ${restoreTarget.index} · ${versionTimeLabel(restoreTarget.createdAt)}` : undefined}
      dismissible={!history.restoring}
      initialFocusRef={cancelRef}
      footer={<>
        <Button ref={cancelRef} variant="secondary" onClick={history.closeRestore} disabled={history.restoring}>取消</Button>
        <Button variant="primary" loading={history.restoring} loadingLabel="正在恢复…"
          onClick={() => { void history.confirmRestore(); }}>恢复此版本</Button>
      </>}
    >
      <p className={styles.dialogCopy}>恢复后，当前内容会变为这个历史版本；当前版本会进入历史，不会删除。</p>
      <ArtifactVersionNoticeLine notice={dialogNotice} onDismiss={history.dismissNotice} />
    </Dialog>
  </div>;
}
