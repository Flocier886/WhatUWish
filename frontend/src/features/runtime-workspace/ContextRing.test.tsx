import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { ContextUsage } from '@/domain/runtime/types';
import { ContextRing } from './ContextRing';

const CIRC = 2 * Math.PI * 9;

function usage(overrides: Partial<ContextUsage> = {}): ContextUsage {
  return {
    promptTokens: 750, completionTokens: 50, maxTokens: 1000, used: 750,
    source: 'measured', cacheStatus: 'REPORTED', ...overrides,
  };
}

describe('ContextRing', () => {
  it('有 used 与 maxTokens 时显示百分比环，aria-label 给出精确用量', () => {
    const { container } = render(<ContextRing usage={usage()} variant="detail" />);
    expect(screen.getByText('75%')).toBeInTheDocument();
    expect(screen.getByTestId('context-ring')).toHaveAttribute('aria-label',
      '上下文已用 750 / 1,000 tokens，75%；缓存：等待汇总');
    expect(container.querySelector('svg')).not.toBeNull();
    expect(screen.queryByTestId('context-bar')).not.toBeInTheDocument();
  });

  it.each([
    [0, '0%'], [1, '<1%'], [9_999, '<1%'], [10_000, '1%'],
    [990_000, '99%'], [999_999, '>99%'], [1_000_000, '100%'],
  ] as const)('百万窗口已用 %i 时显示 %s，弧长仍按实测值', (used, label) => {
    render(<ContextRing usage={usage({ used, promptTokens: used, maxTokens: 1_000_000 })} variant="detail" />);
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain(`，${label}`);
    const arc = screen.getByTestId('context-ring-progress').getAttribute('stroke-dasharray');
    expect(parseFloat(arc ?? '')).toBeCloseTo(CIRC * used / 1_000_000, 9);
  });

  it('T-404：有比例时画 22×22 蓝环进度弧而不是水平进度条', () => {
    render(<ContextRing usage={usage()} variant="detail" />);
    const progress = screen.getByTestId('context-ring-progress');
    const dash = Number(progress.getAttribute('stroke-dasharray')?.split(' ')[0]);
    expect(dash).toBeCloseTo(CIRC * 0.75, 3);
    expect(progress).toHaveAttribute('transform', 'rotate(-90 11 11)');
    expect(progress).toHaveAttribute('r', '9');
    expect(progress).toHaveAttribute('stroke-width', '3');
    expect(progress).toHaveAttribute('stroke-linecap', 'round');
  });

  it('T-404：danger 比例保留现有危险色语气并暴露 data-tone', () => {
    render(<ContextRing usage={usage({ used: 950, promptTokens: 950 })} />);
    expect(screen.getByTestId('context-ring')).toHaveAttribute('data-tone', 'danger');
  });

  it('maxTokens 为 null 时不画百分比，显示蓝环轮廓与已用 tokens 且不画进度弧', () => {
    const { container } = render(<ContextRing usage={usage({ maxTokens: null, used: 6400, promptTokens: 6400 })} variant="detail" />);
    const ring = screen.getByTestId('context-ring');
    expect(ring).toHaveTextContent('6.4k tokens');
    expect(ring).toHaveTextContent('未提供窗口上限');
    expect(ring).not.toHaveTextContent('窗口未配置');
    expect(ring.textContent).not.toContain('%');
    expect(ring.getAttribute('aria-label')).not.toContain('%');
    expect(container.querySelector('svg')).not.toBeNull();
    expect(screen.getByTestId('context-ring-outline')).toBeInTheDocument();
    expect(screen.queryByTestId('context-ring-progress')).not.toBeInTheDocument();
    expect(screen.queryByTestId('context-bar')).not.toBeInTheDocument();
  });

  it('没有任何实测时显示等待用量，不画 0% 进度', () => {
    const { container } = render(<ContextRing usage={null} variant="detail" />);
    const ring = screen.getByTestId('context-ring');
    expect(ring).toHaveTextContent('等待用量');
    expect(ring.textContent).not.toContain('0%');
    expect(container.querySelector('svg')).not.toBeNull();
    expect(screen.queryByTestId('context-ring-progress')).not.toBeInTheDocument();
  });

  it('缓存 NOT_SUPPORTED 时写网关未提供，不换算命中率', () => {
    render(<ContextRing usage={usage({ cacheStatus: 'NOT_SUPPORTED' })} variant="detail" />);
    expect(screen.getByText('缓存：网关未提供')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('命中率');
  });

  it('compact 只显示小巧圆环，悬停展开已用/上限/百分比/缓存明细', async () => {
    const user = userEvent.setup();
    const { container } = render(<ContextRing usage={usage()} cachedPromptTokens={0} />);
    const ring = screen.getByTestId('context-ring');
    expect(container.querySelector('svg')).not.toBeNull();
    expect(screen.queryByTestId('context-bar')).not.toBeInTheDocument();
    expect(screen.queryByTestId('context-ring-panel')).not.toBeInTheDocument();

    await user.hover(ring);
    const panel = screen.getByTestId('context-ring-panel');
    expect(panel).toHaveTextContent('75%');
    expect(panel).toHaveTextContent('已用 750 / 1,000 tokens');
    expect(panel).toHaveTextContent('缓存：0 tokens');
    expect(ring).toHaveAttribute('aria-expanded', 'true');

    await user.unhover(ring);
    expect(screen.queryByTestId('context-ring-panel')).not.toBeInTheDocument();
  });

  it('compact 聚焦与点击可展开明细，Escape 收起', async () => {
    const user = userEvent.setup();
    render(<ContextRing usage={usage({ maxTokens: null, used: 6400, promptTokens: 6400 })} />);
    await user.tab();
    const ring = screen.getByTestId('context-ring');
    expect(ring).toHaveFocus();
    expect(screen.getByTestId('context-ring-panel')).toHaveTextContent('6.4k tokens');
    expect(screen.getByTestId('context-ring-panel')).toHaveTextContent('未提供窗口上限');

    await user.keyboard('{Escape}');
    expect(ring).toHaveFocus();
    expect(screen.queryByTestId('context-ring-panel')).not.toBeInTheDocument();

    await user.click(ring);
    expect(screen.getByTestId('context-ring-panel')).toBeInTheDocument();
    expect(ring).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Escape}');
    expect(ring).toHaveFocus();
    expect(screen.queryByTestId('context-ring-panel')).not.toBeInTheDocument();
  });

  it('compact 无上限时只画蓝色轮廓，不显示百分比', () => {
    const { container } = render(<ContextRing usage={usage({ maxTokens: null, used: 6400, promptTokens: 6400 })} />);
    expect(screen.getByTestId('context-ring')).toHaveTextContent('6.4k tokens');
    expect(screen.getByTestId('context-ring').textContent).not.toContain('%');
    expect(container.querySelector('svg')).not.toBeNull();
    expect(screen.getByTestId('context-ring-outline')).toBeInTheDocument();
    expect(screen.queryByTestId('context-ring-progress')).not.toBeInTheDocument();
  });

  it('compact 无实测时不画占位进度弧，显示等待用量而非 0%', () => {
    const { container } = render(<ContextRing usage={null} />);
    expect(container.querySelector('svg')).not.toBeNull();
    expect(screen.getByTestId('context-ring-outline')).toBeInTheDocument();
    expect(screen.queryByTestId('context-ring-progress')).not.toBeInTheDocument();
    expect(screen.getByTestId('context-ring')).toHaveTextContent('等待用量');
    expect(screen.getByTestId('context-ring').textContent).not.toContain('0%');
  });

  it('compact 也如实显示 REPORTED 缓存数字（0 不退化成已上报）', () => {
    render(<ContextRing usage={usage({ cacheStatus: 'REPORTED' })} cachedPromptTokens={0} />);
    expect(screen.getByTestId('context-ring')).toHaveTextContent('0 tokens');
    expect(screen.getByTestId('context-ring')).toHaveAttribute('aria-label', expect.stringContaining('缓存：0 tokens'));
    expect(document.body.textContent).not.toMatch(/命中率|命中/);
  });

  it('P3：终态无实测时不显示等待用量，REPORTED 缺缓存计数时不显示等待汇总', () => {
    const { rerender } = render(<ContextRing usage={null} variant="detail" settled />);
    const ring = screen.getByTestId('context-ring');
    expect(ring).toHaveTextContent('未提供用量');
    expect(ring).not.toHaveTextContent('等待用量');
    expect(ring.textContent).not.toContain('0%');

    rerender(<ContextRing usage={usage({ cacheStatus: 'REPORTED' })} variant="detail" settled />);
    const settledRing = screen.getByTestId('context-ring');
    expect(settledRing).not.toHaveTextContent('等待汇总');
    expect(settledRing).not.toHaveTextContent('缓存：');
  });
});
