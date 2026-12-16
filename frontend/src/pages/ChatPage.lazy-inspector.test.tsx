import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { App } from '@/app/App';
import { AuthContext, type AuthContextValue } from '@/app/auth-context';
import type {
  CancelRunResult, ConversationSnapshot, DeleteSessionResult, RunReplay, RunSummary,
  RuntimeEvent, SessionPage, SessionSummary, StartRunCommand,
} from '@/domain/runtime/types';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import { demoAgents } from '@/mocks/runtime-fixtures';

const loads = vi.hoisted(() => ({ count: 0 }));

vi.mock('@/features/runtime-workspace/RuntimeWorkspace', () => {
  loads.count += 1;
  return { RuntimeWorkspace: () => <div data-testid="lazy-workspace">运行详情已加载</div> };
});

const noop = async () => undefined;
const authenticated: AuthContextValue = {
  status: 'authenticated',
  account: { userId: 'u-1', loginName: 'alice', nickname: 'Alice', role: 'USER' },
  accessToken: 'access-test',
  login: noop,
  register: noop,
  logout: noop,
  logoutAll: noop,
  changePassword: noop,
};

const session: SessionSummary = {
  sessionId: 'session-lazy-inspector', title: '检查器懒加载', updatedAt: '2026-12-11T00:00:10Z', runCount: 1,
};
const run: RunSummary = {
  runId: 'run-lazy-inspector', sessionId: session.sessionId, requestId: 'request-lazy-inspector',
  agentId: 'research-react-agent', task: '读取并汇总报告', status: 'COMPLETED',
  startedAt: '2026-12-11T00:00:00Z', finishedAt: '2026-12-11T00:00:10Z', summary: '报告已读取。', isHistorical: true,
};
const events: RuntimeEvent[] = [
  { schemaVersion: 'v1', eventId: 'lazy-evt-1', sequence: 1, eventType: 'RUN_STARTED', occurredAt: '2026-12-11T00:00:00Z',
    sessionId: session.sessionId, runId: run.runId, requestId: run.requestId, agentId: run.agentId,
    payload: { status: 'RUNNING', task: run.task } },
  { schemaVersion: 'v1', eventId: 'lazy-evt-2', sequence: 2, eventType: 'TOOL_STARTED', occurredAt: '2026-12-11T00:00:01Z',
    sessionId: session.sessionId, runId: run.runId, requestId: run.requestId, agentId: run.agentId,
    payload: { toolInvocationId: 'tool-lazy-1', toolName: 'workspace_read', status: 'RUNNING', stepNo: 1, argumentsSummary: '读取 outputs/report.md' } },
  { schemaVersion: 'v1', eventId: 'lazy-evt-3', sequence: 3, eventType: 'TOOL_RESULT', occurredAt: '2026-12-11T00:00:02Z',
    sessionId: session.sessionId, runId: run.runId, requestId: run.requestId, agentId: run.agentId,
    payload: { toolInvocationId: 'tool-lazy-1', toolName: 'workspace_read', status: 'SUCCEEDED', stepNo: 1,
      argumentsSummary: '读取 outputs/report.md', resultSummary: '读取 2 行', observation: 'OBSERVATION_SECRET',
      toolResult: JSON.stringify({ path: 'outputs/report.md', startLine: 1, endLine: 2, content: '# 标题\n正文' }) } },
  { schemaVersion: 'v1', eventId: 'lazy-evt-4', sequence: 4, eventType: 'RUN_COMPLETED', occurredAt: '2026-12-11T00:00:10Z',
    sessionId: session.sessionId, runId: run.runId, requestId: run.requestId, agentId: run.agentId,
    payload: { status: 'COMPLETED', summary: '报告已读取。' } },
];
const replay: RunReplay = { run, events };

// T-20261214-183：进行中的普通 Run，用于验证 ≤900 不自动打开检查器、≥901 保持自动打开。
const liveRun: RunSummary = {
  ...run, status: 'RUNNING', finishedAt: undefined, summary: undefined, isHistorical: false,
};
const liveReplay: RunReplay = { run: liveRun, events: [events[0]] };

/** 用 min-width/max-width 查询模拟 390/1440；其它查询按不匹配处理。 */
function setViewportWidth(width: number) {
  const original = window.matchMedia;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => {
      const min = query.match(/min-width:\s*(\d+)px/);
      const max = query.match(/max-width:\s*(\d+)px/);
      const matches = min ? width >= Number(min[1]) : max ? width <= Number(max[1]) : false;
      return {
        matches, media: query, onchange: null,
        addEventListener: () => undefined, removeEventListener: () => undefined,
        addListener: () => undefined, removeListener: () => undefined,
        dispatchEvent: () => false,
      };
    },
  });
  return () => Object.defineProperty(window, 'matchMedia', {
    configurable: true, writable: true, value: original,
  });
}

class LazyInspectorSource implements RuntimeDataSource {
  async listSessions(): Promise<SessionPage> {
    return { sessions: [session], hasMore: false, capabilities: { sessionLifecycle: true } };
  }
  async createSession(): Promise<SessionSummary> { return session; }
  async updateSession(): Promise<SessionSummary> { return session; }
  async deleteSession(sessionId: string): Promise<DeleteSessionResult> {
    return { sessionId, deleted: true, runCount: 1, fileCount: 0, artifactCount: 0 };
  }
  async getConversation(): Promise<ConversationSnapshot> { return { session, replays: [replay], hasMore: false }; }
  async listAgents() { return demoAgents; }
  async startRun(command: StartRunCommand): Promise<RunSummary> {
    return { ...run, sessionId: command.sessionId, task: command.task };
  }
  async cancelRun(runId: string): Promise<CancelRunResult> { return { runId, status: 'CANCELLED', accepted: true }; }
  async revertRun(runId: string) { return { revertedRunIds: [runId], count: 1 }; }
  async subscribeRunEvents(): Promise<void> { return; }
  async listRuns(): Promise<RunSummary[]> { return [run]; }
  async getRunReplay(): Promise<RunReplay> { return replay; }
}

/** T-20261214-183：会话里有一个仍在运行的普通 Run。 */
class LiveInspectorSource extends LazyInspectorSource {
  override async getConversation(): Promise<ConversationSnapshot> {
    return { session, replays: [liveReplay], hasMore: false };
  }
  override async listRuns(): Promise<RunSummary[]> { return [liveRun]; }
  override async getRunReplay(): Promise<RunReplay> { return liveReplay; }
}

describe('ChatPage 检查器懒装载', () => {
  beforeEach(() => {
    window.localStorage.removeItem('runtime-active-session-id');
    window.sessionStorage.removeItem('runtime-active-session-id');
  });

  // 懒 chunk 首次转换在并行负载下可能超过默认 5s，单独放宽该用例的 per-test 超时。
  it('未打开检查器时不加载 RuntimeWorkspace；打开后才加载', async () => {
    const user = userEvent.setup();
    render(
      <AuthContext.Provider value={authenticated}>
        <MemoryRouter initialEntries={[`/c/${session.sessionId}`]}>
          <App dataSource={new LazyInspectorSource()} />
        </MemoryRouter>
      </AuthContext.Provider>,
    );

    await screen.findByText('读取并汇总报告');
    expect(screen.queryByTestId('lazy-workspace')).not.toBeInTheDocument();
    expect(loads.count).toBe(0);

    await user.click(await screen.findByRole('button', { name: /展开运行过程/ }));
    const row = screen.getByTestId('tool-step-tool-lazy-1');
    await user.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByTestId('lazy-workspace')).not.toBeInTheDocument();
    expect(loads.count).toBe(0);

    await user.click(screen.getByTestId('tool-inspect-tool-lazy-1'));

    expect(await screen.findByTestId('lazy-workspace')).toBeInTheDocument();
    await waitFor(() => expect(loads.count).toBe(1));
  }, 15_000);

  it('390 普通 Run 运行中不自动打开全屏检查器，composer 可聚焦；显式打开/关闭仍工作', async () => {
    const restoreViewport = setViewportWidth(390);
    try {
      const user = userEvent.setup();
      render(
        <AuthContext.Provider value={authenticated}>
          <MemoryRouter initialEntries={[`/c/${session.sessionId}`]}>
            <App dataSource={new LiveInspectorSource()} />
          </MemoryRouter>
        </AuthContext.Provider>,
      );

      // 运行中：composer 与“停止运行”可直接操作，检查器没有自动打开。
      expect(await screen.findByRole('button', { name: '停止运行' }, { timeout: 5_000 })).toBeInTheDocument();
      const input = screen.getByLabelText('消息');
      input.focus();
      expect(input).toHaveFocus();
      expect(screen.queryByTestId('lazy-workspace')).not.toBeInTheDocument();

      // 用户显式打开：允许全屏 sheet。
      await user.click(screen.getByRole('button', { name: '打开检查器' }));
      expect(await screen.findByTestId('lazy-workspace')).toBeInTheDocument();
      expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true');

      // 显式关闭（Escape，与全屏 sheet 的关闭语义一致）后检查器卸载。
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByTestId('lazy-workspace')).not.toBeInTheDocument());
    } finally {
      restoreViewport();
    }
  }, 15_000);

  it('1440 普通 Run 运行中仍自动打开右侧检查器（桌面行为不变）', async () => {
    const restoreViewport = setViewportWidth(1440);
    try {
      render(
        <AuthContext.Provider value={authenticated}>
          <MemoryRouter initialEntries={[`/c/${session.sessionId}`]}>
            <App dataSource={new LiveInspectorSource()} />
          </MemoryRouter>
        </AuthContext.Provider>,
      );

      expect(await screen.findByTestId('lazy-workspace', {}, { timeout: 5_000 })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '关闭检查器' })).toBeInTheDocument();
    } finally {
      restoreViewport();
    }
  }, 15_000);
});
