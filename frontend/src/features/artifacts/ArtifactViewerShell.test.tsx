import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ArtifactReference } from '@/domain/runtime/types';
import { ArtifactViewerShell } from './ArtifactViewerShell';
import type { ArtifactContentDataSource } from './gateway/ArtifactContentDataSource';
import type { ArtifactViewV1 } from './view/ArtifactView';

const base: ArtifactReference = {
  artifactId: 'art-1',
  runId: 'run-1',
  reference: 'call-1::art-1',
  name: 'report.md',
  artifactType: 'report',
  mimeType: 'text/markdown',
  size: 1024,
  summary: 'safe summary',
  visibility: 'VISIBLE',
  sourceToolInvocationId: 'tool-1',
  accessState: 'AVAILABLE',
  previewSupported: true,
  downloadSupported: true,
  preview: { kind: 'markdown', schemaVersion: 'v1' },
};

function view(overrides: Partial<ArtifactViewV1> = {}): ArtifactViewV1 {
  return {
    schemaVersion: 'v1', artifactId: 'art-1', reference: 'call-1::art-1', name: 'report.md', artifactType: 'report',
    mimeType: 'text/markdown', size: 1024, summary: 'safe summary', visibility: 'VISIBLE', primary: null,
    relativePath: 'outputs/report.md',
    access: { state: 'AVAILABLE', missingReason: null, missingMessage: null },
    preview: { kind: 'markdown', schemaVersion: 'v1' },
    capabilities: { preview: true, download: true },
    provenance: { sourceType: 'report', sourceName: 'report', toolInvocationId: 'tool-1', toolCallId: 'call-1', stepNo: 2, stage: 'report' },
    ...overrides,
  };
}

function artifactWith(value: ArtifactViewV1): ArtifactReference {
  return { ...base, view: value } as ArtifactReference;
}

function source(overrides: Partial<ArtifactContentDataSource> = {}): ArtifactContentDataSource {
  return {
    loadPreview: vi.fn().mockResolvedValue({ kind: 'text', content: '# 正文标题' }),
    download: vi.fn().mockResolvedValue(new Blob(['file'])),
    ...overrides,
  };
}

describe('ArtifactViewerShell', () => {
  it('AVAILABLE 可预览时用统一 renderer，并显示主交付徽标', async () => {
    render(<ArtifactViewerShell artifact={artifactWith(view({ primary: true }))} runId="run-1" dataSource={source()} />);
    expect(await screen.findByRole('heading', { name: '正文标题' })).toBeInTheDocument();
    expect(screen.getByText('主交付')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '下载文件 report.md' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '放大阅读 report.md' })).toBeInTheDocument();
  });

  it('AVAILABLE 但没有 preview 时说明格式不支持，不显示错误', () => {
    render(<ArtifactViewerShell artifact={artifactWith(view({ preview: null, capabilities: { preview: false, download: true } }))} runId="run-1" dataSource={source()} />);
    expect(screen.getByText(/此格式暂不支持预览/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '下载文件 report.md' })).toBeInTheDocument();
  });

  it('UNAVAILABLE 显示原因、重试与允许的下载', () => {
    render(<ArtifactViewerShell artifact={artifactWith(view({
      access: { state: 'UNAVAILABLE', missingReason: 'STORAGE_UNAVAILABLE', missingMessage: '产物暂时无法读取，请稍后重试' },
    }))} runId="run-1" dataSource={source()} />);
    expect(screen.getByRole('alert')).toHaveTextContent('产物暂时无法读取，请稍后重试');
    expect(screen.getByRole('button', { name: /重试/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '下载文件 report.md' })).toBeInTheDocument();
  });

  it('FORBIDDEN 只显示原因，不提供无效重试或下载', () => {
    render(<ArtifactViewerShell artifact={artifactWith(view({
      access: { state: 'FORBIDDEN', missingReason: 'ACCESS_DENIED', missingMessage: null },
    }))} runId="run-1" dataSource={source()} />);
    expect(screen.getByRole('alert')).toHaveTextContent('你没有访问此产物的权限');
    expect(screen.queryByRole('button', { name: /重试/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /下载文件/ })).not.toBeInTheDocument();
  });

  it('NOT_FOUND + DELETED 显示已删除且不提供下载', () => {
    render(<ArtifactViewerShell artifact={artifactWith(view({
      access: { state: 'NOT_FOUND', missingReason: 'DELETED', missingMessage: null },
    }))} runId="run-1" dataSource={source()} />);
    expect(screen.getByRole('alert')).toHaveTextContent('产物已被删除');
    expect(screen.queryByRole('button', { name: /下载文件/ })).not.toBeInTheDocument();
  });

  it('下载失败保持查看器并给出可重试文案', async () => {
    const download = vi.fn().mockRejectedValue(new Error('boom'));
    render(<ArtifactViewerShell artifact={artifactWith(view())} runId="run-1" dataSource={source({ download })} />);
    await userEvent.setup().click(screen.getByRole('button', { name: '下载文件 report.md' }));
    expect(await screen.findByText('下载失败，请重试')).toBeInTheDocument();
    expect(screen.getByTestId('artifact-viewer-shell')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '下载文件 report.md' })).toBeEnabled();
  });

  it('详情只显示安全相对路径，不暴露存储字段', async () => {
    const artifact = { ...artifactWith(view()), storageKey: 'private/key', storageRef: '/private/file' } as ArtifactReference;
    render(<ArtifactViewerShell artifact={artifact} runId="run-1" dataSource={source()} />);
    await userEvent.setup().click(screen.getByText('详情'));
    expect(screen.getByText('outputs/report.md')).toBeInTheDocument();
    expect(screen.queryByText(/private\/key|private\/file/)).not.toBeInTheDocument();
  });

  it('dialog 模式 Esc 关闭并把焦点还给触发器', async () => {
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    trigger.focus();
    const onClose = vi.fn();
    function Harness() {
      const [open, setOpen] = useState(true);
      const ref = useRef<HTMLElement | undefined>(trigger);
      return <ArtifactViewerShell artifact={artifactWith(view())} runId="run-1" dataSource={source()}
        mode="dialog" open={open} returnFocusRef={ref}
        onClose={() => { setOpen(false); onClose(); }} />;
    }
    render(<Harness />);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await userEvent.setup().keyboard('{Escape}');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    await waitFor(() => expect(trigger).toHaveFocus());
    trigger.remove();
  });
});
