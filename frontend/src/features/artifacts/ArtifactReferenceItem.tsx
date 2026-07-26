import { FileKey, LockKeyhole } from 'lucide-react';
import type { ArtifactReference } from '@/domain/runtime/types';

export function ArtifactReferenceItem({ artifact }: { artifact: ArtifactReference }) {
  return <article className="artifact-reference"><span className="artifact-icon">{artifact.visibility === 'RESTRICTED' ? <LockKeyhole size={16} /> : <FileKey size={16} />}</span><div><strong>{artifact.name}</strong><p>{artifact.summary ?? '未提供摘要。'}</p><small>{artifact.artifactType}{artifact.mimeType ? ` · ${artifact.mimeType}` : ''}{artifact.size ? ` · ${artifact.size.toLocaleString()} B` : ''}</small><code>{artifact.reference}</code></div></article>;
}
