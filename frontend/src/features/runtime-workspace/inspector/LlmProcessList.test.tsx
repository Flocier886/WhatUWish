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

function reasoning(sequence: number, text: string, patch: {
  stepNo?: number; durationMs?: number | null; llmInvocationId?: string;
} = {}): RuntimeEvent {
  return {
    schemaVersion: 'v1', eventId: `reasoning-${sequence}`, sequence, eventType: 'LLM_REASONING',
    occurredAt: '2026-11-29T00:00:00Z', sessionId: 's', runId: 'run-1', requestId: 'r', agentId: 'agent',
    payload: {
      llmInvocationId: patch.llmInvocationId ?? `reasoning-llm-${sequence}`,
      stepNo: patch.stepNo ?? sequence,
      scene: 'llm_reasoning',
      text,
      ...(patch.durationMs !== undefined ? { durationMs: patch.durationMs } : {}),
    },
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
    expect(screen.getByRole('region', { name: '可横向滚动的表格 1' })).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '偏快' })).toBeInTheDocument();
  });

  it('失败模型步骤显示模型、可读原因、可读文案与真实 latency，不暴露内部错误码', () => {
    const failed: RuntimeEvent = {
      schemaVersion: 'v1', eventId: 'e-failed', sequence: 2, eventType: 'LLM_FAILED',
      occurredAt: '2026-11-29T00:00:00Z', sessionId: 's', runId: 'run-1', requestId: 'r', agentId: 'agent',
      payload: {
        llmInvocationId: 'llm-failed-1', stepNo: 2, model: 'gpt-failed', scene: 'react_tool_ask',
        status: 'FAILED', errorCode: 'UPSTREAM_TIMEOUT', errorMessage: '上游模型服务连接中断。', latencyMs: 1500,
      },
    };
    render(<LlmProcessList events={[failed]} />);
    expect(screen.getByTestId('llm-failed-llm-failed-1')).toBeInTheDocument();
    expect(screen.getByText('gpt-failed')).toBeInTheDocument();
    expect(screen.getByText('上游服务超时')).toBeInTheDocument();
    expect(screen.queryByText('UPSTREAM_TIMEOUT')).not.toBeInTheDocument();
    expect(screen.getByText('1.5 s')).toBeInTheDocument();
    expect(screen.getByText('上游模型服务连接中断。')).toBeInTheDocument();
    expect(screen.getByText('未完成')).toBeInTheDocument();
  });

  it('T-158：纳入 LLM_REASONING，显示步骤、真实耗时；正文默认折叠，点击展开完整 Markdown', async () => {
    const user = userEvent.setup();
    render(<LlmProcessList events={[
      reasoning(2, '## 判断\n\n**可退**', { stepNo: 3, durationMs: 12_000 }),
    ]} />);

    const row = screen.getByTestId('llm-reasoning-reasoning-llm-2');
    expect(row).toHaveTextContent('深度思考');
    expect(row).toHaveTextContent('3');
    expect(row).toHaveTextContent('思考 12 s');
    expect(screen.queryByRole('heading', { name: '判断' })).not.toBeInTheDocument();

    const toggle = screen.getByRole('button', { name: /深度思考/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveTextContent('展开思考');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAttribute('aria-controls', 'llm-process-reasoning-reasoning-2');
    expect(toggle).toHaveTextContent('收起思考');
    expect(screen.getByRole('heading', { name: '判断' })).toBeInTheDocument();
    expect(screen.getByText('可退').tagName).toBe('STRONG');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('heading', { name: '判断' })).not.toBeInTheDocument();
  });

  it('T-158：reasoning 与 response 按 sequence 排序，缺失/负时长不显示 0 或 —', async () => {
    const user = userEvent.setup();
    render(<LlmProcessList events={[
      reasoning(3, '后到的思考', { durationMs: null }),
      event(1, '先到的正文'),
      reasoning(2, '负时长思考', { durationMs: -5 }),
    ]} />);

    for (const toggle of screen.getAllByRole('button', { name: /深度思考/ })) await user.click(toggle);
    const text = document.body.textContent ?? '';
    expect(text.indexOf('先到的正文')).toBeLessThan(text.indexOf('负时长思考'));
    expect(text.indexOf('负时长思考')).toBeLessThan(text.indexOf('后到的思考'));
    expect(screen.queryByText(/思考 0 ms|思考 —/)).not.toBeInTheDocument();
    expect(screen.getByTestId('llm-reasoning-reasoning-llm-3')).not.toHaveTextContent('—');
  });

  it('重试中显示第 N/M 次与等待时间，备用模型切换单独表达', () => {
    const { rerender } = render(<LlmProcessList events={[]} retry={{
      attempt: 2, maxAttempts: 3, delayMs: 1500, errorCode: 'RATE_LIMITED', model: 'm',
    }} />);
    expect(screen.getByTestId('llm-retry')).toHaveTextContent('第 2/3 次重试 · 等待 1.5s');
    expect(screen.getByTestId('llm-retry')).toHaveTextContent('请求过于频繁');
    expect(screen.queryByText('RATE_LIMITED')).not.toBeInTheDocument();
    rerender(<LlmProcessList events={[]} retry={{
      attempt: 1, maxAttempts: null, delayMs: 0, errorCode: 'FALLBACK', model: 'backup',
    }} />);
    expect(screen.getByTestId('llm-retry')).toHaveTextContent('切换备用模型中');
  });
});
