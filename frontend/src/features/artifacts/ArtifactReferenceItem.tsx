import { Download, Eye, FileKey, LockKeyhole } from 'lucide-react';
import type { ArtifactReference } from '@/domain/runtime/types';
import styles from './ArtifactReference.module.css';

interface ArtifactReferenceItemProps {
  artifact: ArtifactReference;
  canPreview: boolean;
  previewUnavailable: boolean;
  downloadHref?: string;
  onPreview: (trigger: HTMLButtonElement) => void;
}

export function ArtifactReferenceItem({ artifact, canPreview, previewUnavailable, downloadHref, onPreview }: ArtifactReferenceItemProps) {
  const available = artifact.accessState !== 'UNAVAILABLE' && artifact.accessState !== 'FORBIDDEN' && artifact.accessState !== 'NOT_FOUND';
  return <article className={styles.card}>
    <span className={styles.icon}>{artifact.visibility === 'RESTRICTED' ? <LockKeyhole size={16} /> : <FileKey size={16} />}</span>
    <div className={styles.content}>
      <strong>{artifact.name}</strong>
      <p>{artifact.summary ?? '未提供摘要。'}</p>
      <small>{artifact.artifactType}{artifact.mimeType ? ` · ${artifact.mimeType}` : ''}{artifact.size ? ` · ${artifact.size.toLocaleString()} B` : ''}{artifact.sourceStage ? ` · ${artifact.sourceStage}` : ''}</small>
      {!available && <small>文件当前不可访问。</small>}
      {available && previewUnavailable && <small>当前客户端不支持在线预览。</small>}
      <div className={styles.actions}>
        {available && canPreview && <button type="button" className={styles.iconButton} aria-label={`预览文件 ${artifact.name}`} title="预览文件" onClick={(event) => onPreview(event.currentTarget)}><Eye size={16} /></button>}
        {available && artifact.downloadSupported !== false && downloadHref && <a className={styles.iconButton} aria-label={`下载文件 ${artifact.name}`} title="下载文件" href={downloadHref}><Download size={16} /></a>}
      </div>
    </div>
  </article>;
}
