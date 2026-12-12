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
    await user.click(screen.getByTestId('tool-step-tool-lazy-1'));

    expect(await screen.findByTestId('lazy-workspace')).toBeInTheDocument();
    await waitFor(() => expect(loads.count).toBe(1));
  }, 15_000);
});
