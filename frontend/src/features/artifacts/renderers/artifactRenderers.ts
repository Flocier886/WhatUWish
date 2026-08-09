import type { ComponentType } from 'react';
import { ArtifactRendererRegistry } from './ArtifactRendererRegistry';
import { MarkdownArtifactRenderer, type ArtifactRendererProps } from './MarkdownArtifactRenderer';

export type ArtifactRendererComponent = ComponentType<ArtifactRendererProps>;

export const artifactRendererRegistry = new ArtifactRendererRegistry<ArtifactRendererComponent>()
  .register({ kind: 'markdown', schemaVersion: 'v1' }, MarkdownArtifactRenderer);
