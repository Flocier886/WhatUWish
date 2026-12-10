import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { RuntimeEvent } from '@/domain/runtime/types';
import { LlmProcessList } from './LlmProcessList';

function event(sequence: number, text: string, model = 'gpt-test'): RuntimeEvent {
  return {
    schemaVersion: 'v1', eventId: `e-${sequence}`, sequence, eventType: 'LLM_RESPONSE',
    occurredAt: '2026-11-29T00:00:00Z', sessionId: 's', runId: 'run-1', requestId: 'r', agentId: 'agent',
    payload: { llmInvocationId: `l-${sequence}`, stepNo: sequence, model, text },
  } as RuntimeEvent;
}

describe('LlmProcessList', () => {
  it('没有可展示事件时给出空态文案', () => {
    render(<LlmProcessList events={[]} />);
    expect(screen.getByText('这次运行没有可展开的过程')).toBeInTheDocument();
  });

  it('按 sequence 展示多个模型步骤，正文不再折叠', () => {
    render(<LlmProcessList events={[event(2, '第二步'), event(1, '第一步')]} />);
    expect(screen.getByRole('heading', { name: '模型步骤' })).toBeInTheDocument();
    expect(screen.getAllByText('模型步骤')).toHaveLength(3);
    const text = document.body.textContent ?? '';
    expect(text.indexOf('第一步')).toBeLessThan(text.indexOf('第二步'));
    expect(screen.queryByText('技术详情')).not.toBeInTheDocument();
  });

  it('完整 Markdown 直接渲染，模型标识与内部 ID 不进入用户可见 UI', () => {
    const long = '第一行\n第二行\n第三行\n第四行隐藏内容';
    render(<LlmProcessList events={[event(1, long)]} />);
    expect(screen.getByText(/第四行隐藏内容/)).toBeInTheDocument();
    expect(screen.queryByText('技术信息')).not.toBeInTheDocument();
    expect(screen.queryByText(/gpt-test/)).not.toBeInTheDocument();
    expect(screen.queryByText(/模型：/)).not.toBeInTheDocument();
    expect(screen.queryByText(/l-1/)).not.toBeInTheDocument();
  });

  it('模型正文先经主对话清洗，不展示协议回显与内部路径', () => {
    render(<LlmProcessList events={[event(1, '结论在正文。\n$$$ outputs/web/report.md')]} />);
    expect(screen.getByText(/结论在正文/)).toBeInTheDocument();
    expect(screen.queryByText(/outputs\/web/)).not.toBeInTheDocument();
    expect(screen.queryByText(/\$\$\$/)).not.toBeInTheDocument();
  });

  it('模型正文里的表格真实渲染为可横向滚动区域', () => {
    const table = '| 维度 | 结论 |\n| --- | --- |\n| 节奏 | 偏快 |';
    render(<LlmProcessList events={[event(1, table)]} />);
    expect(screen.getByRole('region', { name: '可横向滚动的表格' })).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '偏快' })).toBeInTheDocument();
  });
});
