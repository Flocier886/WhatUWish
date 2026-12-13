import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { LlmLiveTurn, type LlmLiveTurnModel } from './LlmLiveTurn';

function turn(patch: Partial<LlmLiveTurnModel> = {}): LlmLiveTurnModel {
  return {
    llmInvocationId: 'llm-live-turn', sequence: 1, reasoning: '', content: '',
    reasoningStreaming: false, contentStreaming: false, status: 'final', ...patch,
  };
}

describe('LlmLiveTurn 思考块', () => {
  it('reasoning 按安全 Markdown 渲染，且不混入正文', () => {
    render(<LlmLiveTurn turn={turn({
      reasoning: '**重点**\n\n- 第一项\n- 第二项', reasoningStreaming: true,
    })} />);
    const reasoning = document.getElementById('llm-reasoning-llm-live-turn');
    expect(reasoning).not.toBeNull();
    expect(screen.getByText('重点').tagName).toBe('STRONG');
    expect(Array.from(reasoning!.querySelectorAll('li')).map((item) => item.textContent)).toEqual(['第一项', '第二项']);
    expect(document.querySelector('[data-llm-invocation-id]')?.textContent).not.toContain('**重点**');
  });

  it('流式更新不重置用户手动开合状态', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<LlmLiveTurn turn={turn({ reasoning: '先确认', reasoningStreaming: true })} />);
    const toggle = () => screen.getByRole('button', { name: /深度思考/ });
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');

    await user.click(toggle());
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');

    rerender(<LlmLiveTurn turn={turn({ reasoning: '先确认 价格页', reasoningStreaming: true })} />);
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');

    rerender(<LlmLiveTurn turn={turn({ reasoning: '先确认 价格页。', reasoningStreaming: true })} />);
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById('llm-reasoning-llm-live-turn')).toBeNull();
  });

  it('最终 reasoning 到达后默认收起，用户仍可展开阅读 Markdown', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<LlmLiveTurn turn={turn({ reasoning: '流式思考', reasoningStreaming: true })} />);
    expect(toggleLabel()).toBe('深度思考 · 正在思考…');

    rerender(<LlmLiveTurn turn={turn({ reasoning: '## 结论\n\n**已确认**', reasoningStreaming: false, status: 'final' })} />);
    expect(toggleLabel()).toContain('深度思考 · 已完成');
    expect(screen.getByTestId('reasoning-summary')).toHaveTextContent('已确认');
    expect(screen.getByTestId('reasoning-summary')).not.toHaveTextContent('**');
    expect(document.getElementById('llm-reasoning-llm-live-turn')).toBeNull();

    await user.click(screen.getByRole('button', { name: /深度思考 · 已完成/ }));
    expect(document.getElementById('llm-reasoning-llm-live-turn')).not.toBeNull();
    expect(screen.getByText('已确认').tagName).toBe('STRONG');
  });

  function toggleLabel(): string {
    return screen.getByRole('button', { name: /深度思考/ }).textContent ?? '';
  }
});

describe('T-158 思考时长、步骤与收起摘要', () => {
  it('完成时显示真实 duration、stepNo 与最后一行摘要', () => {
    render(<LlmLiveTurn turn={turn({
      reasoning: '第一步\n\n- 检查价格页\n\n**结论：可以下单**', status: 'final',
      durationMs: 12_300, stepNo: 3,
    })} />);

    const toggle = screen.getByRole('button', { name: /第 3 步 · 深度思考/ });
    expect(toggle).toHaveTextContent('第 3 步 · 深度思考 · 思考 12.3 s');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('reasoning-summary')).toHaveTextContent('结论：可以下单');
    expect(screen.getByTestId('reasoning-summary')).not.toHaveTextContent('**');
  });

  it('缺失或负值 duration 不显示 0/假时长，回退“已完成”', () => {
    const { rerender } = render(<LlmLiveTurn turn={turn({
      reasoning: '已确认', status: 'final', durationMs: null, stepNo: 2,
    })} />);
    expect(screen.getByRole('button', { name: /深度思考/ })).toHaveTextContent('深度思考 · 已完成');
    expect(screen.getByRole('button', { name: /深度思考/ })).not.toHaveTextContent(/0 ms|—|NaN/);

    rerender(<LlmLiveTurn turn={turn({ reasoning: '已确认', status: 'final', durationMs: -1, stepNo: 2 })} />);
    expect(screen.getByRole('button', { name: /深度思考/ })).toHaveTextContent('深度思考 · 已完成');
    expect(screen.getByRole('button', { name: /深度思考/ })).not.toHaveTextContent(/0 ms|—|NaN/);
  });

  it('流式中即使带 duration 也只显示“正在思考…”，完成才结算', () => {
    const { rerender } = render(<LlmLiveTurn turn={turn({
      reasoning: '先确认', reasoningStreaming: true, status: 'streaming', durationMs: 12_000, stepNo: 2,
    })} />);
    expect(screen.getByRole('button', { name: /深度思考/ })).toHaveTextContent('正在思考…');
    expect(screen.getByRole('button', { name: /深度思考/ })).not.toHaveTextContent('思考 12');

    rerender(<LlmLiveTurn turn={turn({
      reasoning: '先确认', reasoningStreaming: false, status: 'final', durationMs: 12_000, stepNo: 2,
    })} />);
    expect(screen.getByRole('button', { name: /深度思考/ })).toHaveTextContent('思考 12 s');
  });

  it('手动收起时摘要随草稿增长更新，展开后摘要隐藏', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<LlmLiveTurn turn={turn({ reasoning: '先确认', reasoningStreaming: true })} />);
    await user.click(screen.getByRole('button', { name: /深度思考/ }));
    expect(screen.getByTestId('reasoning-summary')).toHaveTextContent('先确认');

    rerender(<LlmLiveTurn turn={turn({ reasoning: '先确认\n价格页是否可退', reasoningStreaming: true })} />);
    expect(screen.getByTestId('reasoning-summary')).toHaveTextContent('价格页是否可退');

    await user.click(screen.getByRole('button', { name: /深度思考/ }));
    expect(screen.queryByTestId('reasoning-summary')).not.toBeInTheDocument();
  });

  it('摘要是单行纯文本且 ≤ 88 字符', () => {
    const long = `第一行\n${'很长的结论'.repeat(30)}`;
    render(<LlmLiveTurn turn={turn({ reasoning: long, status: 'final' })} />);
    const summary = screen.getByTestId('reasoning-summary').textContent ?? '';
    expect(summary.length).toBeLessThanOrEqual(88);
    expect(summary.endsWith('…')).toBe(true);
    expect(summary).not.toContain('\n');
  });

  it('T-20261213-164：展开的思考体是命名滚动区，Tab 可进入', async () => {
    const user = userEvent.setup();
    render(<LlmLiveTurn turn={turn({ reasoning: '先确认', reasoningStreaming: true })} />);
    const body = document.getElementById('llm-reasoning-llm-live-turn');
    expect(body).not.toBeNull();
    expect(body).toHaveAttribute('role', 'region');
    expect(body).toHaveAttribute('tabindex', '0');
    expect(body).toHaveAccessibleName('深度思考内容');

    await user.tab();
    expect(screen.getByRole('button', { name: /深度思考/ })).toHaveFocus();
    await user.tab();
    expect(body).toHaveFocus();
  });

  it('replay/终态无打字动画与光标', () => {
    render(<LlmLiveTurn turn={turn({
      reasoning: '回放里的思考', content: '回放正文', status: 'final', durationMs: 2_000, stepNo: 1,
    })} />);
    expect(screen.queryByTestId('stream-cursor')).not.toBeInTheDocument();
    expect(document.querySelector('[data-motion="animated"]')).toBeNull();
  });
});
