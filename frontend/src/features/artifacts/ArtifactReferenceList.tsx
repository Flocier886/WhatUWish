import { useRef, useState } from 'react';
import type { ArtifactReference } from '@/domain/runtime/types';
import type { ArtifactContentDataSource } from './gateway/ArtifactContentDataSource';
import { HttpArtifactContentDataSource } from './gateway/HttpArtifactContentDataSource';
import { artifactRendererRegistry } from './renderers/artifactRenderers';
import { ArtifactPreviewDialog } from './ArtifactPreviewDialog';
import { ArtifactReferenceItem } from './ArtifactReferenceItem';
import { fromReference } from './view/ArtifactView';
import styles from './ArtifactReference.module.css';

const defaultDataSource = new HttpArtifactContentDataSource();

interface ArtifactReferenceListProps {
  artifacts: ArtifactReference[];
  compact?: boolean;
  heading?: string;
  dataSource?: ArtifactContentDataSource;
  /** 当前 Run 仍在执行：尚未就绪的产物显示“生成中”，不显示预览/下载失败。 */
  runActive?: boolean;
  onSelectArtifact?: (artifact: ArtifactReference) => void;
}

export function ArtifactReferenceList({ artifacts, compact = false, heading = '关联文件', dataSource = defaultDataSource, runActive = false, onSelectArtifact }: ArtifactReferenceListProps) {
  const [selectedArtifact, setSelectedArtifact] = useState<ArtifactReference>();
  const triggerRef = useRef<HTMLButtonElement | undefined>(undefined);
  if (artifacts.length === 0) return null;

  const selectArtifact = (artifact: ArtifactReference, trigger: HTMLButtonElement) => {
    triggerRef.current = trigger;
    setSelectedArtifact(artifact);
  };

  return <section className={`${styles.list} ${compact ? styles.compact : ''}`} aria-label="关联产物">
    <h3>{heading}</h3>
    {artifacts.map((artifact) => {
      const view = fromReference(artifact, { runId: artifact.runId });
      const available = view.access.state === 'AVAILABLE';
      const canPreview = available && view.capabilities.preview && artifactRendererRegistry.supports(view.preview) && Boolean(artifact.runId);
      return <ArtifactReferenceItem
        key={artifact.artifactId}
        artifact={artifact}
        canPreview={canPreview}
        previewUnavailable={available && view.capabilities.preview && !canPreview}
        runActive={runActive}
        dataSource={dataSource}
        onPreview={(trigger) => selectArtifact(artifact, trigger)}
        onSelect={onSelectArtifact ? () => onSelectArtifact(artifact) : undefined}
      />;
    })}
    <ArtifactPreviewDialog
      artifact={selectedArtifact}
      dataSource={dataSource}
      open={Boolean(selectedArtifact)}
      returnFocusRef={triggerRef}
      onOpenChange={(open) => { if (!open) setSelectedArtifact(undefined); }}
    />
  </section>;
}
