import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { historySuccessReplay } from '@/mocks/runtime-fixtures';
import { RunTimeline } from './RunTimeline';

describe('RunTimeline', () => {
  it('以 sequence 排列事件并可展开详情', async () => {
    const user = userEvent.setup();
    const events = [...historySuccessReplay.events].reverse();
    render(<RunTimeline events={events.sort((a, b) => a.sequence - b.sequence)} onSelect={vi.fn()} />);
    expect(screen.getByText(/#1 · 运行开始/)).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: '展开事件详情' })[0]);
    expect(screen.getByText('evt-run-history-success-1')).toBeInTheDocument();
  });

  it('可稳定处理 150 个按 sequence 排列的事件', () => {
    const template = historySuccessReplay.events[1];
    const events = Array.from({ length: 150 }, (_, index) => ({ ...template, eventId: `load-${index + 1}`, sequence: index + 1 }));
    const { container } = render(<RunTimeline events={events} onSelect={vi.fn()} />);
    expect(container.querySelectorAll('.timeline-event')).toHaveLength(150);
  });
});
