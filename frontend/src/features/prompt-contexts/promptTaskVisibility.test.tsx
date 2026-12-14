import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ArtifactReference, RunSummary } from '@/domain/runtime/types';
import type { ArtifactContentDataSource } from '@/features/artifacts/gateway/ArtifactContentDataSource';
import { ArtifactWorkspaceContent } from '@/features/runtime-workspace/inspector/ArtifactWorkspaceContent';
import { serializePromptContexts, type CodeCommentAttachment } from './codeCommentContext';

const codeComment: CodeCommentAttachment = {
  id: 'c-1', sourcePath: 'src/demo.ts', sourceTitle: 'demo.ts',
  startLine: 12, endLine: 12, selectedText: 'const a = 1;', comment: '改成 let',
};

const runs: RunSummary[] = [
  {
    runId: 'run-selection', sessionId: 's-1', requestId: 'r-1', agentId: 'a-1',
    task: serializePromptContexts('正文一', [{ id: 's-1', text: '选段' }], []),
    status: 'COMPLETED', startedAt: '2026-12-14T00:00:00Z',
  },
  {
    runId: 'run-comments', sessionId: 's-1', requestId: 'r-2', agentId: 'a-1',
    task: serializePromptContexts('', [], [codeComment]),
    status: 'COMPLETED', startedAt: '2026-12-14T00:01:00Z',
  },
  {
    runId: 'run-both', sessionId: 's-1', requestId: 'r-3', agentId: 'a-1',
    task: serializePromptContexts('两者同时', [{ id: 's-2', text: '选段二' }], [codeComment]),
    status: 'COMPLETED', startedAt: '2026-12-14T00:02:00Z',
  },
  {
    runId: 'run-empty-both', sessionId: 's-1', requestId: 'r-4', agentId: 'a-1',
    task: serializePromptContexts('', [{ id: 's-3', text: '选段三' }], [codeComment]),
    status: 'COMPLETED', startedAt: '2026-12-14T00:03:00Z',
  },
];

function artifact(runId: string): ArtifactReference {
  return {
    artifactId: `art-${runId}`, runId, reference: `call::art-${runId}`, name: `${runId}.md`,
    artifactType: 'report', visibility: 'VISIBLE', accessState: 'AVAILABLE',
    previewSupported: false, downloadSupported: true,
  };
}

function dataSource(): ArtifactContentDataSource {
  return {
    loadPreview: vi.fn(),
    download: vi.fn().mockResolvedValue(new Blob(['x'])),
    inspectPreview: vi.fn(),
    loadPreviewConditional: vi.fn(),
  } as unknown as ArtifactContentDataSource;
}

describe('T-185 产物分组标签尾块遮蔽', () => {
  it('只显示可见正文或两类计数占位，不暴露任一协议尾块', () => {
    render(<ArtifactWorkspaceContent
      artifacts={runs.map((item) => artifact(item.runId))}
      runOrder={runs.map((item) => item.runId)}
      runsById={Object.fromEntries(runs.map((item) => [item.runId, item]))}
      dataSource={dataSource()}
      onSelectArtifact={vi.fn()}
    />);

    expect(screen.getByText('正文一')).toBeInTheDocument();
    expect(screen.getByText('1 条代码评论')).toBeInTheDocument();
    expect(screen.getByText('两者同时')).toBeInTheDocument();
    expect(screen.getByText('引用 1 段对话 · 1 条代码评论')).toBeInTheDocument();
    const body = document.body.textContent ?? '';
    expect(body).not.toContain('# userselect');
    expect(body).not.toContain('# Code comments');
    expect(body).not.toContain('File:');
    expect(body).not.toContain('```');
  });
});
