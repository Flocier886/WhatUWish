import type { ComponentType } from 'react';
import { ArtifactRendererRegistry } from './ArtifactRendererRegistry';
import { MarkdownArtifactRenderer, type ArtifactRendererProps } from './MarkdownArtifactRenderer';
import { SandboxedHtmlArtifactRenderer } from './SandboxedHtmlArtifactRenderer';
import { ImageArtifactRenderer } from './ImageArtifactRenderer';
import { TextArtifactRenderer } from './TextArtifactRenderer';

export type ArtifactRendererComponent = ComponentType<ArtifactRendererProps>;

export const artifactRendererRegistry = new ArtifactRendererRegistry<ArtifactRendererComponent>()
  .register({ kind: 'markdown', schemaVersion: 'v1' }, MarkdownArtifactRenderer)
  .register({ kind: 'html', schemaVersion: 'v1' }, SandboxedHtmlArtifactRenderer)
  .register({ kind: 'html-slides', schemaVersion: 'v1' }, SandboxedHtmlArtifactRenderer)
  .register({ kind: 'image', schemaVersion: 'v1' }, ImageArtifactRenderer)
  .register({ kind: 'text', schemaVersion: 'v1' }, TextArtifactRenderer);
