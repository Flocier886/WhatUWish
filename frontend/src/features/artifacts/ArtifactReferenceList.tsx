import type { ArtifactReference } from '@/domain/runtime/types';
import { ArtifactReferenceItem } from './ArtifactReferenceItem';

export function ArtifactReferenceList({ artifacts, compact = false }: { artifacts: ArtifactReference[]; compact?: boolean }) {
  if (artifacts.length === 0) return null;
  return <section className={`artifact-list ${compact ? 'artifact-list-compact' : ''}`} aria-label="关联产物"><h3>关联 artifact</h3>{artifacts.map((artifact) => <ArtifactReferenceItem key={artifact.artifactId} artifact={artifact} />)}</section>;
}
