import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ToolArgsDraft } from '@/domain/runtime/types';
import { ToolArgsDraftPanel } from './ToolArgsDraftPanel';

function draft(patch: Partial<ToolArgsDraft> = {}): ToolArgsDraft {
  return {
    runId: 'run-1',
    llmInvocationId: 'llm-1',
    toolCallId: 'call-abc',
    toolName: 'workspace_write',
    argsText: '{"storageKey":"private-key","authorization":"Bearer secret-token","path":"outputs/report.md"',
    lastChunkIndex: 1,
    truncated: false,
    parse: 'partial',
    ...patch,
  };
}

describe('ToolArgsDraftPanel（T-156 R1）', () => {
  it('展示脱敏后的参数与“参数中”，不显示成功', () => {
    render(<ToolArgsDraftPanel draft={draft()} />);

    const panel = screen.getByTestId('tool-args-draft-panel');
    expect(panel).toHaveTextContent('参数中');
    expect(panel).toHaveTextContent('outputs/report.md');
    expect(panel).not.toHaveTextContent('private-key');
    expect(panel).not.toHaveTextContent('secret-token');
    expect(panel).not.toHaveTextContent('storageKey');
    expect(panel).not.toHaveTextContent('成功');
    expect(panel).not.toHaveTextContent('已完成');
  });

  it('解析失败显示错误，不显示成功/完成', () => {
    render(<ToolArgsDraftPanel draft={draft({ argsText: '{"path":}', parse: 'invalid' })} />);

    expect(screen.getByRole('alert')).toHaveTextContent('参数不完整或格式错误');
    expect(screen.getByTestId('tool-args-draft-panel')).not.toHaveTextContent('成功');
    expect(screen.getByTestId('tool-args-draft-panel')).not.toHaveTextContent('已完成');
  });

  it('空参数显示等待占位，不出现空白面板', () => {
    render(<ToolArgsDraftPanel draft={draft({ argsText: '', parse: 'partial' })} />);
    expect(screen.getByTestId('tool-args-draft-panel-text')).toHaveTextContent('等待参数…');
  });
});
