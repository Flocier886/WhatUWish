import { describe, expect, it } from 'vitest';
import { ArtifactRendererRegistry } from './ArtifactRendererRegistry';

describe('ArtifactRendererRegistry', () => {
  it('只精确匹配 kind 与 schemaVersion', () => {
    const registry = new ArtifactRendererRegistry<string>()
      .register({ kind: 'markdown', schemaVersion: 'v1' }, 'markdown-renderer');

    expect(registry.resolve({ kind: 'markdown', schemaVersion: 'v1' })).toBe('markdown-renderer');
    expect(registry.resolve({ kind: 'markdown', schemaVersion: 'v2' })).toBeUndefined();
    expect(registry.resolve({ kind: 'json', schemaVersion: 'v1' })).toBeUndefined();
    expect(registry.resolve()).toBeUndefined();
    expect(registry.supports({ kind: 'json', schemaVersion: 'v1' })).toBe(false);
  });

  it('允许未来合同显式注册且不影响既有映射', () => {
    const registry = new ArtifactRendererRegistry<string>()
      .register({ kind: 'markdown', schemaVersion: 'v1' }, 'markdown-renderer')
      .register({ kind: 'future-json', schemaVersion: 'v7' }, 'future-renderer');

    expect(registry.resolve({ kind: 'future-json', schemaVersion: 'v7' })).toBe('future-renderer');
    expect(registry.resolve({ kind: 'markdown', schemaVersion: 'v1' })).toBe('markdown-renderer');
  });

  it('默认 chrome 为 document，既有注册行为不变', () => {
    const registry = new ArtifactRendererRegistry<string>()
      .register({ kind: 'markdown', schemaVersion: 'v1' }, 'markdown-renderer');

    expect(registry.resolveEntry({ kind: 'markdown', schemaVersion: 'v1' })).toEqual({
      component: 'markdown-renderer',
      chrome: 'document',
    });
    expect(registry.resolve({ kind: 'markdown', schemaVersion: 'v1' })).toBe('markdown-renderer');
  });

  it('可为单个 renderer 指定 viewport chrome，不影响其他条目', () => {
    const registry = new ArtifactRendererRegistry<string>()
      .register({ kind: 'pptx', schemaVersion: 'v1' }, 'pptx-renderer', { chrome: 'viewport' })
      .register({ kind: 'pdf', schemaVersion: 'v1' }, 'pdf-renderer');

    expect(registry.resolveEntry({ kind: 'pptx', schemaVersion: 'v1' })?.chrome).toBe('viewport');
    expect(registry.resolveEntry({ kind: 'pdf', schemaVersion: 'v1' })?.chrome).toBe('document');
    expect(registry.resolve({ kind: 'pptx', schemaVersion: 'v1' })).toBe('pptx-renderer');
  });

  it('未知 kind 的 resolveEntry 返回 undefined，供查看器降级', () => {
    const registry = new ArtifactRendererRegistry<string>();
    expect(registry.resolveEntry({ kind: 'pptx', schemaVersion: 'v1' })).toBeUndefined();
    expect(registry.resolveEntry()).toBeUndefined();
  });
});
