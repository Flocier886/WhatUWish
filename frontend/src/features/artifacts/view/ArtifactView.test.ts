import { describe, expect, it } from 'vitest';
import type { ArtifactReference, ArtifactPreviewDescriptor } from '@/domain/runtime/types';
import { accessPresentation, fromReference, safeRelativePath, type ArtifactViewV1 } from './ArtifactView';

const base: ArtifactReference = {
  artifactId: 'art-1',
  runId: 'run-1',
  reference: 'call-1::art-1',
  name: 'report.md',
  artifactType: 'report',
  mimeType: 'text/markdown',
  size: 1024,
  summary: 'summary',
  visibility: 'VISIBLE',
  sourceToolInvocationId: 'tool-1',
  sourceStage: 'report',
  accessState: 'AVAILABLE',
  previewSupported: true,
  downloadSupported: true,
  preview: { kind: 'markdown', schemaVersion: 'v1' } as ArtifactPreviewDescriptor,
};

function view(overrides: Partial<ArtifactViewV1> = {}): ArtifactViewV1 {
  return {
    schemaVersion: 'v1', artifactId: 'art-1', reference: 'call-1::art-1', name: 'report.md',
    artifactType: 'report', mimeType: 'text/markdown', size: 1024, summary: 'summary', visibility: 'VISIBLE',
    primary: null, relativePath: 'outputs/report.md',
    access: { state: 'AVAILABLE', missingReason: null, missingMessage: null },
    preview: { kind: 'markdown', schemaVersion: 'v1', params: { truncated: false } },
    capabilities: { preview: true, download: true },
    provenance: { sourceType: 'report', sourceName: 'report', toolInvocationId: 'tool-1', toolCallId: 'call-1', stepNo: 2, stage: 'report' },
    ...overrides,
  };
}

function withView(value: ArtifactViewV1): ArtifactReference {
  return { ...base, view: value } as ArtifactReference;
}

describe('ArtifactView', () => {
  it('旧事件用扁平字段归一化，不因缺 view 崩溃', () => {
    const normalized = fromReference(base);
    expect(normalized.hasContractView).toBe(false);
    expect(normalized.name).toBe('report.md');
    expect(normalized.access.state).toBe('AVAILABLE');
    expect(normalized.preview?.kind).toBe('markdown');
    expect(normalized.capabilities).toEqual({ preview: true, download: true });
    expect(normalized.provenance.toolInvocationId).toBe('tool-1');
    expect(normalized.provenance.stage).toBe('report');
  });

  it('view 字段优先，runId 参数优先于 provenance', () => {
    const normalized = fromReference(withView(view({ name: 'view-name.md', size: 2048 })), { runId: 'run-param' });
    expect(normalized.name).toBe('view-name.md');
    expect(normalized.size).toBe(2048);
    expect(normalized.runId).toBe('run-param');
    expect(normalized.hasContractView).toBe(true);
    expect(normalized.preview?.params).toEqual({ truncated: false });
  });

  it('主产物来自 view.primary 或 Run 的 primaryArtifactId', () => {
    expect(fromReference(withView(view({ primary: true }))).primary).toBe(true);
    expect(fromReference(base, { primaryArtifactId: 'art-1' }).primary).toBe(true);
    expect(fromReference(base, { primaryArtifactId: 'other' }).primary).toBe(false);
  });

  it('五种访问态给出固定文案与动作', () => {
    expect(accessPresentation(fromReference(base))).toMatchObject({ title: '可访问', canRetry: false, canDownload: true });
    expect(accessPresentation(fromReference(withView(view({
      access: { state: 'UNAVAILABLE', missingReason: 'STORAGE_UNAVAILABLE', missingMessage: null },
      capabilities: { preview: true, download: true },
    }))))).toMatchObject({ message: '产物暂时无法读取，请稍后重试', canRetry: true, canDownload: true });
    expect(accessPresentation(fromReference(withView(view({
      access: { state: 'FORBIDDEN', missingReason: 'ACCESS_DENIED', missingMessage: null },
    }))))).toMatchObject({ message: '当前账号无权查看这个文件。下载也受权限限制。可以切换到有权限的账号，或联系文件所有者。', canRetry: false, canDownload: false });
    expect(accessPresentation(fromReference(withView(view({
      access: { state: 'NOT_FOUND', missingReason: 'DELETED', missingMessage: null },
    }))))).toMatchObject({ message: '产物已被删除', canDownload: false });
    expect(accessPresentation(fromReference(withView(view({
      access: { state: 'NOT_FOUND', missingReason: null, missingMessage: '自定义原因' },
    }))))).toMatchObject({ message: '自定义原因' });
  });

  it('只接受受控相对路径', () => {
    expect(safeRelativePath('outputs/report.md')).toBe('outputs/report.md');
    ['../etc/passwd', 'outputs/../../secret', 'C:\\temp\\a.md', 'outputs\\a.md', 'https://x/y',
      '/tmp/a', ' outputs/a', 'a/./b', 'a/../b', 'x'.repeat(256), ''].forEach((value) => {
      expect(safeRelativePath(value)).toBeUndefined();
    });
    expect(fromReference(withView(view({ relativePath: '/private/secret' }))).relativePath).toBeUndefined();
  });

  it('不把存储字段带入归一化结果', () => {
    const artifact = {
      ...base,
      storageKey: 'private/key',
      storageRef: '/private/file',
      downloadUrl: 'https://persistent.example/private',
      previewUrl: 'https://persistent.example/preview',
    } as unknown as ArtifactReference;
    const normalized = fromReference(artifact);
    const serialized = JSON.stringify(normalized);
    expect(serialized).not.toContain('storageKey');
    expect(serialized).not.toContain('private/key');
    expect(serialized).not.toContain('persistent.example');
  });
});
