import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ConversationTurn } from './conversation-turns';
import { ConversationTurnNavigator } from './ConversationTurnNavigator';

function turns(count: number): ConversationTurn[] {
  return Array.from({ length: count }, (_, index) => ({
    key: `run-${index}`,
    runId: `run-${index}`,
    userPreview: `第 ${index + 1} 轮任务`,
    startedAt: '2026-07-23T02:00:05.000Z',
    timeLabel: `07-23 10:${String(index).padStart(2, '0')}`,
    status: index === count - 1 ? 'RUNNING' : 'COMPLETED',
    statusLabel: index === count - 1 ? '运行中' : '已完成',
    isLive: index === count - 1,
  }));
}

describe('ConversationTurnNavigator', () => {
  it('不足 8 轮不显示导航入口', () => {
    render(<ConversationTurnNavigator turns={turns(7)} onJump={vi.fn()} />);
    expect(screen.queryByTestId('conversation-turn-navigator')).not.toBeInTheDocument();
  });

  it('打开后列出轮摘要、时间、状态，当前轮带 aria-current', async () => {
    const user = userEvent.setup();
    render(<ConversationTurnNavigator turns={turns(8)} activeKey="run-3" onJump={vi.fn()} />);
    const toggle = screen.getByRole('button', { name: /打开逐轮导航，共 8 轮，当前第 4 轮/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const panel = screen.getByRole('dialog', { name: '逐轮导航' });
    const items = within(panel).getAllByRole('button').filter((item) => item.dataset.turnNavItem !== undefined);
    expect(items).toHaveLength(8);
    expect(items[0]).toHaveTextContent('第 1 轮任务');
    expect(items[0]).toHaveTextContent('07-23 10:00');
    expect(items[0]).toHaveTextContent('已完成');
    expect(items[7]).toHaveTextContent('运行中');
    expect(items[3]).toHaveAttribute('aria-current', 'true');
    expect(items[3]).toHaveFocus();
  });

  it('点选轮次触发跳转并关闭面板，焦点回到入口', async () => {
    const user = userEvent.setup();
    const onJump = vi.fn();
    render(<ConversationTurnNavigator turns={turns(10)} activeKey="run-0" onJump={onJump} />);
    const toggle = screen.getByRole('button', { name: /打开逐轮导航/ });
    await user.click(toggle);
    const panel = screen.getByRole('dialog', { name: '逐轮导航' });
    await user.click(within(panel).getByRole('button', { name: /第 9 轮任务/ }));

    expect(onJump).toHaveBeenCalledWith('run-8');
    expect(screen.queryByRole('dialog', { name: '逐轮导航' })).not.toBeInTheDocument();
    expect(toggle).toHaveFocus();
  });

  it('显示助手预览；未水合显示“尚未加载”，重连标记只在该轮', async () => {
    const user = userEvent.setup();
    const base = turns(8);
    const withState: ConversationTurn[] = base.map((turn, index) => index === 0
      ? { ...turn, assistantPreview: '助手第一轮结论', hydration: 'ready' }
      : index === 1
        ? { ...turn, hydration: 'summary' }
        : index === 2
          ? { ...turn, hydration: 'error' }
          : index === 7
            ? { ...turn, hydration: 'ready', reconnecting: true, statusLabel: '运行中' }
            : { ...turn, hydration: 'ready' });
    render(<ConversationTurnNavigator turns={withState} activeKey="run-0" onJump={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: /打开逐轮导航/ }));
    const panel = screen.getByRole('dialog', { name: '逐轮导航' });
    const items = within(panel).getAllByRole('button').filter((item) => item.dataset.turnNavItem !== undefined);

    expect(items[0]).toHaveTextContent('助手第一轮结论');
    expect(items[1]).toHaveTextContent('尚未加载');
    expect(items[2]).toHaveTextContent('该回合加载失败');
    expect(items[3]).not.toHaveTextContent('尚未加载');
    expect(items[7]).toHaveTextContent('重连中');
    expect(items[7]).toHaveAttribute('data-reconnecting', 'true');
    expect(items[0]).not.toHaveAttribute('data-reconnecting');
  });

  it('Enter 激活轮次；Esc 关闭并归还焦点', async () => {
    const user = userEvent.setup();
    const onJump = vi.fn();
    render(<ConversationTurnNavigator turns={turns(8)} activeKey="run-0" onJump={onJump} />);
    const toggle = screen.getByRole('button', { name: /打开逐轮导航/ });
    await user.click(toggle);

    const panel = screen.getByRole('dialog', { name: '逐轮导航' });
    const target = within(panel).getByRole('button', { name: /第 2 轮任务/ });
    target.focus();
    await user.keyboard('{Enter}');
    expect(onJump).toHaveBeenCalledWith('run-1');

    await user.click(toggle);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: '逐轮导航' })).not.toBeInTheDocument();
    expect(toggle).toHaveFocus();
  });
});
