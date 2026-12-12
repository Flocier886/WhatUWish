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
      '上下文已用 750 / 1,000 tokens，75%；缓存：已上报');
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
});
