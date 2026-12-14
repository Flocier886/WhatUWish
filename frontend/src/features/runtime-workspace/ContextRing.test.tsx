import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ContextUsage } from '@/domain/runtime/types';
import { ContextRing } from './ContextRing';

function usage(overrides: Partial<ContextUsage> = {}): ContextUsage {
  return {
    promptTokens: 750, completionTokens: 50, maxTokens: 1000, used: 750,
    source: 'measured', cacheStatus: 'REPORTED', ...overrides,
  };
}

describe('ContextRing', () => {
  it('有 used 与 maxTokens 时显示百分比环，aria-label 给出精确用量', () => {
    render(<ContextRing usage={usage()} variant="detail" />);
    expect(screen.getByText('75%')).toBeInTheDocument();
    expect(screen.getByTestId('context-ring')).toHaveAttribute('aria-label',
      '上下文已用 750 / 1,000 tokens，75%；缓存：等待汇总');
  });

  it('maxTokens 为 null 时不画百分比，显示已用 tokens 与窗口未配置', () => {
    render(<ContextRing usage={usage({ maxTokens: null, used: 6400, promptTokens: 6400 })} variant="detail" />);
    const ring = screen.getByTestId('context-ring');
    expect(ring).toHaveTextContent('6.4k tokens');
    expect(ring).toHaveTextContent('窗口未配置');
    expect(ring.textContent).not.toContain('%');
    expect(ring.getAttribute('aria-label')).not.toContain('%');
  });

  it('没有任何实测时显示等待用量，不显示 0%', () => {
    render(<ContextRing usage={null} variant="detail" />);
    const ring = screen.getByTestId('context-ring');
    expect(ring).toHaveTextContent('等待用量');
    expect(ring.textContent).not.toContain('0%');
  });

  it('缓存 NOT_SUPPORTED 时写网关未提供，不换算命中率', () => {
    render(<ContextRing usage={usage({ cacheStatus: 'NOT_SUPPORTED' })} variant="detail" />);
    expect(screen.getByText('缓存：网关未提供')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('命中率');
  });

  it('T-178：有比例时用水平进度条而不是圆环/虚线圈', () => {
    const { container } = render(<ContextRing usage={usage()} variant="detail" />);
    expect(container.querySelector('svg')).toBeNull();
    const bar = screen.getByTestId('context-bar');
    expect(bar).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByTestId('context-bar-fill')).toHaveStyle({ width: '75%' });
  });

  it('T-178：maxTokens 为空时不画任何条/圈，只显示已用 token', () => {
    const { container } = render(<ContextRing usage={usage({ maxTokens: null, used: 6400, promptTokens: 6400 })} />);
    expect(container.querySelector('svg')).toBeNull();
    expect(screen.queryByTestId('context-bar')).not.toBeInTheDocument();
    expect(screen.getByTestId('context-ring')).toHaveTextContent('6.4k tokens');
  });

  it('T-178：无实测时不画占位图，显示等待用量而非 0%', () => {
    const { container } = render(<ContextRing usage={null} />);
    expect(container.querySelector('svg')).toBeNull();
    expect(screen.queryByTestId('context-bar')).not.toBeInTheDocument();
    expect(screen.getByTestId('context-ring')).toHaveTextContent('等待用量');
    expect(screen.getByTestId('context-ring').textContent).not.toContain('0%');
  });

  it('T-178：compact 也如实显示 REPORTED 缓存数字（0 不退化成已上报）', () => {
    render(<ContextRing usage={usage({ cacheStatus: 'REPORTED' })} cachedPromptTokens={0} />);
    expect(screen.getByTestId('context-ring')).toHaveTextContent('0 tokens');
    expect(document.body.textContent).not.toMatch(/命中率|命中/);
  });
});
