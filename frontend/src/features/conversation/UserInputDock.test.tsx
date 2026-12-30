import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/gateways/app-error';
import type { UserInputAnswerItem, UserInputQuestion } from '@/gateways/RuntimeDataSource';
import {
  COMPOSER_FOCUS_EVENT, readUserInputDraft, requestUserInputDockFocus, writeUserInputDraft,
  type UserInputSnapshot,
} from './user-input';
import { UserInputDock } from './UserInputDock';
import css from './UserInputDock.module.css?raw';

function snapshot(overrides: Partial<UserInputSnapshot> = {}): UserInputSnapshot {
  return {
    requestId: 'ui_1',
    runId: 'run-hitl',
    sessionId: 'session-hitl',
    kind: 'QUESTION',
    question: '要用哪个口径统计本月新增用户？',
    options: [
      { id: 'opt_1', label: '按注册时间', description: '以账号创建时间为准' },
      { id: 'opt_2', label: '按首次登录' },
    ],
    allowFreeText: true,
    status: 'PENDING',
    loadState: 'READY',
    submitting: false,
    ...overrides,
  };
}

function renderDock(overrides: Partial<UserInputSnapshot> = {}, handlers: {
  onAnswer?: (optionId: string | undefined, text: string | undefined, answers?: UserInputAnswerItem[]) => Promise<boolean>;
  onStop?: () => void; onRetryLoad?: () => void; onRefreshStatus?: () => void;
  onOpenRunningRun?: (path: string) => void; cancelling?: boolean;
} = {}) {
  const onAnswer = handlers.onAnswer ?? vi.fn().mockResolvedValue(true);
  const onStop = handlers.onStop ?? vi.fn();
  render(<UserInputDock snapshot={snapshot(overrides)} cancelling={handlers.cancelling ?? false}
    onAnswer={onAnswer} onStop={onStop} onRetryLoad={handlers.onRetryLoad ?? vi.fn()}
    onRefreshStatus={handlers.onRefreshStatus ?? vi.fn()} onOpenRunningRun={handlers.onOpenRunningRun} />);
  return { onAnswer, onStop };
}

describe('UserInputDock', () => {
  beforeEach(() => window.localStorage.clear());

  it('展示问题、选项与自由文本，选择后提交回答', async () => {
    const user = userEvent.setup();
    const { onAnswer } = renderDock();

    expect(screen.getByRole('heading', { name: '要用哪个口径统计本月新增用户？' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /按注册时间/ })).toBeInTheDocument();
    // P2-1：占位示例不写死与题目无关的业务例子。
    const freeText = screen.getByLabelText('补充说明（可选）');
    expect(freeText).toHaveAttribute('placeholder', '可在此填写你的回答（可选）');
    expect(freeText.getAttribute('placeholder')).not.toMatch(/企业账号|测试用户/);
    await user.click(screen.getByRole('radio', { name: /按首次登录/ }));
    await user.click(screen.getByRole('button', { name: '提交回答' }));

    expect(onAnswer).toHaveBeenCalledWith('opt_2', undefined);
  });

  it('选项与文本都为空时阻止提交并提示', async () => {
    const user = userEvent.setup();
    const { onAnswer } = renderDock();
    await user.click(screen.getByRole('button', { name: '提交回答' }));
    expect(onAnswer).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('还没有回答');
  });

  it('允许自由文本时可以只写回答', async () => {
    const user = userEvent.setup();
    const { onAnswer } = renderDock();
    await user.type(screen.getByLabelText('补充说明（可选）'), '只看企业账号');
    await user.click(screen.getByRole('button', { name: '提交回答' }));
    expect(onAnswer).toHaveBeenCalledWith(undefined, '只看企业账号');
  });

  it('Ctrl+Enter 在文本区提交回答', async () => {
    const user = userEvent.setup();
    const { onAnswer } = renderDock();
    const textarea = screen.getByLabelText('补充说明（可选）');
    await user.click(textarea);
    await user.keyboard('企业账号');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(onAnswer).toHaveBeenCalledWith(undefined, '企业账号');
  });

  it('提交中锁定全部输入，只保留停止入口与进行中文案', () => {
    renderDock({ submitting: true });
    expect(screen.getByRole('button', { name: '正在继续…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '停止运行' })).toBeEnabled();
    expect(screen.getByRole('radio', { name: /按注册时间/ })).toBeDisabled();
    expect(screen.getByLabelText('补充说明（可选）')).toBeDisabled();
    expect(screen.getByTestId('user-input-dock')).toHaveAttribute('aria-busy', 'true');
  });

  it('已过期不再显示输入，只保留停止', () => {
    renderDock({ status: 'EXPIRED' });
    expect(screen.getByText('问题已过期，无法回答。可以停止该运行。')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('补充说明（可选）')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '提交回答' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '停止运行' })).toBeInTheDocument();
  });

  it('本地时间超过 expiresAt 立即视为过期', () => {
    renderDock({ expiresAt: '2020-01-01T00:00:00Z' });
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '提交回答' })).not.toBeInTheDocument();
  });

  it('409 锁定输入，提供刷新问题状态与停止，不出现提交按钮', () => {
    const onRefreshStatus = vi.fn();
    renderDock({ answerError: new AppError({ status: 409, code: 'USER_INPUT_NOT_ANSWERABLE', message: '已结束' }) },
      { onRefreshStatus });
    expect(screen.getByRole('alert')).toHaveTextContent('请刷新后查看当前状态');
    expect(screen.queryByRole('button', { name: '提交回答' })).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /按注册时间/ })).toBeDisabled();
    screen.getByRole('button', { name: '刷新问题状态' }).click();
    expect(onRefreshStatus).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '停止运行' })).toBeInTheDocument();
  });

  it('409 已有运行中的任务时可重试并可打开该任务，不误报回答未提交', async () => {
    const user = userEvent.setup();
    const onOpenRunningRun = vi.fn();
    renderDock({
      answerError: new AppError({
        status: 409,
        code: 'CONFLICT',
        message: '当前会话已有运行中的任务，请等待完成或先停止',
        details: { activeRunId: 'run-active', activeSessionId: 'session-1' },
      }),
    }, { onOpenRunningRun });

    expect(screen.getByRole('alert')).toHaveTextContent('当前会话已有运行中的任务，请等待完成或先停止');
    expect(screen.queryByText(/回答未提交/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重试提交' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '打开正在运行的任务' }));
    expect(onOpenRunningRun).toHaveBeenCalledWith('/c/session-1?run=run-active&panel=process');
  });

  it('网络失败保留输入并提供重试提交', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn().mockResolvedValue(false);
    renderDock({ answerError: new AppError({ status: 0, code: 'NETWORK_ERROR', message: '断网' }) }, { onAnswer });
    expect(screen.getByRole('alert')).toHaveTextContent('网络连接中断');
    expect(screen.getByLabelText('补充说明（可选）')).toBeEnabled();
    await user.type(screen.getByLabelText('补充说明（可选）'), '重试内容');
    await user.click(screen.getByRole('button', { name: '重试提交' }));
    expect(onAnswer).toHaveBeenCalledWith(undefined, '重试内容');
  });

  it('可收起为头部，聚焦事件会重新展开并聚焦第一个选项', async () => {
    const user = userEvent.setup();
    renderDock();
    await user.click(screen.getByRole('button', { name: '收起回答面板' }));
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '展开回答面板' })).toHaveAttribute('aria-expanded', 'false');

    requestUserInputDockFocus();
    await waitFor(() => expect(screen.getByRole('radio', { name: /按注册时间/ })).toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('radio', { name: /按注册时间/ })).toHaveFocus());
  });

  it('查询失败时禁用回答并给出重试', async () => {
    const user = userEvent.setup();
    const onRetryLoad = vi.fn();
    renderDock({ loadState: 'ERROR', loadError: new Error('network') }, { onRetryLoad });
    expect(screen.getByRole('alert')).toHaveTextContent('无法加载问题详情');
    expect(screen.getByRole('button', { name: '提交回答' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: '重试' }));
    expect(onRetryLoad).toHaveBeenCalled();
  });

  it('刷新恢复草稿，成功后清除草稿', async () => {
    const user = userEvent.setup();
    writeUserInputDraft('ui_1', { optionId: 'opt_1', text: '排除测试用户' });
    const { onAnswer } = renderDock();
    expect(screen.getByRole('radio', { name: /按注册时间/ })).toBeChecked();
    expect(screen.getByLabelText('补充说明（可选）')).toHaveValue('排除测试用户');
    await user.click(screen.getByRole('button', { name: '提交回答' }));
    expect(onAnswer).toHaveBeenCalledWith('opt_1', '排除测试用户');
    await waitFor(() => expect(readUserInputDraft('ui_1')).toEqual({}));
  });

  it('停止运行点击只调用停止，不提交回答', async () => {
    const user = userEvent.setup();
    const { onAnswer, onStop } = renderDock();
    await user.click(screen.getByRole('button', { name: '停止运行' }));
    expect(onStop).toHaveBeenCalled();
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('T-20261215-231：收起/展开按钮保留 aria-label/title/aria-expanded/焦点，390 提升到 48×48', async () => {
    const user = userEvent.setup();
    renderDock();
    const collapse = screen.getByRole('button', { name: '收起回答面板' });
    expect(collapse).toHaveAttribute('title', '收起回答面板');
    expect(collapse).toHaveAttribute('aria-expanded', 'true');
    expect(collapse).toHaveAttribute('aria-controls', 'user-input-dock-body');
    expect(collapse).toHaveAttribute('data-size', 'sm');
    await user.click(collapse);
    const expand = screen.getByRole('button', { name: '展开回答面板' });
    expect(expand).toHaveAttribute('title', '展开回答面板');
    expect(expand).toHaveAttribute('aria-expanded', 'false');
    expect(expand).toHaveAttribute('aria-controls', 'user-input-dock-body');
    expect(expand).toHaveFocus();

    const mobileStart = css.indexOf('@media (max-width: 560px)');
    expect(mobileStart).toBeGreaterThanOrEqual(0);
    const mobileBlock = css.slice(mobileStart);
    const touchRule = /\.head \.collapse\[data-size='sm'\] \{([^}]*)\}/.exec(mobileBlock)?.[1] ?? '';
    expect(touchRule).toContain('width: var(--touch-min)');
    expect(touchRule).toContain('height: var(--touch-min)');
    expect(touchRule).toContain('min-width: var(--touch-min)');
    expect(touchRule).toContain('min-height: var(--touch-min)');
    // 桌面规则不放大收起按钮，避免改变 1440 dock 头部布局。
    expect(css.slice(0, mobileStart)).not.toMatch(/\.head \.collapse\[data-size='sm'\]/);
  });
});

describe('UserInputDock 键盘与焦点（T-20261212-136）', () => {
  beforeEach(() => window.localStorage.clear());

  it('新问题到达自动聚焦第一个可交互元素', async () => {
    renderDock();
    await waitFor(() => expect(screen.getByRole('radio', { name: /按注册时间/ })).toHaveFocus());
    expect(screen.getByTestId('user-input-dock')).toHaveAttribute('data-hitl-autofocus', 'FOCUSED');
  });

  it('问题字段晚一帧渲染时重试并聚焦允许目标，不用收起按钮兜底', async () => {
    const onAnswer = vi.fn().mockResolvedValue(true);
    const renderProps = {
      cancelling: false, onAnswer, onStop: vi.fn(), onRetryLoad: vi.fn(), onRefreshStatus: vi.fn(),
    };
    const { rerender } = render(
      <UserInputDock snapshot={snapshot({ loadState: 'LOADING' })} {...renderProps} />,
    );
    const dock = screen.getByTestId('user-input-dock');
    const collapse = screen.getByRole('button', { name: '收起回答面板' });
    // 字段未就绪时不伪称已聚焦。
    expect(dock).toHaveAttribute('data-hitl-autofocus', 'IDLE');
    expect(collapse).not.toHaveFocus();

    rerender(<UserInputDock snapshot={snapshot()} {...renderProps} />);

    await waitFor(() => expect(screen.getByRole('radio', { name: /按注册时间/ })).toHaveFocus());
    expect(collapse).not.toHaveFocus();
    expect(dock).toHaveAttribute('data-hitl-autofocus', 'FOCUSED');
  });

  it('焦点在 composer 时新问题仍接管焦点（HITL 打断语义）', async () => {
    const onAnswer = vi.fn().mockResolvedValue(true);
    render(<>
      <textarea aria-label="composer" />
      <UserInputDock snapshot={snapshot()} cancelling={false} onAnswer={onAnswer} onStop={vi.fn()}
        onRetryLoad={vi.fn()} onRefreshStatus={vi.fn()} />
    </>);
    const composer = screen.getByLabelText('composer');
    composer.focus();
    expect(composer).toHaveFocus();

    await waitFor(() => expect(screen.getByRole('radio', { name: /按注册时间/ })).toHaveFocus());
    expect(composer).not.toHaveFocus();
  });

  it('用户在字段出现前已操作 Dock 后，不再抢焦点', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn().mockResolvedValue(true);
    const renderProps = {
      cancelling: false, onAnswer, onStop: vi.fn(), onRetryLoad: vi.fn(), onRefreshStatus: vi.fn(),
    };
    const { rerender } = render(
      <UserInputDock snapshot={snapshot({ loadState: 'LOADING' })} {...renderProps} />,
    );
    await user.click(screen.getByRole('button', { name: '停止运行' }));

    rerender(<UserInputDock snapshot={snapshot()} {...renderProps} />);
    await new Promise((resolve) => setTimeout(resolve, 80));

    expect(screen.getByRole('radio', { name: /按注册时间/ })).not.toHaveFocus();
    expect(screen.getByTestId('user-input-dock')).toHaveAttribute('data-hitl-autofocus', 'IDLE');
  });

  it('没有选项与自由文本时聚焦主按钮而不是收起按钮', async () => {
    renderDock({ options: [], allowFreeText: false });
    await waitFor(() => expect(screen.getByRole('button', { name: '提交回答' })).toHaveFocus());
    expect(screen.getByRole('button', { name: '收起回答面板' })).not.toHaveFocus();
  });

  it('停止运行会请求 composer 聚焦事件', async () => {
    const user = userEvent.setup();
    const listener = vi.fn();
    window.addEventListener(COMPOSER_FOCUS_EVENT, listener);
    renderDock();
    await user.click(screen.getByRole('button', { name: '停止运行' }));
    expect(listener).toHaveBeenCalled();
    window.removeEventListener(COMPOSER_FOCUS_EVENT, listener);
  });

  it('纯键盘完成多题：1-9 选择、Enter 前进/最后一题提交', async () => {
    const user = userEvent.setup();
    const { onAnswer } = renderDock(multiOverrides());

    await waitFor(() => expect(screen.getByRole('radio', { name: /仅官方文档/ })).toHaveFocus());
    await user.keyboard('1');
    await waitFor(() => expect(screen.getByRole('radio', { name: /仅官方文档/ })).toBeChecked());
    await user.keyboard('{Enter}');
    expect(screen.getByText('第 2 / 3 题')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('radio', { name: /Markdown/ })).toHaveFocus());

    await user.keyboard('2');
    await waitFor(() => expect(screen.getByRole('radio', { name: /HTML/ })).toHaveFocus());
    expect(screen.getByRole('radio', { name: /HTML/ })).toBeChecked();
    await user.keyboard('{Enter}');
    expect(screen.getByText('第 3 / 3 题')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /博客/ })).toHaveFocus());

    await user.keyboard('1');
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /博客/ })).toBeChecked());
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /博客/ })).toHaveFocus());
    await user.keyboard('{Enter}');

    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(undefined, undefined, [
      { questionId: 'q1', optionIds: ['official'] },
      { questionId: 'q2', optionIds: ['html'] },
      { questionId: 'q3', optionIds: ['blog'] },
    ]));
  });

  it('文本区内不劫持数字与 Enter：输入法/换行语义保持不变', async () => {
    const user = userEvent.setup();
    const { onAnswer } = renderDock();
    const textarea = screen.getByLabelText('补充说明（可选）');

    await user.click(textarea);
    await user.type(textarea, '1 第一行{Enter}第二行');
    expect(textarea).toHaveValue('1 第一行\n第二行');
    expect(screen.getByRole('radio', { name: /按注册时间/ })).not.toBeChecked();
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('Escape 在桌面收起并保留草稿，焦点回到收起按钮，展开后草稿仍在', async () => {
    const user = userEvent.setup();
    renderDock();
    const textarea = screen.getByLabelText('补充说明（可选）');
    await user.click(textarea);
    await user.type(textarea, '保留的回答');

    await user.keyboard('{Escape}');
    expect(screen.queryByLabelText('补充说明（可选）')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '展开回答面板' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: '展开回答面板' }));
    expect(screen.getByLabelText('补充说明（可选）')).toHaveValue('保留的回答');
  });

  it('tablist roving tabindex：左右方向键与 Home/End 只停在已访问题', async () => {
    const user = userEvent.setup();
    renderDock(multiOverrides());

    await user.click(screen.getByRole('radio', { name: /仅官方文档/ }));
    await user.click(screen.getByRole('button', { name: '下一题' }));
    expect(screen.getByText('第 2 / 3 题')).toBeInTheDocument();

    const tab1 = screen.getByRole('tab', { name: /^第 1 题/ });
    const tab2 = screen.getByRole('tab', { name: /^第 2 题/ });
    expect(tab1).toHaveAttribute('tabindex', '-1');
    expect(tab2).toHaveAttribute('tabindex', '0');

    await user.click(tab1);
    await waitFor(() => expect(tab1).toHaveFocus());
    await user.keyboard('{ArrowRight}');
    await waitFor(() => expect(tab2).toHaveFocus());
    expect(screen.getByText('第 2 / 3 题')).toBeInTheDocument();

    await user.keyboard('{End}');
    await waitFor(() => expect(tab2).toHaveFocus());
    await user.keyboard('{Home}');
    await waitFor(() => expect(tab1).toHaveFocus());
    expect(screen.getByText('第 1 / 3 题')).toBeInTheDocument();
  });

  it('T-20261230-517：切回 tab1 后，上一题挂起的 rAF 不得把焦点抢到 radio', async () => {
    const user = userEvent.setup();
    const frames: Array<{ id: number; callback: FrameRequestCallback }> = [];
    const cancelled = new Set<number>();
    let nextId = 1;
    const requestFrame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      const id = nextId;
      nextId += 1;
      frames.push({ id, callback });
      return id;
    });
    const cancelFrame = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      cancelled.add(id);
    });
    const flushFrames = () => {
      const pending = frames.splice(0);
      pending.forEach(({ id, callback }) => {
        if (!cancelled.has(id)) callback(Date.now());
      });
    };
    try {
      renderDock(multiOverrides());
      // 首屏自动聚焦使用 rAF，先执行它让焦点稳定在第 1 题第一个选项。
      await act(async () => { flushFrames(); });

      const radio = screen.getByRole('radio', { name: /仅官方文档/ });
      expect(radio).toHaveFocus();

      await user.click(radio);
      await user.click(screen.getByRole('button', { name: '下一题' }));
      expect(screen.getByText('第 2 / 3 题')).toBeInTheDocument();

      // 此时“下一题”的聚焦 rAF 仍挂起；用户先点 tab1 切回第 1 题。
      const tab1 = screen.getByRole('tab', { name: /^第 1 题/ });
      await user.click(tab1);
      expect(tab1).toHaveFocus();
      expect(screen.getByText('第 1 / 3 题')).toBeInTheDocument();

      // 旧 rAF 现在才执行：不得回退到 root 聚焦当前第 1 题的 radio，抢走 tab 焦点。
      await act(async () => { flushFrames(); });
      expect(tab1).toHaveFocus();
      expect(screen.getByRole('radio', { name: /仅官方文档/ })).not.toHaveFocus();
    } finally {
      requestFrame.mockRestore();
      cancelFrame.mockRestore();
    }
  });
});

const multiQuestions: UserInputQuestion[] = [
  {
    id: 'q1', header: '研究范围', question: '这次研究覆盖哪些来源？',
    options: [{ id: 'official', label: '仅官方文档' }, { id: 'market', label: '市场报告' }],
    multiSelect: false, allowOther: true,
  },
  {
    id: 'q2', header: '输出格式', question: '希望输出什么格式？',
    options: [{ id: 'md', label: 'Markdown' }, { id: 'html', label: 'HTML' }],
    multiSelect: false, allowOther: false,
  },
  {
    id: 'q3', header: '来源筛选', question: '需要包含哪些来源？',
    options: [{ id: 'blog', label: '博客' }, { id: 'news', label: '新闻' }],
    multiSelect: true, allowOther: true,
  },
];

function multiOverrides(questions: UserInputQuestion[] = multiQuestions): Partial<UserInputSnapshot> {
  return {
    questions,
    question: questions[0].question,
    options: questions[0].options,
    allowFreeText: questions[0].allowOther,
  };
}

const singleMultiQuestions: UserInputQuestion[] = [{
  id: 'q1', header: '时间范围', question: '统计近多久？',
  options: [{ id: '30d', label: '近 30 天' }, { id: '90d', label: '近 90 天' }],
  multiSelect: false, allowOther: true,
}];

describe('UserInputDock 多题逐题步进（T-20261210-88）', () => {
  beforeEach(() => window.localStorage.clear());

  it('3 题显示真实题号与 tabs；未答当前题不能前进，错误聚焦首项', async () => {
    const user = userEvent.setup();
    const { onAnswer } = renderDock(multiOverrides());

    expect(screen.getByText('第 1 / 3 题')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^第 1 题/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /^第 1 题/ })).toHaveAttribute('aria-current', 'step');
    expect(screen.getByRole('button', { name: '上一题' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: '下一题' }));
    expect(screen.getByText('第 1 / 3 题')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('请选择选项');
    await waitFor(() => expect(screen.getByRole('radio', { name: /仅官方文档/ })).toHaveFocus());
    expect(onAnswer).not.toHaveBeenCalled();

    await user.click(screen.getByRole('radio', { name: /仅官方文档/ }));
    await user.click(screen.getByRole('button', { name: '下一题' }));
    expect(screen.getByText('第 2 / 3 题')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^第 2 题/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /^第 1 题/ })).toHaveTextContent('✓');
  });

  it('3 题单选 + 多选 + 其他按题目顺序整体提交', async () => {
    const user = userEvent.setup();
    const { onAnswer } = renderDock(multiOverrides());

    await user.click(screen.getByRole('radio', { name: /仅官方文档/ }));
    await user.click(screen.getByRole('button', { name: '下一题' }));
    await user.click(screen.getByRole('radio', { name: /Markdown/ }));
    await user.click(screen.getByRole('button', { name: '下一题' }));
    await user.click(screen.getByRole('checkbox', { name: /博客/ }));
    await user.click(screen.getByRole('checkbox', { name: /新闻/ }));
    await user.type(screen.getByLabelText('其他回答（可选）'), '只看近一周');
    await user.click(screen.getByRole('button', { name: '提交全部回答' }));

    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(undefined, undefined, [
      { questionId: 'q1', optionIds: ['official'] },
      { questionId: 'q2', optionIds: ['md'] },
      { questionId: 'q3', optionIds: ['blog', 'news'], text: '只看近一周' },
    ]));
    expect(readUserInputDraft('ui_1')).toEqual({});
  });

  it('未访问题号禁用；答完当前题后下一题解锁，回改不会重新禁用已访题', async () => {
    const user = userEvent.setup();
    renderDock(multiOverrides());

    expect(screen.getByRole('tab', { name: /^第 1 题/ })).toBeEnabled();
    expect(screen.getByRole('tab', { name: /^第 2 题/ })).toBeDisabled();
    expect(screen.getByRole('tab', { name: /^第 3 题/ })).toBeDisabled();

    await user.click(screen.getByRole('radio', { name: /仅官方文档/ }));
    await user.click(screen.getByRole('button', { name: '下一题' }));
    expect(screen.getByRole('tab', { name: /^第 2 题/ })).toBeEnabled();
    expect(screen.getByRole('tab', { name: /^第 3 题/ })).toBeDisabled();
    expect(screen.getByRole('tab', { name: /^第 1 题/ })).toHaveTextContent('✓');

    // 回改第 1 题：第 2 题仍保持已访可点，不会因回看而重新禁用。
    await user.click(screen.getByRole('tab', { name: /^第 1 题/ }));
    expect(screen.getByText('第 1 / 3 题')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^第 1 题/ })).toHaveAttribute('aria-current', 'step');
    expect(screen.getByRole('tab', { name: /^第 2 题/ })).toBeEnabled();
    expect(screen.getByRole('tab', { name: /^第 3 题/ })).toBeDisabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('提交全部时跳到第一处漏答并阻止半份提交，错误题可回改', async () => {
    const user = userEvent.setup();
    const { onAnswer } = renderDock(multiOverrides());

    // 先用“其他”文本作答 q1，再到 q3；随后回改清空 q1 制造漏答。
    await user.type(screen.getByLabelText('其他回答（可选）'), '只看官方');
    await user.click(screen.getByRole('button', { name: '下一题' }));
    await user.click(screen.getByRole('radio', { name: /Markdown/ }));
    await user.click(screen.getByRole('button', { name: '下一题' }));
    await user.click(screen.getByRole('checkbox', { name: /博客/ }));
    await user.click(screen.getByRole('tab', { name: /^第 1 题/ }));
    await user.clear(screen.getByLabelText('其他回答（可选）'));
    await user.click(screen.getByRole('tab', { name: /^第 3 题/ }));
    await user.click(screen.getByRole('button', { name: '提交全部回答' }));

    expect(screen.getByText('第 1 / 3 题')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '这次研究覆盖哪些来源？' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('请选择选项');
    expect(screen.getByRole('tab', { name: /^第 1 题/ })).toBeEnabled();
    expect(onAnswer).not.toHaveBeenCalled();

    // 错误题就地修正后仍可继续。
    await user.click(screen.getByRole('radio', { name: /仅官方文档/ }));
    await user.click(screen.getByRole('button', { name: '下一题' }));
    expect(screen.getByText('第 2 / 3 题')).toBeInTheDocument();
  });

  it('刷新恢复当前步、逐题选择与其他文本草稿', async () => {
    const user = userEvent.setup();
    writeUserInputDraft('ui_1', {
      currentIndex: 2,
      answers: [
        { questionId: 'q1', optionIds: ['market'] },
        { questionId: 'q2', optionIds: ['html'] },
        { questionId: 'q3', optionIds: ['news'], text: '只看新闻' },
      ],
    });
    renderDock(multiOverrides());

    expect(screen.getByText('第 3 / 3 题')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^第 3 题/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('checkbox', { name: /新闻/ })).toBeChecked();
    expect(screen.getByLabelText('其他回答（可选）')).toHaveValue('只看新闻');

    await user.click(screen.getByRole('tab', { name: /^第 2 题/ }));
    expect(screen.getByRole('radio', { name: /HTML/ })).toBeChecked();
  });

  it('刷新保留已访范围：已访后置题可回看，未访题仍禁用', () => {
    writeUserInputDraft('ui_1', {
      currentIndex: 0,
      maxVisited: 1,
      answers: [{ questionId: 'q1', optionIds: ['official'] }],
    });
    renderDock(multiOverrides());

    expect(screen.getByText('第 1 / 3 题')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^第 1 题/ })).toBeEnabled();
    expect(screen.getByRole('tab', { name: /^第 2 题/ })).toBeEnabled();
    expect(screen.getByRole('tab', { name: /^第 3 题/ })).toBeDisabled();
  });

  it('提交中锁定输入与 tabs，停止入口保留', () => {
    renderDock({ ...multiOverrides(singleMultiQuestions), submitting: true });
    expect(screen.getByRole('button', { name: '正在继续…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '停止运行' })).toBeEnabled();
    expect(screen.getByRole('radio', { name: /近 30 天/ })).toBeDisabled();
    expect(screen.getByLabelText('其他回答（可选）')).toBeDisabled();
    expect(screen.getByTestId('user-input-dock')).toHaveAttribute('aria-busy', 'true');
  });

  it('过期多题只读，不显示题目输入与导航', () => {
    renderDock({ ...multiOverrides(), status: 'EXPIRED' });
    expect(screen.getByText('问题已过期，无法回答。可以停止该运行。')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByText('第 1 / 3 题')).not.toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '停止运行' })).toBeInTheDocument();
  });

  it('409 多题锁定输入，只提供刷新状态与停止', () => {
    const onRefreshStatus = vi.fn();
    renderDock({
      ...multiOverrides(), answerError: new AppError({ status: 409, code: 'USER_INPUT_NOT_ANSWERABLE', message: '已结束' }),
    }, { onRefreshStatus });

    expect(screen.getByRole('alert')).toHaveTextContent('请刷新后查看当前状态');
    expect(screen.queryByRole('button', { name: '提交全部回答' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '下一题' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^第 1 题/ })).toBeDisabled();
    screen.getByRole('button', { name: '刷新问题状态' }).click();
    expect(onRefreshStatus).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '停止运行' })).toBeInTheDocument();
  });

  it('1 题也按多题布局；网络失败保留输入并可重试提交', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn().mockResolvedValue(false);
    renderDock({
      ...multiOverrides(singleMultiQuestions),
      answerError: new AppError({ status: 0, code: 'NETWORK_ERROR', message: '断网' }),
    }, { onAnswer });

    expect(screen.getByText('第 1 / 1 题')).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('网络连接中断');
    await user.click(screen.getByRole('radio', { name: /近 30 天/ }));
    await user.click(screen.getByRole('button', { name: '重试提交' }));
    expect(onAnswer).toHaveBeenCalledWith(undefined, undefined, [{ questionId: 'q1', optionIds: ['30d'] }]);
  });

  it('4 题边界：题号与 tabs 完整，最后一题提供提交全部回答', async () => {
    const user = userEvent.setup();
    const four: UserInputQuestion[] = [1, 2, 3, 4].map((index) => ({
      id: `q${index}`, header: `第 ${index} 组`, question: `问题 ${index}？`,
      options: [{ id: `o${index}`, label: `选项 ${index}` }], multiSelect: false, allowOther: false,
    }));
    renderDock(multiOverrides(four));

    expect(screen.getByText('第 1 / 4 题')).toBeInTheDocument();
    expect(screen.getAllByRole('tab')).toHaveLength(4);
    expect(screen.getByRole('tab', { name: /^第 4 题/ })).toBeDisabled();
    for (let index = 0; index < 3; index += 1) {
      await user.click(screen.getByRole('radio', { name: new RegExp(`选项 ${index + 1}`) }));
      await user.click(screen.getByRole('button', { name: '下一题' }));
    }
    expect(screen.getByText('第 4 / 4 题')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^第 4 题/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: '提交全部回答' })).toBeInTheDocument();
  });
});
