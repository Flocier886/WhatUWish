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
    expect(toggleLabel()).toBe('深度思考 · 已完成');
    expect(document.getElementById('llm-reasoning-llm-live-turn')).toBeNull();

    await user.click(screen.getByRole('button', { name: /深度思考 · 已完成/ }));
    expect(document.getElementById('llm-reasoning-llm-live-turn')).not.toBeNull();
    expect(screen.getByText('已确认').tagName).toBe('STRONG');
  });

  function toggleLabel(): string {
    return screen.getByRole('button', { name: /深度思考/ }).textContent ?? '';
  }
});
