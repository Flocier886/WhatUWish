import type { ArtifactRendererProps } from './MarkdownArtifactRenderer';

export function TextArtifactRenderer({ preview }: ArtifactRendererProps) {
  return <pre style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
    fontFamily: 'var(--font-mono)', fontSize: 13,
    lineHeight: 1.65, color: 'var(--ink-soft)' }}>{preview.kind === 'text' ? preview.content : ''}</pre>;
}
