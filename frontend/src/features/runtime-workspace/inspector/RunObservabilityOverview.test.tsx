import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { RunSummary } from '@/domain/runtime/types';
import { RunObservabilityOverview } from './RunObservabilityOverview';

function run(overrides: Partial<RunSummary> = {}): RunSummary {
  return {
    runId: 'run-1', sessionId: 's-1', requestId: 'req-1', agentId: 'agent', task: '任务',
    status: 'COMPLETED', ...overrides,
  };
}

describe('RunObservabilityOverview', () => {
  it('运行中无实测时只显示等待用量', () => {
    render(<RunObservabilityOverview run={run({ status: 'RUNNING', isHistorical: false })} />);
    const overview = screen.getByRole('region', { name: '运行用量' });
    expect(overview).toHaveTextContent('等待用量');
    expect(overview.textContent).not.toContain('0%');
  });

  it('P3：已停止且无任何用量数据时不再显示等待用量', () => {
    const { container } = render(<RunObservabilityOverview run={run({ status: 'CANCELLED', isHistorical: false })} />);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByText('等待用量')).not.toBeInTheDocument();
  });

  it('P3：已结束的 Run 上报了缓存状态但缺计数时，不常驻等待汇总', () => {
    render(<RunObservabilityOverview run={run({
      status: 'FAILED', isHistorical: false,
      contextUsage: {
        promptTokens: 23918, completionTokens: 5, maxTokens: null, used: 23918,
        source: 'measured', cacheStatus: 'REPORTED',
      },
      tokenSummary: {
        promptTokens: 23918, completionTokens: 5, totalTokens: 23923, cachedPromptTokens: null,
        invocationCount: 1, failedInvocationCount: 1,
      },
    })} />);
    const overview = screen.getByRole('region', { name: '运行用量' });
    expect(overview).toHaveTextContent('23.9k tokens');
    expect(overview).not.toHaveTextContent('等待汇总');
    expect(overview).not.toHaveTextContent('窗口未配置');
  });
});
