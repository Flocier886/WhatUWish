import { describe, expect, it } from 'vitest';
import { artifactRendererRegistry } from './artifactRenderers';
import { DocxArtifactRenderer } from './DocxArtifactRenderer';
import { LegacyDocArtifactRenderer } from './legacy-doc/LegacyDocArtifactRenderer';

describe('artifactRendererRegistry (artifact kinds)', () => {
  it('注册 legacy-doc v1 且与 docx 渲染器互不复用', () => {
    expect(artifactRendererRegistry.resolve({ kind: 'legacy-doc', schemaVersion: 'v1' }))
      .toBe(LegacyDocArtifactRenderer);
    expect(artifactRendererRegistry.resolve({ kind: 'docx', schemaVersion: 'v1' }))
      .toBe(DocxArtifactRenderer);
    expect(artifactRendererRegistry.resolve({ kind: 'legacy-doc', schemaVersion: 'v1' }))
      .not.toBe(artifactRendererRegistry.resolve({ kind: 'docx', schemaVersion: 'v1' }));
  });

  it('legacy-doc 只精确匹配 v1', () => {
    expect(artifactRendererRegistry.resolve({ kind: 'legacy-doc', schemaVersion: 'v2' })).toBeUndefined();
    expect(artifactRendererRegistry.resolve({ kind: 'legacy-doc', schemaVersion: '' })).toBeUndefined();
  });

  it('未知 kind 仍降级为 undefined', () => {
    expect(artifactRendererRegistry.resolve({ kind: 'legacy-docx', schemaVersion: 'v1' })).toBeUndefined();
    expect(artifactRendererRegistry.resolve()).toBeUndefined();
  });
});
