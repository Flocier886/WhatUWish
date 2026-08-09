import { Download, Eye, FileKey, LockKeyhole, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ArtifactReference } from '@/domain/runtime/types';
import { SafeMarkdown } from '@/components/shared/SafeMarkdown';

export function ArtifactReferenceItem({ artifact }: { artifact: ArtifactReference }) {
  const [preview, setPreview] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const previewAnchorRef = useRef<HTMLDivElement>(null);
  const available = artifact.accessState !== 'UNAVAILABLE' && artifact.accessState !== 'FORBIDDEN' && artifact.accessState !== 'NOT_FOUND';
  const path = artifact.runId ? `/api/v1/artifacts/runs/${encodeURIComponent(artifact.runId)}/${encodeURIComponent(artifact.artifactId)}` : undefined;
  const base = (import.meta.env.VITE_AGENT_API_BASE_URL ?? (import.meta.env.DEV ? 'http://127.0.0.1:8091' : '')).replace(/\/$/, '');
  const loadPreview = async () => {
    if (!path) return;
    setLoading(true); setFailed(false);
    try { const response = await fetch(`${base}${path}/preview`); if (!response.ok) throw new Error(); setPreview(await response.text()); }
    catch { setFailed(true); } finally { setLoading(false); }
  };
  const previewable = available && Boolean(artifact.previewSupported && path);
  const openPreview = () => { if (previewable) void loadPreview(); };
  useEffect(() => {
    if (preview !== undefined) {
      previewAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start', inline: 'nearest' });
    }
  }, [preview]);
  return <article className={`artifact-reference ${previewable ? 'artifact-reference-previewable' : ''}`} role={previewable ? 'button' : undefined} tabIndex={previewable ? 0 : undefined} aria-label={previewable ? `预览文件 ${artifact.name}` : undefined} onClick={openPreview} onKeyDown={(event) => { if (previewable && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); openPreview(); } }}>
    <span className="artifact-icon">{artifact.visibility === 'RESTRICTED' ? <LockKeyhole size={16} /> : <FileKey size={16} />}</span>
    <div className="artifact-reference-content">
      <strong>{artifact.name}</strong>
      <p>{artifact.summary ?? '未提供摘要。'}</p>
      <small>{artifact.artifactType}{artifact.mimeType ? ` · ${artifact.mimeType}` : ''}{artifact.size ? ` · ${artifact.size.toLocaleString()} B` : ''}{artifact.sourceStage ? ` · ${artifact.sourceStage}` : ''}</small>
      {!available && <small>文件当前不可访问。</small>}
      <div ref={previewAnchorRef} className="artifact-actions">
        {previewable && <button type="button" className="icon-button" aria-label="预览文件" title="预览文件" onClick={(event) => { event.stopPropagation(); void loadPreview(); }}><Eye size={16} /></button>}
        {available && artifact.downloadSupported !== false && path && <a className="icon-button" aria-label="下载文件" title="下载文件" href={`${base}${path}/download`} onClick={(event) => event.stopPropagation()}><Download size={16} /></a>}
      </div>
      {loading && <small>正在加载预览</small>}
      {failed && <small>预览暂不可用。</small>}
      {preview !== undefined && <section className="artifact-preview" onClick={(event) => event.stopPropagation()}><button type="button" className="icon-button" aria-label="关闭预览" title="关闭预览" onClick={() => setPreview(undefined)}><X size={16} /></button><SafeMarkdown content={preview} /></section>}
    </div>
  </article>;
}
