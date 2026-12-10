import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/gateways/app-error';
import {
  readUserInputDraft, requestUserInputDockFocus, writeUserInputDraft, type UserInputSnapshot,
} from './user-input';
import { UserInputDock } from './UserInputDock';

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
  onAnswer?: (optionId: string | undefined, text: string | undefined) => Promise<boolean>;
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
});
