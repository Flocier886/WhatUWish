import { Download, Eye, FileKey, Info, LockKeyhole } from 'lucide-react';
import { useMemo } from 'react';
import type { ArtifactReference } from '@/domain/runtime/types';
import { artifactRunSourceLabel, humanArtifactSummary } from './library/artifactDisplay';
import type { ArtifactContentDataSource } from './gateway/ArtifactContentDataSource';
import { useArtifactDownload } from './useArtifactDownload';
import { useArtifactPreview } from './useArtifactPreview';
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

export function ArtifactReferenceItem({ artifact, canPreview, previewUnavailable, runActive = false, dataSource, onPreview, onSelect }: ArtifactReferenceItemProps) {
  const view = useMemo(() => fromReference(artifact, { runId: artifact.runId }), [artifact]);
  const access = accessPresentation(view);
  // 输出图片同样只依据后端预览合同直显，不根据文件名、MIME 或工具名猜测。
  const inlineImage = canPreview && view.preview?.kind === 'image' && view.preview.schemaVersion === 'v1';
  const image = useArtifactPreview({ artifact, open: inlineImage, rendererSupported: inlineImage, dataSource });
  const { state: downloadState, download } = useArtifactDownload(dataSource, artifact);
  const summary = humanArtifactSummary(artifact.summary);
  const runSource = artifactRunSourceLabel(view.provenance);
  const available = view.access.state === 'AVAILABLE';
  // 运行中且尚未就绪：这是“生成中”，不是预览/下载失败。终态后仍不可用才显示不可访问。
  const generating = runActive && !available && view.access.state !== 'FORBIDDEN' && view.access.state !== 'NOT_FOUND';
  const accessLabel = generating ? '生成中' : access.title;
  const sizeLabel = artifact.size === undefined ? undefined : artifact.size < 1024 ? `${artifact.size} B` : artifact.size < 1024 * 1024 ? `${(artifact.size / 1024).toFixed(1)} KB` : `${(artifact.size / 1024 / 1024).toFixed(1)} MB`;
  const isPresentation = artifact.mimeType === 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  const capabilityLabel = generating ? '生成中，完成后可预览/下载。'
    : !available ? '文件当前不可访问。'
      : previewUnavailable ? '当前客户端不支持在线预览。'
        : view.preview?.kind === 'html-slides' ? 'HTML 演示页可在线预览。'
          : isPresentation ? 'PPTX 原件可下载；HTML 演示页需打开对应文件。'
            : canPreview ? '支持在线预览' : '可下载交付';
  return <article className={styles.card}>
    <span className={styles.icon}>{view.visibility === 'RESTRICTED' ? <LockKeyhole size={16} /> : <FileKey size={16} />}</span>
    <div className={styles.content}>
      <div className={styles.identity}><strong title={view.name}>{view.name}</strong>{view.primary && <span className={styles.primary}>主交付</span>}<span className={`${styles.access} ${available ? styles.available : generating ? styles.generating : styles.unavailable}`}>{accessLabel}</span></div>
      {summary && <p>{summary}</p>}
      <p className={styles.provenance} data-artifact-provenance>来源 Run：{runSource}</p>
      {image.status === 'READY' && image.value?.kind === 'binary' && <img className={styles.inlineImage} src={image.value.objectUrl} alt={artifact.name} />}
      <div className={styles.metadata}><span>{artifact.artifactType}</span>{artifact.mimeType && <span>{artifact.mimeType}</span>}{sizeLabel && <span>{sizeLabel}</span>}{artifact.sourceStage && <span>来源：{artifact.sourceStage}</span>}</div>
      <div className={styles.footer}><span className={styles.capability}>{capabilityLabel}</span><div className={styles.actions}>
        {onSelect && <button type="button" className={styles.iconButton} aria-label={`查看文件详情 ${artifact.name}`} title="查看文件详情" onClick={onSelect}><Info size={16} /></button>}
        {available && canPreview && <button type="button" className={styles.iconButton} aria-label={`预览文件 ${artifact.name}`} title="预览文件" onClick={(event) => onPreview(event.currentTarget)}><Eye size={16} /></button>}
        {available && view.capabilities.download && artifact.runId && <button type="button" className={styles.iconButton}
          aria-label={`下载文件 ${artifact.name}`} title={downloadState === 'ERROR' ? '下载失败，点击重试' : '下载文件'}
          disabled={downloadState === 'LOADING'} onClick={() => { void download(); }}><Download size={16} /></button>}
      </div></div>
    </div>
  </article>;
}
