import { createRef } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { SessionSummary } from '@/domain/runtime/types';
import { HomeSessionContinuation, type HomeContinuationView } from './HomeSessionContinuation';

const target: SessionSummary = {
  sessionId: 's-1', title: '季度增长复盘与下季度行动项',
  updatedAt: '2026-12-14T06:20:00Z', runCount: 3,
};

function renderContinuation(view: HomeContinuationView, overrides: {
  attachmentCount?: number;
  onActivate?: ReturnType<typeof vi.fn>;
  onRetry?: ReturnType<typeof vi.fn>;
  onRelogin?: ReturnType<typeof vi.fn>;
  onClearAttachments?: ReturnType<typeof vi.fn>;
} = {}) {
  const entryRef = createRef<HTMLButtonElement>();
  const onActivate = overrides.onActivate ?? vi.fn();
  const onRetry = overrides.onRetry ?? vi.fn();
  const onRelogin = overrides.onRelogin ?? vi.fn();
  const onClearAttachments = overrides.onClearAttachments ?? vi.fn();
  render(<HomeSessionContinuation
    view={view}
    attachmentCount={overrides.attachmentCount ?? 0}
    onActivate={onActivate}
    onRetry={onRetry}
    onRelogin={onRelogin}
    onClearAttachments={onClearAttachments}
    entryRef={entryRef}
  />);
  return { entryRef, onActivate, onRetry, onRelogin, onClearAttachments };
}

describe('HomeSessionContinuation', () => {
  it('无历史/隐藏时不渲染任何入口或文案', () => {
    renderContinuation({ status: 'hidden' });
    expect(screen.queryByTestId('home-session-continuation')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('载入态使用 skeleton + role=status，不显示旧入口', () => {
    renderContinuation({ status: 'loading' });
    expect(screen.getByTestId('home-session-continuation-loading')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('正在读取上次会话…');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('接口失败：行内 alert + 重试，不显示入口', async () => {
    const user = userEvent.setup();
    const { onRetry } = renderContinuation({ status: 'error' });
    expect(screen.getByRole('alert')).toHaveTextContent('上次会话暂时没读出来');
    expect(screen.getByRole('alert')).toHaveTextContent('网络或服务暂时不可用；你仍然可以在下方开始新任务。');
    expect(screen.queryByTestId('home-session-continuation')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重试' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('无权限：提示重新登录且不显示入口', async () => {
    const user = userEvent.setup();
    const { onRelogin } = renderContinuation({ status: 'forbidden' });
    expect(screen.getByRole('alert')).toHaveTextContent('当前账号无法读取上次会话');
    expect(screen.getByRole('alert')).toHaveTextContent('请重新登录');
    expect(screen.queryByTestId('home-session-continuation')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重新登录' }));
    expect(onRelogin).toHaveBeenCalledTimes(1);
  });

  it('正常终态：整行一个按钮，可见标题/元信息/动作组成可访问名，无额外 aria-label', async () => {
    const user = userEvent.setup();
    const { onActivate } = renderContinuation({
      status: 'ready', session: target, offline: false,
    });
    const entry = screen.getByTestId('home-session-continuation');
    expect(entry).toHaveAccessibleName(/季度增长复盘与下季度行动项.*上次会话 · 3 次运行.*继续对话/);
    expect(entry).not.toHaveAttribute('aria-label');
    expect(entry).toHaveAttribute('title', target.title);
    await user.click(entry);
    expect(onActivate).toHaveBeenCalledWith('s-1', undefined);
  });

  it('运行中/等待回答动作与状态来自活动 Run；离线只改元信息', () => {
    const view: HomeContinuationView = {
      status: 'ready', session: target, activity: { kind: 'running', runId: 'run-1' }, offline: false,
    };
    const { unmount } = render(<HomeSessionContinuation
      view={view} attachmentCount={0} onActivate={vi.fn()} onRetry={vi.fn()} onRelogin={vi.fn()}
      onClearAttachments={vi.fn()} entryRef={createRef<HTMLButtonElement>()}
    />);
    const running = screen.getByTestId('home-session-continuation');
    expect(running).toHaveTextContent('上次会话正在运行');
    expect(running).toHaveTextContent('查看进度');
    unmount();

    render(<HomeSessionContinuation
      view={{ ...view, activity: { kind: 'waiting', runId: 'run-2' }, offline: true }}
      attachmentCount={0} onActivate={vi.fn()} onRetry={vi.fn()} onRelogin={vi.fn()}
      onClearAttachments={vi.fn()} entryRef={createRef<HTMLButtonElement>()}
    />);
    const waiting = screen.getByTestId('home-session-continuation');
    // 等待状态优先于离线：状态是回答动作，离线信息不覆盖它。
    expect(waiting).toHaveTextContent('上次会话在等你回答');
    expect(waiting).toHaveTextContent('去回答');
  });

  it('离线有缓存：入口保留并显示“离线”，不伪造可发送状态', () => {
    renderContinuation({ status: 'ready', session: target, offline: true });
    const entry = screen.getByTestId('home-session-continuation');
    expect(entry).toHaveTextContent('离线 · 3 次运行');
    expect(entry).toHaveTextContent('继续对话');
  });

  it('有未发送附件：先显示行内确认，默认焦点取消；Esc 取消且保留附件与入口焦点', async () => {
    const user = userEvent.setup();
    const { onActivate, onClearAttachments, entryRef } = renderContinuation(
      { status: 'ready', session: target, offline: false },
      { attachmentCount: 2 },
    );

    await user.click(screen.getByTestId('home-session-continuation'));
    expect(screen.getByTestId('home-session-continuation-confirm')).toHaveAttribute('role', 'alert');
    expect(screen.getByRole('alert')).toHaveTextContent('继续上次会话会清空当前未发送的附件');
    expect(screen.getByRole('alert')).toHaveTextContent('还有 2 个附件没有发送');
    expect(screen.queryByTestId('home-session-continuation')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: '取消' })).toHaveFocus());

    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('home-session-continuation-confirm')).not.toBeInTheDocument();
    expect(screen.getByTestId('home-session-continuation')).toBeInTheDocument();
    await waitFor(() => expect(entryRef.current).toHaveFocus());
    expect(onActivate).not.toHaveBeenCalled();
    expect(onClearAttachments).not.toHaveBeenCalled();
  });

  it('附件确认“继续”：先清空附件再进入会话', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    const onClearAttachments = vi.fn(() => calls.push('clear'));
    const onActivate = vi.fn(() => calls.push('activate'));
    renderContinuation(
      { status: 'ready', session: target, offline: false },
      { attachmentCount: 1, onClearAttachments, onActivate },
    );

    await user.click(screen.getByTestId('home-session-continuation'));
    await user.click(screen.getByRole('button', { name: '继续' }));

    expect(calls).toEqual(['clear', 'activate']);
    expect(onActivate).toHaveBeenCalledWith('s-1', undefined);
  });

  it('无附件时点击直接进入，不出现确认条', async () => {
    const user = userEvent.setup();
    const { onActivate } = renderContinuation({ status: 'ready', session: target, offline: false });
    await user.click(screen.getByTestId('home-session-continuation'));
    expect(screen.queryByTestId('home-session-continuation-confirm')).not.toBeInTheDocument();
    expect(onActivate).toHaveBeenCalledWith('s-1', undefined);
  });
});
