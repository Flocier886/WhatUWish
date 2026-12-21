import { describe, expect, it } from 'vitest';
import type { ArtifactReference, ArtifactPreviewDescriptor } from '@/domain/runtime/types';
import { accessPresentation, fromReference, hasVersionHistory, safeRelativePath, type ArtifactViewV1 } from './ArtifactView';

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
  return { ...base, view: value };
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

  it('T-145：保留受控版本字段，当前版本最后，并剔除存储字段', () => {
    const normalized = fromReference(withView(view({
      versionCount: 3,
      currentVersionId: 'ver-cur-abcdef123456',
      versions: [
        {
          versionId: 'ver-1-0123456789ab', index: 1, createdAt: '2026-12-12T09:00:00Z', size: 100,
          current: false, storageKey: 'secret/key',
        },
        {
          versionId: 'ver-cur-abcdef123456', index: 3, createdAt: '2026-12-12T10:00:00Z', size: 120,
          current: true, sourceToolName: 'workspace_write',
        },
        {
          versionId: 'not-a-version-id', index: 2, createdAt: '2026-12-12T09:30:00Z', size: 110,
          current: false,
        },
      ] as never,
    })));

    expect(normalized.versionCount).toBe(3);
    expect(normalized.currentVersionId).toBe('ver-cur-abcdef123456');
    expect(normalized.versions?.map((version) => version.versionId))
      .toEqual(['ver-1-0123456789ab', 'ver-cur-abcdef123456']);
    expect(normalized.versions?.at(-1)).toMatchObject({ current: true, size: 120 });
    expect(hasVersionHistory(normalized)).toBe(true);
    const serialized = JSON.stringify(normalized);
    expect(serialized).not.toContain('storageKey');
    expect(serialized).not.toContain('secret/key');
    expect(serialized).not.toContain('not-a-version-id');
  });

  it('T-145：旧产物/单版本不显示版本入口', () => {
    expect(hasVersionHistory(fromReference(withView(view())))).toBe(false);
    expect(hasVersionHistory(fromReference(withView(view({ versionCount: 1 }))))).toBe(false);
    expect(hasVersionHistory(fromReference(base))).toBe(false);
  });

  it('T-166：解析受控 OVERSIZE 原因，size/limit 原样保留', () => {
    const normalized = fromReference(withView(view({
      preview: null,
      capabilities: { preview: false, download: true },
      previewUnavailable: { reason: 'OVERSIZE', size: 34603018, limit: 33554432 },
    })));
    expect(normalized.previewUnavailable).toEqual({ reason: 'OVERSIZE', size: 34603018, limit: 33554432 });
    expect(normalized.preview).toBeUndefined();
    expect(normalized.capabilities).toEqual({ preview: false, download: true });
  });

  it('T-166：old 数据无 previewUnavailable 时保持缺省', () => {
    expect(fromReference(withView(view())).previewUnavailable).toBeUndefined();
    expect(fromReference(base).previewUnavailable).toBeUndefined();
  });

  it('D177：view 缺 capabilities 时按 view.preview 与旧支持位兜底，不一律 false', () => {
    const withoutCapabilities = { ...view(), capabilities: undefined };
    expect(fromReference(withView(withoutCapabilities)).capabilities).toEqual({ preview: true, download: true });
    const noPreview = { ...view({ preview: null }), capabilities: undefined };
    expect(fromReference(withView(noPreview)).capabilities).toEqual({ preview: false, download: true });
    const oldUnsupported = { ...base, previewSupported: false, downloadSupported: false };
    const missingCaps = { ...view(), capabilities: undefined };
    const mixed = { ...oldUnsupported, view: missingCaps } as ArtifactReference;
    expect(fromReference(mixed).capabilities).toEqual({ preview: true, download: false });
  });

  it('T-166：非法 reason/size/limit 整体忽略，不伪造超限', () => {
    const invalid: unknown[] = [
      { reason: 'UNKNOWN', size: 100, limit: 50 },
      { reason: 'OVERSIZE', size: 0, limit: 50 },
      { reason: 'OVERSIZE', size: -1, limit: 50 },
      { reason: 'OVERSIZE', size: Number.NaN, limit: 50 },
      { reason: 'OVERSIZE', size: Number.POSITIVE_INFINITY, limit: 50 },
      { reason: 'OVERSIZE', size: '100', limit: 50 },
      { reason: 'OVERSIZE', size: 100, limit: 0 },
      { reason: 'OVERSIZE', size: 100, limit: Number.NaN },
      { reason: 'OVERSIZE', size: 100 },
      { reason: 'OVERSIZE', size: 100, limit: '50' },
      'OVERSIZE',
      ['OVERSIZE', 100, 50],
    ];
    invalid.forEach((previewUnavailable) => {
      expect(fromReference(withView(view({ previewUnavailable } as never))).previewUnavailable)
        .toBeUndefined();
    });
  });
});
