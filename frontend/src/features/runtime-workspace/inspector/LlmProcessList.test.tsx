import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

  it('按 sequence 展示多个模型步骤', () => {
    render(<LlmProcessList events={[event(2, '第二步'), event(1, '第一步')]} />);
    const headings = screen.getAllByText(/步骤 \d/);
    expect(headings[0]).toHaveTextContent('步骤 1');
    expect(headings[1]).toHaveTextContent('步骤 2');
    expect(screen.getByText('gpt-test · 步骤 1')).toBeInTheDocument();
  });

  it('展开后显示完整文本，默认只显示摘要', async () => {
    const long = '第一行\n第二行\n第三行\n第四行隐藏内容';
    render(<LlmProcessList events={[event(1, long)]} />);
    expect(screen.queryByText('第四行隐藏内容')).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByText('gpt-test · 步骤 1'));
    expect(await screen.findByText(/第四行隐藏内容/)).toBeInTheDocument();
  });
});
