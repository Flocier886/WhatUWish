import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ConnectionStatusNotice } from './ChatPage';

describe('ConnectionStatusNotice（T-18 §4.4）', () => {
  it('RECONNECTING 显示重连原文，REPLAY_FALLBACK 显示回退原文', () => {
    const { rerender } = render(<ConnectionStatusNotice streamState="RECONNECTING" />);
    const notice = screen.getByTestId('connection-notice');
    expect(notice).toHaveAttribute('role', 'status');
    expect(notice).toHaveAttribute('aria-live', 'polite');
    expect(notice).toHaveTextContent('连接中断，正在重新连接…');

    rerender(<ConnectionStatusNotice streamState="REPLAY_FALLBACK" />);
    expect(screen.getByTestId('connection-notice'))
      .toHaveTextContent('实时连接不可用，正在通过历史回放跟踪运行。');
  });

  it('终态/HITL/IDLE/STREAMING 不残留状态条', () => {
    const { rerender } = render(<ConnectionStatusNotice streamState="RECONNECTING" />);
    for (const streamState of ['IDLE', 'STREAMING', 'CONNECTING', 'ERROR'] as const) {
      rerender(<ConnectionStatusNotice streamState={streamState} />);
      expect(screen.queryByTestId('connection-notice')).not.toBeInTheDocument();
    }
  });
});
