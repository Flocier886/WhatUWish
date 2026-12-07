import { Download, FileKey, Info, LockKeyhole } from 'lucide-react';
import { useMemo } from 'react';
import type { ArtifactReference } from '@/domain/runtime/types';
import { humanArtifactSummary } from './library/artifactDisplay';
import type { ArtifactContentDataSource } from './gateway/ArtifactContentDataSource';
import { useArtifactDownload } from './useArtifactDownload';
import { accessPresentation, fromReference } from './view/ArtifactView';
import styles from './ArtifactReference.module.css';

interface ArtifactReferenceItemProps {
  artifact: ArtifactReference;
  canPreview: boolean;
  previewUnavailable: boolean;
  runActive?: boolean;
  dataSource: ArtifactContentDataSource;
  onPreview: (trigger: HTMLButtonElement) => void;
  onSelect?: () => void;
}

/**
 * A 无卡时间线：对话内产物只呈现 44/48px 文件行。
 * provenance、摘要、正文与内部定位不铺在行内；完整信息在检查器/预览中。
 */
export function ArtifactReferenceItem({ artifact, canPreview, previewUnavailable, runActive = false, dataSource, onPreview, onSelect }: ArtifactReferenceItemProps) {
  const view = useMemo(() => fromReference(artifact, { runId: artifact.runId }), [artifact]);
  const access = accessPresentation(view);
  const { state: downloadState, download } = useArtifactDownload(dataSource, artifact);
  const summary = humanArtifactSummary(artifact.summary);
  const available = view.access.state === 'AVAILABLE';
  // 运行中且尚未就绪：这是“生成中”，不是预览/下载失败。终态后仍不可用才显示不可访问。
  const generating = runActive && !available && view.access.state !== 'FORBIDDEN' && view.access.state !== 'NOT_FOUND';
  const accessLabel = generating ? '生成中' : access.title;
  const sizeLabel = artifact.size === undefined ? undefined : artifact.size < 1024 ? `${artifact.size} B` : artifact.size < 1024 * 1024 ? `${(artifact.size / 1024).toFixed(1)} KB` : `${(artifact.size / 1024 / 1024).toFixed(1)} MB`;
  const openPreview = available && canPreview;
  const meta = [artifact.artifactType, artifact.mimeType, sizeLabel].filter(Boolean).join(' · ');
  const capabilityLabel = generating ? '生成中，完成后可预览/下载。'
    : !available ? '文件当前不可访问。'
      : previewUnavailable ? '当前客户端不支持在线预览。'
        : view.preview?.kind === 'html-slides' ? 'HTML 演示页可在线预览。'
          : artifact.mimeType === 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
            ? 'PPTX 原件可下载；HTML 演示页需打开对应文件。'
            : canPreview ? '支持在线预览' : '可下载交付';
  const main = <span className={styles.mainCopy}>
    <span className={styles.icon}>{view.visibility === 'RESTRICTED' ? <LockKeyhole size={16} /> : <FileKey size={16} />}</span>
    <span className={styles.identity}>
      <strong title={view.name}>{view.name}</strong>
      <small>{meta || (summary ?? '产物')}</small>
    </span>
    <span className={`${styles.access} ${available ? styles.available : generating ? styles.generating : styles.unavailable}`}>{accessLabel}</span>
  </span>;

  return <article className={styles.card} data-artifact-row>
    {openPreview
      ? <button type="button" className={styles.main} aria-label={`预览文件 ${artifact.name}`}
        onClick={(event) => onPreview(event.currentTarget)}>{main}</button>
      : onSelect
        ? <button type="button" className={styles.main} aria-label={`查看文件详情 ${artifact.name}`}
          onClick={onSelect}>{main}</button>
        : <div className={styles.main}>{main}</div>}
    <span className={styles.actions}>
      {onSelect && openPreview && <button type="button" className={styles.iconButton} aria-label={`查看文件详情 ${artifact.name}`} title="查看文件详情" onClick={onSelect}><Info size={16} /></button>}
      {available && view.capabilities.download && artifact.runId && <button type="button" className={styles.iconButton}
        aria-label={`下载文件 ${artifact.name}`} title={downloadState === 'ERROR' ? '下载失败，点击重试' : '下载文件'}
        disabled={downloadState === 'LOADING'} onClick={() => { void download(); }}><Download size={16} /></button>}
    </span>
    <span className={styles.visuallyHidden}>{capabilityLabel}</span>
  </article>;
}
