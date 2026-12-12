import { describe, expect, it } from 'vitest';
import {
  artifactFacet, formatByteSize, previewCodeLanguage, previewKindMeta, previewKindSupportsSource,
  previewOversize, previewUsesDiffRenderer,
} from './previewKindCatalog';

describe('previewKindCatalog', () => {
  it('新 kind 的上限与源码能力按 T-135 口径', () => {
    expect(previewKindMeta('svg')).toMatchObject({ maxBytes: 5 * 1024 * 1024, sourceCapable: true, zoomable: true });
    expect(previewKindMeta('video')).toMatchObject({ maxBytes: 64 * 1024 * 1024, sourceCapable: false });
    expect(previewKindMeta('audio')).toMatchObject({ maxBytes: 32 * 1024 * 1024, sourceCapable: false });
    expect(previewKindMeta('json')).toMatchObject({ maxBytes: 2 * 1024 * 1024, sourceCapable: true });
    expect(previewKindMeta('code')).toMatchObject({ maxBytes: 512 * 1024, sourceCapable: true });
    expect(previewKindMeta('model3d')).toMatchObject({ maxBytes: 32 * 1024 * 1024, sourceCapable: false });
  });

  it('未知 kind 降级但不崩溃', () => {
    expect(previewKindMeta('mystery')).toMatchObject({ family: 'unknown', sourceCapable: false });
    expect(previewKindSupportsSource('mystery')).toBe(false);
  });

  it('超限只在有大小且超过上限时成立', () => {
    expect(previewOversize('video', 65 * 1024 * 1024)).toEqual({ oversize: true, limit: 64 * 1024 * 1024 });
    expect(previewOversize('video', 64 * 1024 * 1024).oversize).toBe(false);
    expect(previewOversize('video', undefined).oversize).toBe(false);
    expect(previewOversize('markdown', 10 * 1024 * 1024).oversize).toBe(false);
  });

  it('facet 只看受控 kind', () => {
    expect(artifactFacet('svg')).toBe('image');
    expect(artifactFacet('video')).toBe('media');
    expect(artifactFacet('pptx')).toBe('document');
    expect(artifactFacet('code')).toBe('code');
    expect(artifactFacet(undefined)).toBe('other');
  });

  it('code 语言只接受受控 params.language', () => {
    expect(previewCodeLanguage({ kind: 'code', schemaVersion: 'v1', params: { language: ' TS ' } })).toBe('ts');
    expect(previewCodeLanguage({ kind: 'code', schemaVersion: 'v1', params: { language: 3 } })).toBe('');
    expect(previewCodeLanguage(undefined)).toBe('');
  });

  it('diff kind 与扩展名/language 分派', () => {
    expect(previewKindMeta('diff')).toMatchObject({ label: 'Diff', sourceCapable: true });
    expect(artifactFacet('diff')).toBe('code');
    expect(previewUsesDiffRenderer({ kind: 'code', schemaVersion: 'v1' }, 'changes.diff')).toBe(true);
    expect(previewUsesDiffRenderer({ kind: 'text', schemaVersion: 'v1', params: { language: 'patch' } }, 'a.txt')).toBe(true);
    expect(previewUsesDiffRenderer({ kind: 'code', schemaVersion: 'v1', params: { language: 'ts' } }, 'main.ts')).toBe(false);
  });

  it('字节格式化', () => {
    expect(formatByteSize(512)).toBe('512 B');
    expect(formatByteSize(2048)).toBe('2.0 KB');
    expect(formatByteSize(2 * 1024 * 1024)).toBe('2.0 MB');
    expect(formatByteSize(undefined)).toBeUndefined();
  });
});
