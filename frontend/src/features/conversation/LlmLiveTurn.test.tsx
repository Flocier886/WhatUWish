import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { REASONING_FOLD_STORAGE_KEY, resetReasoningFoldStoreForTests } from './reasoningFoldStore';
import { chineseDominantReasoningSummary, LlmLiveTurn, type LlmLiveTurnModel } from './LlmLiveTurn';

function turn(patch: Partial<LlmLiveTurnModel> = {}): LlmLiveTurnModel {
  return {
    llmInvocationId: 'llm-live-turn', sequence: 1, reasoning: '', content: '',
    reasoningStreaming: false, contentStreaming: false, status: 'final', ...patch,
  };
}

beforeEach(() => {
  window.localStorage.clear();
  resetReasoningFoldStoreForTests();
});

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

  it('流式中文全角标点加粗闭合后与终答渲染一致', () => {
    const { container, rerender } = render(<LlmLiveTurn turn={turn({
      content: '**注意', contentStreaming: true, status: 'streaming',
    })} />);
    expect(container.querySelector('strong')).toBeNull();
    expect(container.textContent).toContain('**注意');

    rerender(<LlmLiveTurn turn={turn({
      content: '**注意：**请检查', contentStreaming: true, status: 'streaming',
    })} />);
    expect(container.querySelector('strong')).toHaveTextContent('注意：');
    expect(container.textContent).not.toContain('**');

    rerender(<LlmLiveTurn turn={turn({ content: '**注意：**请检查', status: 'final' })} />);
    expect(container.querySelector('strong')).toHaveTextContent('注意：');
    expect(container.textContent).not.toContain('**');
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

    const toggle = screen.getByRole('button', { name: /深度思考/ });
    expect(toggle).toHaveTextContent('深度思考 · 12.3 s');
    expect(toggle).not.toHaveTextContent('第 3 步');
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
    expect(screen.getByRole('button', { name: /深度思考/ })).toHaveTextContent('深度思考 · 12 s');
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

  it('P2 残留：英文占主导的折叠摘要隐藏，英文反例与中英混合中文正例', () => {
    expect(chineseDominantReasoningSummary('The user explicitly asks me to call 等待你回答 first...')).toBe('');
    expect(chineseDominantReasoningSummary('先调用 ask_user 工具等待你回答，确认需求后再写入。'))
      .toBe('先调用 ask_user 工具等待你回答，确认需求后再写入。');
  });

  it('P2 残留：W5 英文 CoT 含中文工具名时仍只显示中文标题，不显示折叠摘要', () => {
    render(<LlmLiveTurn turn={turn({
      reasoning: 'The user explicitly asks me to call 等待你回答 first...',
      status: 'stopped', stepNo: 1, durationMs: 1_700,
    })} />);
    const toggle = screen.getByRole('button', { name: /深度思考/ });
    expect(toggle).toHaveTextContent('深度思考 · 已停止');
    expect(toggle).not.toHaveTextContent('第 1 步');
    expect(toggle).not.toHaveTextContent('The user explicitly');
    expect(screen.queryByTestId('reasoning-summary')).not.toBeInTheDocument();
  });

  it('P2-2：英文思考原文不进入折叠步骤标题，仍可展开阅读', async () => {
    const user = userEvent.setup();
    render(<LlmLiveTurn turn={turn({
      reasoning: 'The user wants me to ask 2 questions first.\nLet me start.',
      status: 'stopped', stepNo: 1, durationMs: 1_700,
    })} />);
    const toggle = screen.getByRole('button', { name: /深度思考/ });
    expect(toggle).toHaveTextContent('深度思考 · 已停止');
    expect(toggle).not.toHaveTextContent('第 1 步');
    expect(toggle).not.toHaveTextContent(/Let me start|The user wants/);
    expect(screen.queryByTestId('reasoning-summary')).not.toBeInTheDocument();

    await user.click(toggle);
    expect(document.getElementById('llm-reasoning-llm-live-turn'))
      .toHaveTextContent('The user wants me to ask 2 questions first.');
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

describe('T-20261215-236 思考块完整 Markdown、流式光标与折叠持久化', () => {
  it('流式默认展开：aria-controls 指向正文区，aria-busy 与末尾光标可见', () => {
    render(<LlmLiveTurn turn={turn({
      llmInvocationId: 'llm-stream', reasoning: '正在核对价格页', reasoningStreaming: true, status: 'streaming',
    })} />);
    const toggle = screen.getByRole('button', { name: /深度思考/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAttribute('aria-controls', 'llm-reasoning-llm-stream');
    const body = document.getElementById('llm-reasoning-llm-stream');
    expect(body).not.toBeNull();
    expect(body).toHaveAttribute('role', 'region');
    expect(body).toHaveAttribute('tabindex', '0');
    expect(body).toHaveAccessibleName('深度思考内容');
    expect(body).toHaveAttribute('data-streaming', 'true');
    expect(body).toHaveAttribute('aria-busy', 'true');
    expect(document.querySelector('[data-llm-invocation-id="llm-stream"]')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('reasoning-stream-cursor')).toHaveAttribute('data-motion', 'animated');
  });

  it('展开的思考正文渲染完整 GFM：宽表格可滚动、代码块可复制、标题不抢层级', async () => {
    const user = userEvent.setup();
    render(<LlmLiveTurn turn={turn({
      llmInvocationId: 'llm-md',
      reasoning: [
        '## 结论',
        '',
        '| 项目 | 价格 |',
        '| --- | --- |',
        '| 基础版 | 99 |',
        '',
        '```ts',
        'const answer = 42;',
        '```',
      ].join('\n'),
      status: 'final',
    })} />);
    await user.click(screen.getByRole('button', { name: /深度思考/ }));
    const body = document.getElementById('llm-reasoning-llm-md');
    expect(body).not.toBeNull();
    expect(within(body!).getByRole('heading', { name: '结论' })).toBeInTheDocument();
    const tableRegion = within(body!).getByRole('region', { name: '可横向滚动的表格 1' });
    expect(tableRegion).toHaveAttribute('tabindex', '0');
    expect(within(tableRegion).getByRole('table')).toHaveTextContent('基础版');
    expect(within(body!).getByRole('button', { name: '复制代码' })).toBeInTheDocument();
    expect(body).toHaveTextContent('const answer = 42;');
    expect(body).not.toHaveAttribute('data-streaming');
    expect(screen.queryByTestId('reasoning-stream-cursor')).not.toBeInTheDocument();
  });

  it('prefers-reduced-motion 下流式思考光标静止（仍保留光标标记）', () => {
    const original = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true, writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('reduce'), media: query, onchange: null,
        addEventListener: vi.fn(), removeEventListener: vi.fn(),
        addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
      })),
    });
    try {
      render(<LlmLiveTurn turn={turn({
        llmInvocationId: 'llm-reduced', reasoning: '静止光标', reasoningStreaming: true, status: 'streaming',
      })} />);
      expect(screen.getByTestId('reasoning-stream-cursor')).toHaveAttribute('data-motion', 'reduced');
    } finally {
      Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: original });
    }
  });

  it('显式折叠写入 localStorage 并在重挂/reload/回放保留；只存 open|closed，不存正文', async () => {
    const user = userEvent.setup();
    const secretReasoning = 'SECRET_REASONING_TEXT 先核对价格页';
    const first = render(<LlmLiveTurn turn={turn({
      llmInvocationId: 'llm-persist', reasoning: secretReasoning, reasoningStreaming: true, status: 'streaming',
    })} />);
    const toggle = () => screen.getByRole('button', { name: /深度思考/ });

    await user.click(toggle());
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(toggle()).not.toHaveAttribute('aria-controls');
    expect(document.getElementById('llm-reasoning-llm-persist')).toBeNull();
    expect(screen.queryByTestId('reasoning-stream-cursor')).not.toBeInTheDocument();
    const raw = window.localStorage.getItem(REASONING_FOLD_STORAGE_KEY) ?? '';
    expect(JSON.parse(raw)).toEqual({ 'llm-persist': 'closed' });
    expect(raw).not.toContain('SECRET_REASONING_TEXT');

    // 虚拟化卸载重挂 + 模拟 reload（清空内存回退但仍保留 localStorage）：流式默认展开被显式 closed 覆盖。
    first.unmount();
    resetReasoningFoldStoreForTests();
    const second = render(<LlmLiveTurn turn={turn({
      llmInvocationId: 'llm-persist', reasoning: secretReasoning, reasoningStreaming: true, status: 'streaming',
    })} />);
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');

    // 手动再展开后，最终/回放默认收起也被显式 open 覆盖。
    await user.click(toggle());
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(JSON.parse(window.localStorage.getItem(REASONING_FOLD_STORAGE_KEY) ?? '{}')).toEqual({ 'llm-persist': 'open' });
    second.unmount();
    resetReasoningFoldStoreForTests();
    render(<LlmLiveTurn turn={turn({
      llmInvocationId: 'llm-persist', reasoning: '回放里的思考', status: 'final', durationMs: 1_200, stepNo: 1,
    })} />);
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById('llm-reasoning-llm-persist')).toHaveTextContent('回放里的思考');
    expect(JSON.parse(window.localStorage.getItem(REASONING_FOLD_STORAGE_KEY) ?? '{}')).toEqual({ 'llm-persist': 'open' });
  });

  it('同一实例切换到另一个 llmInvocationId 时读取该 id 自己的显式选择', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<LlmLiveTurn turn={turn({
      llmInvocationId: 'llm-switch-a', reasoning: 'A 思考', reasoningStreaming: true, status: 'streaming',
    })} />);
    await user.click(screen.getByRole('button', { name: /深度思考/ }));
    expect(screen.getByRole('button', { name: /深度思考/ })).toHaveAttribute('aria-expanded', 'false');

    rerender(<LlmLiveTurn turn={turn({
      llmInvocationId: 'llm-switch-b', reasoning: 'B 思考', reasoningStreaming: true, status: 'streaming',
    })} />);
    expect(screen.getByRole('button', { name: /深度思考/ })).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById('llm-reasoning-llm-switch-b')).toBeInTheDocument();
  });

  it('localStorage 写入失败（quota）不抛错，本次会话内仍按用户显式选择保持', async () => {
    const user = userEvent.setup();
    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    try {
      const first = render(<LlmLiveTurn turn={turn({
        llmInvocationId: 'llm-quota', reasoning: '配额不足时的思考', reasoningStreaming: true, status: 'streaming',
      })} />);
      await user.click(screen.getByRole('button', { name: /深度思考/ }));
      expect(screen.getByRole('button', { name: /深度思考/ })).toHaveAttribute('aria-expanded', 'false');
      first.unmount();
      render(<LlmLiveTurn turn={turn({
        llmInvocationId: 'llm-quota', reasoning: '配额不足时的思考', reasoningStreaming: true, status: 'streaming',
      })} />);
      expect(screen.getByRole('button', { name: /深度思考/ })).toHaveAttribute('aria-expanded', 'false');
    } finally {
      setSpy.mockRestore();
    }
  });
});
