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

  it('按 sequence 展示多个模型步骤，首屏不出现原始模型别名', () => {
    render(<LlmProcessList events={[event(2, '第二步'), event(1, '第一步')]} />);
    expect(screen.getAllByText('模型步骤')).toHaveLength(3);
    expect(screen.getAllByText('模型步骤')[1]?.closest('summary')).not.toHaveTextContent('gpt-test');
  });

  it('展开后显示完整文本，默认只显示摘要；模型标识收进技术详情', async () => {
    const long = '第一行\n第二行\n第三行\n第四行隐藏内容';
    const user = userEvent.setup();
    render(<LlmProcessList events={[event(1, long)]} />);
    expect(screen.queryByText('第四行隐藏内容')).not.toBeInTheDocument();
    await user.click(screen.getAllByText('模型步骤')[1]);
    expect(await screen.findByText(/第四行隐藏内容/)).toBeInTheDocument();
    await user.click(screen.getByText('技术详情'));
    expect(screen.getByText(/原始模型标识/)).toHaveTextContent('gpt-test');
  });
});
