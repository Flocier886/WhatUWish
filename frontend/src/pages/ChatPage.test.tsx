import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { App } from '@/app/App';
import { alignedSessionViewState } from './ChatPage';
import { AuthContext, type AuthContextValue } from '@/app/auth-context';
import type { CancelRunResult, ConversationSnapshot, DeleteSessionResult, RunReplay, RunSummary, RuntimeEvent, SessionPage, SessionSummary, StartRunCommand } from '@/domain/runtime/types';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import { AppError } from '@/gateways/app-error';
import { demoAgents } from '@/mocks/runtime-fixtures';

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
  sessionId: 'session-orphan', title: '孤儿运行', updatedAt: '2026-11-29T00:00:00Z', runCount: 1,
};
const orphanRun: RunSummary = {
  runId: 'run-orphan', sessionId: session.sessionId, requestId: 'request-orphan', agentId: 'research-react-agent',
  task: '服务重启后遗留的运行', status: 'RUNNING', startedAt: '2026-11-29T00:00:00Z',
};
const orphanEvents: RuntimeEvent[] = [
  { schemaVersion: 'v1', eventId: 'orphan-evt-1', sequence: 1, eventType: 'RUN_STARTED', occurredAt: '2026-11-29T00:00:00Z',
    sessionId: session.sessionId, runId: orphanRun.runId, requestId: orphanRun.requestId, agentId: orphanRun.agentId,
    payload: { status: 'RUNNING', task: orphanRun.task } },
  { schemaVersion: 'v1', eventId: 'orphan-evt-2', sequence: 2, eventType: 'LLM_RESPONSE', occurredAt: '2026-11-29T00:00:01Z',
    sessionId: session.sessionId, runId: orphanRun.runId, requestId: orphanRun.requestId, agentId: orphanRun.agentId,
    payload: { llmInvocationId: 'llm-orphan-1', text: '停止前已经产生的文本。' } },
];
const orphanReplay: RunReplay = { run: orphanRun, events: orphanEvents };

/** 模拟服务端账本仍为 RUNNING、但本进程无活跃取消令牌的孤儿 Run。 */
class OrphanSource implements RuntimeDataSource {
  readonly startRun = vi.fn(async (command: StartRunCommand): Promise<RunSummary> => ({
    runId: 'run-new', sessionId: command.sessionId, requestId: 'request-new', agentId: command.agentId,
    task: command.task, status: 'CONNECTING', startedAt: '2026-11-29T00:01:00Z',
  }));

  constructor(private readonly cancelFailure: unknown) {}

  async listSessions(): Promise<SessionPage> {
    return { sessions: [session], hasMore: false, capabilities: { sessionLifecycle: true } };
  }

  async createSession(): Promise<SessionSummary> { return session; }
  async updateSession(): Promise<SessionSummary> { return session; }
  async deleteSession(sessionId: string): Promise<DeleteSessionResult> {
    return { sessionId, deleted: true, runCount: 1, fileCount: 0, artifactCount: 0 };
  }

  async getConversation(): Promise<ConversationSnapshot> {
    return { session, replays: [orphanReplay], hasMore: false };
  }

  async listAgents() { return demoAgents; }
  async cancelRun(): Promise<CancelRunResult> { throw this.cancelFailure; }
  async subscribeRunEvents(): Promise<void> { return; }
  async listRuns(): Promise<RunSummary[]> { return [orphanRun]; }
  async getRunReplay(): Promise<RunReplay> { return orphanReplay; }
}

function renderApp(dataSource: RuntimeDataSource) {
  return render(
    <AuthContext.Provider value={authenticated}>
      <MemoryRouter initialEntries={[`/c/${session.sessionId}`]}>
        <App dataSource={dataSource} />
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}

async function openOrphanSession(source: OrphanSource) {
  renderApp(source);
  await screen.findByRole('button', { name: '停止运行' }, { timeout: 4000 });
  return userEvent.setup();
}

async function expectSessionRecovered(user: ReturnType<typeof userEvent.setup>, source: OrphanSource) {
  expect(screen.queryByRole('button', { name: '停止运行' })).not.toBeInTheDocument();
  expect(screen.queryByText(/运行进行中/)).not.toBeInTheDocument();
  const send = screen.getByRole('button', { name: '发送消息' });
  await waitFor(() => expect(send).toBeEnabled());

  await user.type(screen.getByLabelText('消息'), '继续新的任务');
  await user.click(send);
  await waitFor(() => expect(source.startRun).toHaveBeenCalledWith(
    expect.objectContaining({ sessionId: session.sessionId, task: '继续新的任务' }),
  ));
}

describe('ChatPage 会话切换对齐', () => {
  it('URL 会话与 reducer 活动会话不一致时只显示 LOADING', () => {
    expect(alignedSessionViewState('old-session', 'new-session', 'READY')).toBe('LOADING');
    expect(alignedSessionViewState('same', 'same', 'READY')).toBe('READY');
  });
});

describe('ChatPage 停止失败恢复', () => {
  beforeEach(() => {
    window.localStorage.removeItem('runtime-active-session-id');
    window.sessionStorage.removeItem('runtime-active-session-id');
  });

  it('孤儿 RUNNING + 409：停止入口消失、错误可见、可继续发送', async () => {
    const source = new OrphanSource(new AppError({
      status: 409, code: 'RUN_NOT_CANCELLABLE', message: '该运行已经结束，无需停止。',
      retryable: false, action: 'BACK', traceId: 'trace-orphan-409',
    }));
    const user = await openOrphanSession(source);

    await user.click(screen.getByRole('button', { name: '停止运行' }));
    expect(await screen.findByText(/该运行已经结束，无需停止。/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '刷新状态' })).toBeInTheDocument();

    await expectSessionRecovered(user, source);
    // 不伪造终态：Run 记录仍保持服务端返回的 RUNNING。
    expect(source.startRun).toHaveBeenCalledTimes(1);
  });

  it('网络失败：不显示“已停止”，给出原因与“重试停止”', async () => {
    class RetryCancelSource extends OrphanSource {
      cancelCalls = 0;
      override async cancelRun(): Promise<CancelRunResult> {
        this.cancelCalls += 1;
        if (this.cancelCalls === 1) {
          throw new AppError({
            status: 0, code: 'NETWORK_ERROR', message: '网络不可用，停止请求未发送。',
            retryable: true, action: 'RETRY',
          });
        }
        return { runId: orphanRun.runId, status: 'CANCELLED', accepted: true };
      }
    }
    const source = new RetryCancelSource(new Error('unused'));
    const user = await openOrphanSession(source);

    await user.click(screen.getByRole('button', { name: '停止运行' }));
    expect(await screen.findByText(/无法确认停止请求是否送达/)).toBeInTheDocument();
    expect(screen.getByText('停止请求未确认')).toBeInTheDocument();
    expect(screen.queryByText(/已停止/)).not.toBeInTheDocument();
    const retry = screen.getByRole('button', { name: '重试停止' });
    await user.click(retry);
    expect(source.cancelCalls).toBe(2);
  });

  it('孤儿 RUNNING + 404：同样解除锁死并保留内联错误', async () => {
    const source = new OrphanSource(new AppError({
      status: 404, code: 'NOT_FOUND', message: '运行不存在或已被删除。',
      retryable: false, action: 'BACK', traceId: 'trace-orphan-404',
    }));
    const user = await openOrphanSession(source);

    await user.click(screen.getByRole('button', { name: '停止运行' }));
    expect(await screen.findByText(/运行不存在或已被删除。/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '刷新状态' })).toBeInTheDocument();

    await expectSessionRecovered(user, source);
  });
});

const detailSession: SessionSummary = {
  sessionId: 'session-tool-detail', title: '工具详情会话', updatedAt: '2026-12-08T00:00:10Z', runCount: 1,
};
const detailRun: RunSummary = {
  runId: 'run-tool-detail', sessionId: detailSession.sessionId, requestId: 'request-tool-detail',
  agentId: 'research-react-agent', task: '读取并汇总报告', status: 'COMPLETED',
  startedAt: '2026-12-08T00:00:00Z', finishedAt: '2026-12-08T00:00:10Z', summary: '报告已读取。', isHistorical: true,
};
const detailEvents: RuntimeEvent[] = [
  { schemaVersion: 'v1', eventId: 'detail-evt-1', sequence: 1, eventType: 'RUN_STARTED', occurredAt: '2026-12-08T00:00:00Z',
    sessionId: detailSession.sessionId, runId: detailRun.runId, requestId: detailRun.requestId, agentId: detailRun.agentId,
    payload: { status: 'RUNNING', task: detailRun.task } },
  { schemaVersion: 'v1', eventId: 'detail-evt-2', sequence: 2, eventType: 'TOOL_STARTED', occurredAt: '2026-12-08T00:00:01Z',
    sessionId: detailSession.sessionId, runId: detailRun.runId, requestId: detailRun.requestId, agentId: detailRun.agentId,
    payload: { toolInvocationId: 'tool-detail-1', toolName: 'workspace_read', status: 'RUNNING', stepNo: 1, argumentsSummary: '读取 outputs/report.md' } },
  { schemaVersion: 'v1', eventId: 'detail-evt-3', sequence: 3, eventType: 'TOOL_RESULT', occurredAt: '2026-12-08T00:00:02Z',
    sessionId: detailSession.sessionId, runId: detailRun.runId, requestId: detailRun.requestId, agentId: detailRun.agentId,
    payload: { toolInvocationId: 'tool-detail-1', toolName: 'workspace_read', status: 'SUCCEEDED', stepNo: 1,
      argumentsSummary: '读取 outputs/report.md', resultSummary: '读取 2 行', observation: 'OBSERVATION_SECRET',
      toolResult: JSON.stringify({ path: 'outputs/report.md', startLine: 1, endLine: 2, content: '# 标题\n正文' }) } },
  { schemaVersion: 'v1', eventId: 'detail-evt-4', sequence: 4, eventType: 'LLM_RESPONSE', occurredAt: '2026-12-08T00:00:03Z',
    sessionId: detailSession.sessionId, runId: detailRun.runId, requestId: detailRun.requestId, agentId: detailRun.agentId,
    payload: { llmInvocationId: 'llm-detail-final', stepNo: 2, toolCallCount: 0, scene: 'summary', text: '报告已读取。' } },
  { schemaVersion: 'v1', eventId: 'detail-evt-5', sequence: 5, eventType: 'RUN_COMPLETED', occurredAt: '2026-12-08T00:00:10Z',
    sessionId: detailSession.sessionId, runId: detailRun.runId, requestId: detailRun.requestId, agentId: detailRun.agentId,
    payload: { status: 'COMPLETED', summary: '报告已读取。' } },
];
const detailReplay: RunReplay = { run: detailRun, events: detailEvents };

class ToolDetailSource implements RuntimeDataSource {
  async listSessions(): Promise<SessionPage> {
    return { sessions: [detailSession], hasMore: false, capabilities: { sessionLifecycle: true } };
  }
  async createSession(): Promise<SessionSummary> { return detailSession; }
  async updateSession(): Promise<SessionSummary> { return detailSession; }
  async deleteSession(sessionId: string): Promise<DeleteSessionResult> {
    return { sessionId, deleted: true, runCount: 1, fileCount: 0, artifactCount: 0 };
  }
  async getConversation(): Promise<ConversationSnapshot> { return { session: detailSession, replays: [detailReplay], hasMore: false }; }
  async listAgents() { return demoAgents; }
  async startRun(command: StartRunCommand): Promise<RunSummary> {
    return { ...detailRun, sessionId: command.sessionId, task: command.task };
  }
  async cancelRun(runId: string): Promise<CancelRunResult> { return { runId, status: 'CANCELLED', accepted: true }; }
  async subscribeRunEvents(): Promise<void> { return; }
  async listRuns(): Promise<RunSummary[]> { return [detailRun]; }
  async getRunReplay(): Promise<RunReplay> { return detailReplay; }
}

function renderDetailApp() {
  return render(
    <AuthContext.Provider value={authenticated}>
      <MemoryRouter initialEntries={[`/c/${detailSession.sessionId}`]}>
        <App dataSource={new ToolDetailSource()} />
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}

/** T-20261210-86：仅验证 ChatPage 把 inject 回调接到 Composer；模式映射由 Composer 覆盖。 */
class InjectSource extends OrphanSource {
  readonly injectRun = vi.fn(async (runId: string, text: string) => ({ accepted: true, mode: 'queued' as const, runId, message: text }));
}

describe('ChatPage 运行中加入指导（T-20261210-86）', () => {
  beforeEach(() => {
    window.localStorage.removeItem('runtime-active-session-id');
    window.sessionStorage.removeItem('runtime-active-session-id');
  });

  it('运行中且有文字才显示加入指导；点击后清空输入并显示提示', async () => {
    const source = new InjectSource(new Error('unused'));
    const user = await openOrphanSession(source);
    expect(screen.queryByRole('button', { name: '加入指导' })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('消息'), '先查官方文档');
    await user.click(screen.getByRole('button', { name: '加入指导' }));

    await waitFor(() => expect(source.injectRun).toHaveBeenCalledWith(orphanRun.runId, '先查官方文档'));
    expect(screen.getByLabelText('消息')).toHaveValue('');
    expect(await screen.findByText('指导已加入，将在下一步生效。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '停止运行' })).toBeInTheDocument();
  });
});

describe('T-33 唯一 host 过程 tab', () => {
  it('点击工具行打开唯一 host 过程 tab，关闭后移除并把焦点还给触发行', async () => {
    const user = userEvent.setup();
    renderDetailApp();
    await screen.findByText('读取并汇总报告');
    await user.click(await screen.findByRole('button', { name: /展开运行过程/ }));
    const row = screen.getByTestId('tool-step-tool-detail-1');
    await user.click(row);
    const dialog = await screen.findByRole('dialog');
    // 检查器是 T-109 的懒边界：等 RuntimeWorkspace chunk 到达后再断言内容。
    await waitFor(() => expect(dialog).toHaveTextContent('report.md'));
    expect(dialog).not.toHaveTextContent('outputs/');
    expect(dialog).toHaveTextContent('# 标题');
    expect(dialog).toHaveTextContent('已完成');
    expect(dialog).not.toHaveTextContent('OBSERVATION_SECRET');
    expect(screen.getByRole('tab', { name: /过程/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByTestId('tool-detail-dock')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '关闭运行详情' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(row).toHaveFocus());
  });

  it('host 在窄屏使用全屏 sheet 语义，带 aria-modal 与三项固定 tab', async () => {
    const original = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        matches: query.includes('max-width: 1040px'), media: query, onchange: null,
        addEventListener: () => undefined, removeEventListener: () => undefined,
        addListener: () => undefined, removeListener: () => undefined,
        dispatchEvent: () => false,
      }),
    });
    try {
      const user = userEvent.setup();
      renderDetailApp();
      await screen.findByText('读取并汇总报告');
      await user.click(await screen.findByRole('button', { name: /展开运行过程/ }));
      await user.click(screen.getByTestId('tool-step-tool-detail-1'));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveAttribute('aria-modal', 'true');
      await waitFor(() => expect(dialog).toHaveTextContent('# 标题'));
      expect(screen.getByRole('tab', { name: /过程/ })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /产物/ })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /文件/ })).toBeInTheDocument();
      expect(screen.queryByRole('tab', { name: /概览/ })).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: '关闭运行详情' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    } finally {
      Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: original });
    }
  });
});
