import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { App } from '@/app/App';
import { alignedSessionViewState } from './ChatPage';
import { AuthContext, type AuthContextValue } from '@/app/auth-context';
import type { CancelRunResult, ConversationSnapshot, DeleteSessionResult, RunReplay, RunSummary, RuntimeEvent, SessionPage, SessionSummary, StartRunCommand } from '@/domain/runtime/types';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import { AppError } from '@/gateways/app-error';
import { DemoRuntimeDataSource } from '@/mocks/DemoRuntimeDataSource';
import { demoAgents } from '@/mocks/runtime-fixtures';
import { buildPromptWithConversationSelections } from '@/features/prompt-contexts/conversationSelectionContext';
import { serializePromptContexts } from '@/features/prompt-contexts/codeCommentContext';
import { createWebElementAttachment } from '@/features/prompt-contexts/webElementContext';
import { requestContinuationFocus } from '@/features/home/resumeFocus';
import { COMPOSER_FOCUS_EVENT } from '@/features/conversation/user-input';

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
  async revertRun(runId: string) { return { revertedRunIds: [runId], count: 1 }; }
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
  // T-20261216-253：这些纵向切片驱动当前 live 会话的 supersede 操作；历史回放 Run 已隐藏三项操作，另行由 ConversationStream 测试覆盖。
  startedAt: '2026-12-08T00:00:00Z', finishedAt: '2026-12-08T00:00:10Z', summary: '报告已读取。', isHistorical: false,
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
  async revertRun(runId: string) { return { revertedRunIds: [runId], count: 1 }; }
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
  it('点击行只展开内联；点击行尾检查按钮打开唯一 host 过程 tab，关闭后移除并把焦点还给触发按钮', async () => {
    const user = userEvent.setup();
    renderDetailApp();
    await screen.findByText('读取并汇总报告');
    await user.click(await screen.findByRole('button', { name: /展开运行过程/ }));
    const row = screen.getByTestId('tool-step-tool-detail-1');
    const expandedBefore = row.getAttribute('aria-expanded');
    await user.click(row);
    expect(row).toHaveAttribute('aria-expanded', expandedBefore === 'true' ? 'false' : 'true');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    const inspect = screen.getByTestId('tool-inspect-tool-detail-1');
    await user.click(inspect);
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
    await waitFor(() => expect(inspect).toHaveFocus());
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
      const row = screen.getByTestId('tool-step-tool-detail-1');
      const expandedBefore = row.getAttribute('aria-expanded');
      await user.click(row);
      expect(row).toHaveAttribute('aria-expanded', expandedBefore === 'true' ? 'false' : 'true');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      const inspect = screen.getByTestId('tool-inspect-tool-detail-1');
      await user.click(inspect);
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveAttribute('aria-modal', 'true');
      await waitFor(() => expect(dialog).toHaveTextContent('# 标题'));
      expect(screen.getByRole('tab', { name: /过程/ })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /产物/ })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /文件/ })).toBeInTheDocument();
      expect(screen.queryByRole('tab', { name: /概览/ })).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: '关闭运行详情' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      await waitFor(() => expect(inspect).toHaveFocus());
    } finally {
      Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: original });
    }
  });
});

describe('T-20261212-148 编辑重跑失败恢复', () => {
  const supSession: SessionSummary = {
    sessionId: 'session-t148-page', title: '回合替代', updatedAt: '2026-12-12T09:05:00Z', runCount: 3,
  };
  const supRun = (runId: string, task: string, startedAt: string): RunSummary => ({
    runId, sessionId: supSession.sessionId, requestId: `request-${runId}`, agentId: 'research-react-agent',
    // T-20261216-253：本用例覆盖当前 live 会话的编辑重跑恢复；历史回放 Run 为只读（另见 ConversationStream 测试）。
    task, status: 'COMPLETED', startedAt, finishedAt: startedAt, summary: `回答 ${task}`, isHistorical: false,
  });
  const supRuns = [
    supRun('run-a', '第一轮问题', '2026-12-12T09:00:00Z'),
    supRun('run-b', '第二轮问题', '2026-12-12T09:01:00Z'),
    supRun('run-c', '第三轮问题', '2026-12-12T09:02:00Z'),
  ];
  const replayFor = (run: RunSummary): RunReplay => ({
    run,
    events: [
      { schemaVersion: 'v1', eventId: `${run.runId}-started`, sequence: 1, eventType: 'RUN_STARTED',
        occurredAt: run.startedAt!, sessionId: run.sessionId, runId: run.runId, requestId: run.requestId,
        agentId: run.agentId, payload: { status: 'RUNNING', task: run.task } },
      { schemaVersion: 'v1', eventId: `${run.runId}-completed`, sequence: 2, eventType: 'RUN_COMPLETED',
        occurredAt: run.finishedAt!, sessionId: run.sessionId, runId: run.runId, requestId: run.requestId,
        agentId: run.agentId, payload: { status: 'COMPLETED', summary: run.summary! } },
    ],
  });

  class SupersedeSource implements RuntimeDataSource {
    readonly startRun = vi.fn(async (): Promise<RunSummary> => { throw this.failure; });
    conversationCalls = 0;
    constructor(private readonly failure: unknown) {}
    async listSessions(): Promise<SessionPage> { return { sessions: [supSession], hasMore: false }; }
    async createSession(): Promise<SessionSummary> { return supSession; }
    async updateSession(): Promise<SessionSummary> { return supSession; }
    async deleteSession(sessionId: string): Promise<DeleteSessionResult> {
      return { sessionId, deleted: true, runCount: 3, fileCount: 0, artifactCount: 0 };
    }
    async getConversation(): Promise<ConversationSnapshot> {
      this.conversationCalls += 1;
      return { session: supSession, replays: supRuns.map(replayFor), hasMore: false };
    }
    async listAgents() { return demoAgents; }
    async cancelRun(runId: string): Promise<CancelRunResult> { return { runId, status: 'COMPLETED', accepted: false }; }
    async revertRun(runId: string) { return { revertedRunIds: [runId], count: 1 }; }
    async subscribeRunEvents(): Promise<void> { return; }
    async listRuns(): Promise<RunSummary[]> { return supRuns; }
    async getRunReplay(runId: string): Promise<RunReplay> {
      return replayFor(supRuns.find((run) => run.runId === runId) ?? supRuns[0]);
    }
  }

  function renderSupersede(source: SupersedeSource) {
    return render(
      <AuthContext.Provider value={authenticated}>
        <MemoryRouter initialEntries={[`/c/${supSession.sessionId}`]}>
          <App dataSource={source} />
        </MemoryRouter>
      </AuthContext.Provider>,
    );
  }

  beforeEach(() => {
    // 聊天草稿按会话写入 sessionStorage；先清空，避免上一用例保留的草稿让 textarea
    // 与消息气泡同时命中同一段文本。
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('422 缺内容：显示具体提示、保留编辑模式与草稿', async () => {
    const source = new SupersedeSource(new AppError({
      status: 422, code: 'SUPERSEDE_MESSAGE_REQUIRED', message: '编辑重跑必须提供新的消息',
      retryable: false, action: 'FIX_INPUT',
    }));
    const user = userEvent.setup();
    renderSupersede(source);
    await screen.findByText('第三轮问题', {}, { timeout: 5000 });

    await user.click(screen.getByRole('button', { name: '编辑并重跑' }));
    const input = screen.getByLabelText('消息');
    expect(input).toHaveValue('第三轮问题');
    expect(screen.getByRole('button', { name: '取消编辑并重跑模式' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '发送消息' }));
    expect(await screen.findByText('请补充要发送的内容后再重试。')).toBeInTheDocument();
    expect(input).toHaveValue('第三轮问题');
    expect(screen.getByRole('button', { name: '取消编辑并重跑模式' })).toBeInTheDocument();
    expect(source.startRun).toHaveBeenCalledWith(expect.objectContaining({
      supersedesRunId: 'run-c', supersedeMode: 'EDIT', task: '第三轮问题',
    }));
  });

  it('409 已替代：显示具体提示、退出编辑模式并重拉默认历史，草稿保留', async () => {
    const source = new SupersedeSource(new AppError({
      status: 409, code: 'RUN_ALREADY_SUPERSEDED', message: '该运行已被替代，请刷新后查看',
      retryable: false, action: 'REFRESH',
    }));
    const user = userEvent.setup();
    renderSupersede(source);
    await screen.findByText('第三轮问题', {}, { timeout: 5000 });
    await waitFor(() => expect(source.conversationCalls).toBeGreaterThanOrEqual(1));

    await user.click(screen.getByRole('button', { name: '编辑并重跑' }));
    await user.click(screen.getByRole('button', { name: '发送消息' }));

    expect(await screen.findByText('这一轮已被替代，已刷新会话。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '取消编辑并重跑模式' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('消息')).toHaveValue('第三轮问题');
    await waitFor(() => expect(source.conversationCalls).toBeGreaterThanOrEqual(2));
  });
});

describe('T-20261214-181 对话选段引用纵向切片', () => {
  function selectionRect(): DOMRect {
    return {
      x: 120, y: 120, width: 160, height: 20, top: 120, bottom: 140, left: 120, right: 280,
      toJSON: () => ({}),
    } as DOMRect;
  }

  function selectElement(element: HTMLElement) {
    const range = document.createRange();
    range.selectNodeContents(element);
    Object.defineProperty(range, 'getBoundingClientRect', { configurable: true, value: selectionRect });
    const selection = window.getSelection();
    if (!selection) throw new Error('Selection API 不可用');
    selection.removeAllRanges();
    selection.addRange(range);
    act(() => { document.dispatchEvent(new Event('selectionchange')); });
  }

  class SelectionSource extends ToolDetailSource {
    readonly startRun = vi.fn(async (command: StartRunCommand): Promise<RunSummary> => ({
      ...detailRun, runId: 'run-selection-new', requestId: 'request-selection-new',
      task: command.task, isHistorical: false,
    }));
  }

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.getSelection()?.removeAllRanges();
  });

  it('划词→引用→chip→发送尾块→成功后清空，回显只含正文与引用数量', async () => {
    const source = new SelectionSource();
    const user = userEvent.setup();
    render(
      <AuthContext.Provider value={authenticated}>
        <MemoryRouter initialEntries={[`/c/${detailSession.sessionId}`]}>
          <App dataSource={source} />
        </MemoryRouter>
      </AuthContext.Provider>,
    );

    const answer = await screen.findByTestId('final-answer', {}, { timeout: 5000 });
    // 等会话装载后的自动聚焦/滚动收敛，避免焦点变化把选区清空。
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });
    selectElement(within(answer).getByText('报告已读取。'));
    fireEvent.click(await screen.findByRole('button', { name: '引用到输入框' }));

    expect(await screen.findByText('第 1 轮 · 助手回答')).toBeInTheDocument();
    expect(screen.getByLabelText('引用的对话片段')).toBeInTheDocument();

    await user.type(screen.getByLabelText('消息'), '结合这段继续');
    await user.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(source.startRun).toHaveBeenCalledOnce());
    const command = source.startRun.mock.calls[0][0];
    expect(command.task).toContain('结合这段继续\n\n# userselect:\n```userselect\n');
    expect(command.task).toContain('"text":"报告已读取。"');
    expect(command.task).not.toContain('sourceLabel');
    expect(command).not.toHaveProperty('promptContexts');

    await waitFor(() => expect(screen.queryByLabelText('引用的对话片段')).not.toBeInTheDocument());
    // 新 Run 回显：用户正文 + 引用数量，不露序列化尾块。
    expect(await screen.findByTestId('quoted-conversation-count')).toHaveTextContent('引用 1 段对话');
    expect(document.body.textContent).not.toContain('# userselect');
  });

  /** 旧 Run 的 task 只含引用尾块（无可见正文），startRun 挂起以观察待启动气泡。 */
  function deferredSelectionSource() {
    const tail = buildPromptWithConversationSelections('', [
      { id: 'selection-r1', text: '报告已读取。', sourceLabel: '第 1 轮 · 助手回答' },
    ]);
    let settle: (run: RunSummary) => void = () => undefined;
    class DeferredSelectionSource extends SelectionSource {
      readonly startRun = vi.fn<(command: StartRunCommand) => Promise<RunSummary>>(
        () => new Promise<RunSummary>((resolve) => { settle = resolve; }),
      );
      override async getConversation(): Promise<ConversationSnapshot> {
        // REPLAY_LOADED 会从 RUN_STARTED.payload.task 恢复任务文本，事件里同步为序列化任务。
        const events = detailEvents.map((event) => event.eventType === 'RUN_STARTED'
          ? { ...event, payload: { ...event.payload, task: tail } }
          : event);
        return { session: detailSession, replays: [{ run: { ...detailRun, task: tail }, events }], hasMore: false };
      }
    }
    return {
      source: new DeferredSelectionSource(),
      resolveStart: (run: RunSummary) => settle(run),
    };
  }

  function expectNoSerializedPrompt(pending: HTMLElement) {
    expect(within(pending).getByText('引用 1 段对话')).toBeInTheDocument();
    expect(pending.textContent).not.toContain('# userselect');
    expect(pending.textContent).not.toContain('userselect');
    expect(pending.textContent).not.toContain('"text"');
    expect(pending.textContent).not.toContain('sourceLabel');
  }

  it('重新生成含引用尾块的 Run：待启动气泡显示引用数量，不渲染协议原文', async () => {
    const { source, resolveStart } = deferredSelectionSource();
    const user = userEvent.setup();
    render(
      <AuthContext.Provider value={authenticated}>
        <MemoryRouter initialEntries={[`/c/${detailSession.sessionId}`]}>
          <App dataSource={source} />
        </MemoryRouter>
      </AuthContext.Provider>,
    );

    await screen.findByTestId('final-answer', {}, { timeout: 5000 });
    await user.click(await screen.findByRole('button', { name: '重新生成' }));

    const pending = await screen.findByTestId('pending-run');
    expectNoSerializedPrompt(pending);

    await act(async () => {
      resolveStart({ ...detailRun, runId: 'run-regenerated-r1', requestId: 'request-regenerated-r1',
        task: '', status: 'RUNNING', finishedAt: undefined, summary: undefined, isHistorical: false });
    });
  });

  it('空正文+引用提交：待启动气泡不再空白，显示引用数量且不露协议原文', async () => {
    const { source, resolveStart } = deferredSelectionSource();
    const user = userEvent.setup();
    render(
      <AuthContext.Provider value={authenticated}>
        <MemoryRouter initialEntries={[`/c/${detailSession.sessionId}`]}>
          <App dataSource={source} />
        </MemoryRouter>
      </AuthContext.Provider>,
    );

    const answer = await screen.findByTestId('final-answer', {}, { timeout: 5000 });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });
    selectElement(within(answer).getByText('报告已读取。'));
    fireEvent.click(await screen.findByRole('button', { name: '引用到输入框' }));
    expect(await screen.findByLabelText('引用的对话片段')).toBeInTheDocument();

    // 不输入正文，只发送引用。
    await user.click(screen.getByRole('button', { name: '发送消息' }));

    const pending = await screen.findByTestId('pending-run');
    await waitFor(() => expectNoSerializedPrompt(pending));
    // startRun 仍收到完整序列化任务，展示层裁剪不影响请求。
    await waitFor(() => expect(source.startRun).toHaveBeenCalledOnce());
    expect(source.startRun.mock.calls[0][0].task).toBe(buildPromptWithConversationSelections('', [
      { id: 'selection-r1', text: '报告已读取。' },
    ]));

    await act(async () => {
      resolveStart({ ...detailRun, runId: 'run-empty-submit-r1', requestId: 'request-empty-submit-r1',
        task: '', status: 'RUNNING', finishedAt: undefined, summary: undefined, isHistorical: false });
    });
  });
});

describe('T-20261214-185 代码评论上下文纵向切片', () => {
  const codeComment = {
    id: 'c-1', sourcePath: 'src/demo.ts', sourceTitle: 'demo.ts',
    startLine: 21, endLine: 24, selectedText: 'export function run() {}',
    comment: '这里要处理空数组', inComposer: true,
  };
  const selection = { id: 's-1', text: '报告已读取。', sourceLabel: '第 1 轮 · 助手回答' };

  class CodeCommentSource extends ToolDetailSource {
    readonly startRun = vi.fn(async (command: StartRunCommand): Promise<RunSummary> => ({
      ...detailRun, runId: 'run-code-comment-r1', requestId: 'request-code-comment-r1',
      sessionId: command.sessionId, task: command.task, status: 'COMPLETED', isHistorical: false,
    }));

    constructor(private readonly task: string) { super(); }

    override async getConversation(): Promise<ConversationSnapshot> {
      const run = { ...detailRun, task: this.task };
      const events = detailEvents.map((event) => event.eventType === 'RUN_STARTED'
        ? { ...event, payload: { ...event.payload, task: this.task } }
        : event);
      return { session: detailSession, replays: [{ run, events }], hasMore: false };
    }
  }

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.getSelection()?.removeAllRanges();
  });

  it('气泡显示正文 + 引用计数 + 代码评论计数；编辑重跑把两类上下文解析回 chips 并按序重发', async () => {
    const task = serializePromptContexts('按这两处修改', [selection], [codeComment]);
    const source = new CodeCommentSource(task);
    const user = userEvent.setup();
    render(
      <AuthContext.Provider value={authenticated}>
        <MemoryRouter initialEntries={[`/c/${detailSession.sessionId}`]}>
          <App dataSource={source} />
        </MemoryRouter>
      </AuthContext.Provider>,
    );

    await screen.findByText('按这两处修改', {}, { timeout: 5000 });
    expect(screen.getByTestId('quoted-conversation-count')).toHaveTextContent('引用 1 段对话');
    expect(screen.getByTestId('code-comment-count')).toHaveTextContent('1 条代码评论');
    expect(document.body.textContent).not.toContain('# Code comments');
    expect(document.body.textContent).not.toContain('Selected text');

    await user.click(screen.getByRole('button', { name: '编辑并重跑' }));
    expect(screen.getByLabelText('消息')).toHaveValue('按这两处修改');
    expect(screen.getByLabelText('输入框上下文')).toBeInTheDocument();
    expect(screen.getByText('demo.ts · 第 21–24 行')).toBeInTheDocument();
    expect(screen.getByText('第 1 轮 · 助手回答')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(source.startRun).toHaveBeenCalledOnce());
    const sent = source.startRun.mock.calls[0][0].task;
    expect(sent.startsWith('按这两处修改\n\n# userselect:\n```userselect\n')).toBe(true);
    expect(sent.indexOf('# userselect:')).toBeLessThan(sent.indexOf('# Code comments:'));
    expect(sent).toContain('## Comment 1\nFile: src/demo.ts\nSide: R\nLines: 21-24\n');
    expect(sent).toContain('Comment:\n这里要处理空数组');
    expect(source.startRun.mock.calls[0][0]).not.toHaveProperty('promptContexts');
  });
});

describe('T-20261214-198 网页元素上下文纵向切片', () => {
  const web = createWebElementAttachment({
    pageUrl: 'https://shop.example.com/autumn?token=secret#frag',
    pageTitle: '纸白咖啡',
    tagName: 'button',
    role: 'button',
    accessibleName: '加入购物车',
    selector: '#buy-button',
    text: '加入购物车',
    htmlExcerpt: '<button id="buy-button">加入购物车</button>',
    capturedAt: 1,
  });

  class WebElementSource extends ToolDetailSource {
    readonly startRun = vi.fn<(command: StartRunCommand) => Promise<RunSummary>>(
      () => new Promise<RunSummary>(() => {}),
    );

    constructor(private readonly task: string) { super(); }

    override async getConversation(): Promise<ConversationSnapshot> {
      const run = { ...detailRun, task: this.task };
      const events = detailEvents.map((event) => event.eventType === 'RUN_STARTED'
        ? { ...event, payload: { ...event.payload, task: this.task } }
        : event);
      return { session: detailSession, replays: [{ run, events }], hasMore: false };
    }
  }

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('空正文 + 仅网页元素：回放恢复计数不露协议；编辑恢复 chip/详情；可不写正文直接发送', async () => {
    const task = serializePromptContexts('', [], [], [web]);
    const source = new WebElementSource(task);
    const user = userEvent.setup();
    render(
      <AuthContext.Provider value={authenticated}>
        <MemoryRouter initialEntries={[`/c/${detailSession.sessionId}`]}>
          <App dataSource={source} />
        </MemoryRouter>
      </AuthContext.Provider>,
    );

    await screen.findByTestId('web-element-count', {}, { timeout: 5000 });
    expect(screen.getByTestId('web-element-count')).toHaveTextContent('1 个网页元素');
    const replayText = document.body.textContent ?? '';
    expect(replayText).not.toContain('# Web page elements');
    expect(replayText).not.toContain('Selector:');
    expect(replayText).not.toContain('HTML excerpt');
    expect(replayText).not.toContain('<button');
    // 刷新/回放恢复自 run.task 尾块，不读本地存储。
    expect(JSON.stringify({ ...window.localStorage })).not.toContain('buy-button');

    await user.click(screen.getByRole('button', { name: '编辑并重跑' }));
    expect(screen.getByLabelText('消息')).toHaveValue('');
    // T-20261215-221 D6：恢复后焦点不留在触发按钮，回到 #task-input。
    await waitFor(() => expect(screen.getByLabelText('消息')).toHaveFocus());
    expect(screen.getByLabelText('引用的网页元素')).toBeInTheDocument();
    expect(screen.getByText('button · 加入购物车')).toBeInTheDocument();
    expect(screen.getByText('主页面 · #buy-button')).toBeInTheDocument();
    // 未发送的 chip 不写入浏览器存储，也不存正文/选择器/token。
    const storageDump = JSON.stringify({
      ...window.localStorage,
      ...window.sessionStorage,
    });
    expect(storageDump).not.toContain('# Web page elements');
    expect(storageDump).not.toContain('buy-button');
    expect(storageDump).not.toContain('加入购物车');
    expect(storageDump).not.toContain('token=secret');

    // chip 详情可打开查看，关闭归还输入框焦点。
    const chipBody = screen.getByText('button · 加入购物车').closest('button');
    expect(chipBody).not.toBeNull();
    await user.click(chipBody!);
    expect(screen.getByTestId('web-element-chip-detail')).toHaveTextContent('#buy-button');
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('web-element-chip-detail')).not.toBeInTheDocument();

    // 不输入正文，仅网页元素也可发送；尾块仍是唯一内容，不额外伪造正文。
    await user.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(source.startRun).toHaveBeenCalledOnce());
    const sent = source.startRun.mock.calls[0][0];
    expect(sent.task.startsWith('# Web page elements:')).toBe(true);
    expect(sent.task).toContain('Selector: #buy-button');
    expect(sent.task).toContain('URL: https://shop.example.com/autumn?token=secret#frag');
    expect(sent).not.toHaveProperty('promptContexts');

    const pending = await screen.findByTestId('pending-run');
    await waitFor(() => expect(within(pending).getByText('1 个网页元素')).toBeInTheDocument());
    expect(pending.textContent).not.toContain('# Web page elements');
    expect(pending.textContent).not.toContain('Selector:');
    expect(pending.textContent).not.toContain('```');
  });

  it('T-221 D1：1440 检查器打开时详情按 Esc 只关详情，保留检查器与 URL 参数，焦点回 #task-input', async () => {
    const restoreViewport = mockDockedViewport();
    try {
      const task = serializePromptContexts('', [], [], [web]);
      const source = new WebElementSource(task);
      const user = userEvent.setup();
      render(
        <AuthContext.Provider value={authenticated}>
          <MemoryRouter initialEntries={[
            `/c/${detailSession.sessionId}?panel=process&run=${detailRun.runId}&artifactId=artifact-keep`,
          ]}>
            <App dataSource={source} />
            <LocationProbe />
          </MemoryRouter>
        </AuthContext.Provider>,
      );

      await screen.findByTestId('web-element-count', {}, { timeout: 5000 });
      await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
      const initialLocation = screen.getByTestId('location').textContent;
      expect(initialLocation).toContain('panel=process');
      expect(initialLocation).toContain('artifactId=artifact-keep');

      await user.click(screen.getByRole('button', { name: '编辑并重跑' }));
      const chipBody = screen.getByText('button · 加入购物车').closest('button');
      expect(chipBody).not.toBeNull();
      await user.click(chipBody!);
      const detail = screen.getByTestId('web-element-chip-detail');
      expect(detail).toHaveFocus();

      await user.keyboard('{Escape}');
      expect(screen.queryByTestId('web-element-chip-detail')).not.toBeInTheDocument();
      // 检查器与 URL 参数保留，焦点回输入框；详情关闭后 Esc 才轮到检查器层。
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByTestId('location')).toHaveTextContent(initialLocation ?? '');
      expect(screen.getByLabelText('消息')).toHaveFocus();
    } finally {
      restoreViewport();
    }
  });
});

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + location.search}</output>;
}

function mockDockedViewport() {
  const original = window.matchMedia;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: query.includes('min-width: 901px'),
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
  return () => {
    Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: original });
  };
}

function overrideElementBox(height: number, width: number) {
  const heightDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
  const widthDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  const originalScrollTo = HTMLElement.prototype.scrollTo;
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => height });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => width });
  HTMLElement.prototype.scrollTo = vi.fn() as unknown as typeof HTMLElement.prototype.scrollTo;
  return () => {
    if (heightDescriptor) Object.defineProperty(HTMLElement.prototype, 'clientHeight', heightDescriptor);
    else Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
    if (widthDescriptor) Object.defineProperty(HTMLElement.prototype, 'clientWidth', widthDescriptor);
    else Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
    if (originalScrollTo) HTMLElement.prototype.scrollTo = originalScrollTo;
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo');
  };
}

const strictModeSession: SessionSummary = {
  sessionId: 'session-strictmode', title: '严格模式续接', updatedAt: '2026-12-13T00:00:00Z',
  runCount: 1, messageCount: 2,
};
const strictModeRun: RunSummary = {
  runId: 'run-strictmode', sessionId: strictModeSession.sessionId, requestId: 'request-strictmode',
  agentId: 'research-react-agent', task: '已完成的一轮', status: 'COMPLETED',
  startedAt: '2026-12-13T00:00:00Z', finishedAt: '2026-12-13T00:00:10Z', isHistorical: true,
};
const strictModeEvents: RuntimeEvent[] = [
  { schemaVersion: 'v1', eventId: 'strict-evt-1', sequence: 1, eventType: 'RUN_STARTED',
    occurredAt: '2026-12-13T00:00:00Z', sessionId: strictModeSession.sessionId, runId: strictModeRun.runId,
    requestId: strictModeRun.requestId, agentId: strictModeRun.agentId,
    payload: { status: 'RUNNING', task: strictModeRun.task } },
  { schemaVersion: 'v1', eventId: 'strict-evt-2', sequence: 2, eventType: 'LLM_RESPONSE',
    occurredAt: '2026-12-13T00:00:05Z', sessionId: strictModeSession.sessionId, runId: strictModeRun.runId,
    requestId: strictModeRun.requestId, agentId: strictModeRun.agentId,
    payload: { llmInvocationId: 'llm-strict-1', text: '已经完成。' } },
];
const strictModeReplay: RunReplay = { run: strictModeRun, events: strictModeEvents };

/**
 * 复现 dev 时序：首页加载期间 SessionProvider 已在后台把当前会话水合到 READY，
 * 点击续接进入后 ChatPage 首帧即为 READY，StrictMode 首次挂载就会执行并清理终态焦点 effect。
 */
class StrictModeContinuationSource implements RuntimeDataSource {
  conversationCalls = 0;
  async listSessions(): Promise<SessionPage> {
    await new Promise<void>((resolve) => window.setTimeout(resolve, 60));
    return { sessions: [strictModeSession], hasMore: false, capabilities: { sessionLifecycle: true } };
  }
  async createSession(): Promise<SessionSummary> { return strictModeSession; }
  async updateSession(): Promise<SessionSummary> { return strictModeSession; }
  async deleteSession(sessionId: string): Promise<DeleteSessionResult> {
    return { sessionId, deleted: true, runCount: 1, fileCount: 0, artifactCount: 0 };
  }
  async getConversation(): Promise<ConversationSnapshot> {
    this.conversationCalls += 1;
    return { session: strictModeSession, replays: [strictModeReplay], hasMore: false };
  }
  async listAgents() { return demoAgents; }
  async startRun(): Promise<RunSummary> { throw new Error('unused'); }
  async cancelRun(runId: string): Promise<CancelRunResult> {
    return { runId, status: 'COMPLETED', accepted: false };
  }
  async revertRun(runId: string) { return { revertedRunIds: [runId], count: 1 }; }
  async subscribeRunEvents(): Promise<void> { return; }
  async listRuns(): Promise<RunSummary[]> { return [strictModeRun]; }
  async getRunReplay(): Promise<RunReplay> { return strictModeReplay; }
}

describe('T-20261214-203 首页续接终态焦点与检查器 URL', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('StrictMode 双挂载进入含历史 COMPLETED run 的会话：焦点稳定在 #task-input，不被 conversation-turn 抢走', async () => {
    const restoreViewport = mockDockedViewport();
    try {
      requestContinuationFocus('terminal');
      render(
        <StrictMode>
          <AuthContext.Provider value={authenticated}>
            <MemoryRouter initialEntries={['/c/session-demo-001']}>
              <App dataSource={new DemoRuntimeDataSource()} />
              <LocationProbe />
            </MemoryRouter>
          </AuthContext.Provider>
        </StrictMode>,
      );
      const input = await screen.findByLabelText('消息', {}, { timeout: 5000 });
      expect(input).toHaveAttribute('id', 'task-input');
      await waitFor(() => expect(document.getElementById('task-input')).toHaveFocus(), { timeout: 3000 });
      // 等历史自动定位/滚动与 StrictMode 二次 effect 都跑完，焦点仍不被轮锚点拿走。
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 250)); });
      expect(document.activeElement).toBe(document.getElementById('task-input'));
      expect(document.body).not.toHaveFocus();
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/c\/session-demo-001$/);
    } finally {
      restoreViewport();
    }
  });

  it('StrictMode 首帧 READY 双挂载：cleanup 取消 rAF 后二次 setup 仍派发焦点事件并聚焦 #task-input', async () => {
    const restoreViewport = mockDockedViewport();
    const source = new StrictModeContinuationSource();
    const originalRaf = window.requestAnimationFrame;
    const originalCancel = window.cancelAnimationFrame;
    let nextFrameId = 1;
    const cancelledFrames: number[] = [];
    const pendingFrames = new Map<number, FrameRequestCallback>();
    const installControlledRaf = () => {
      window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
        const id = nextFrameId;
        nextFrameId += 1;
        pendingFrames.set(id, callback);
        return id;
      }) as typeof window.requestAnimationFrame;
      window.cancelAnimationFrame = ((id: number) => {
        cancelledFrames.push(id);
        pendingFrames.delete(id);
      }) as typeof window.cancelAnimationFrame;
    };
    const flushFrames = async () => {
      await act(async () => {
        for (let round = 0; round < 12 && pendingFrames.size > 0; round += 1) {
          const batch = [...pendingFrames.entries()];
          pendingFrames.clear();
          batch.forEach(([, callback]) => callback(16 * (round + 1)));
        }
      });
    };
    const focusEvents: Event[] = [];
    const onFocusEvent = (event: Event) => { focusEvents.push(event); };
    window.localStorage.setItem('runtime-active-session-id', strictModeSession.sessionId);
    window.addEventListener(COMPOSER_FOCUS_EVENT, onFocusEvent);
    try {
      render(
        <StrictMode>
          <AuthContext.Provider value={authenticated}>
            <MemoryRouter initialEntries={['/']}>
              <App dataSource={source} />
              <LocationProbe />
            </MemoryRouter>
          </AuthContext.Provider>
        </StrictMode>,
      );
      const entry = await screen.findByTestId('home-session-continuation', {}, { timeout: 5000 });
      expect(entry).toHaveTextContent('严格模式续接');
      // 等首页后台水合完成：ChatPage 首帧挂载时 sessionViewState 已经 READY。
      await waitFor(() => expect(source.conversationCalls).toBeGreaterThan(0));
      await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 0)); });

      installControlledRaf();
      fireEvent.click(entry);
      const input = await screen.findByLabelText('消息', {}, { timeout: 5000 });
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/c\/session-strictmode$/);
      // 第一个事件来自首页 requestContinuationFocus（落在已卸载的首页输入框）。
      expect(focusEvents).toHaveLength(1);
      // StrictMode cleanup 实际取消过 frame，第二次 effect setup 仍留下待执行调度。
      expect(cancelledFrames.length).toBeGreaterThan(0);
      expect(pendingFrames.size).toBeGreaterThan(0);

      await flushFrames();

      // 被 cleanup 取消的 rAF 不会派发；二次 setup 重新调度后必须真正派发事件并聚焦输入框。
      expect(focusEvents).toHaveLength(2);
      expect(focusEvents[1]?.type).toBe(COMPOSER_FOCUS_EVENT);
      expect(input).toHaveAttribute('id', 'task-input');
      expect(document.activeElement).toBe(input);
      expect(document.body).not.toHaveFocus();
    } finally {
      window.removeEventListener(COMPOSER_FOCUS_EVENT, onFocusEvent);
      window.requestAnimationFrame = originalRaf;
      window.cancelAnimationFrame = originalCancel;
      window.localStorage.removeItem('runtime-active-session-id');
      restoreViewport();
    }
  });

  it('历史 run 自动定位走虚拟列表跳转时不抢输入框焦点', async () => {
    const restoreViewport = mockDockedViewport();
    const restoreBox = overrideElementBox(600, 900);
    try {
      requestContinuationFocus('terminal');
      render(
        <AuthContext.Provider value={authenticated}>
          <MemoryRouter initialEntries={['/c/session-demo-001']}>
            <App dataSource={new DemoRuntimeDataSource()} />
            <LocationProbe />
          </MemoryRouter>
        </AuthContext.Provider>,
      );
      await screen.findByLabelText('消息', {}, { timeout: 5000 });
      await waitFor(() => expect(document.getElementById('task-input')).toHaveFocus(), { timeout: 3000 });
      await waitFor(() => expect(screen.getByTestId('conversation-turn-virtual')).toBeInTheDocument());
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
      expect(document.activeElement).toBe(document.getElementById('task-input'));
      const focusedTurn = document.querySelector('[data-turn-key]:focus');
      expect(focusedTurn).toBeNull();
    } finally {
      restoreBox();
      restoreViewport();
    }
  });

  it('运行中续接进入：不自动写 panel=process、不打开检查器，焦点落在该 Run 内', async () => {
    const restoreViewport = mockDockedViewport();
    try {
      requestContinuationFocus('running', orphanRun.runId);
      render(
        <AuthContext.Provider value={authenticated}>
          <MemoryRouter initialEntries={[`/c/${session.sessionId}`]}>
            <App dataSource={new OrphanSource(new Error('unused'))} />
            <LocationProbe />
          </MemoryRouter>
        </AuthContext.Provider>,
      );
      await screen.findByRole('button', { name: '停止运行' }, { timeout: 4000 });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 150)); });
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/c\/session-orphan$/);
      expect(screen.queryByRole('dialog', { name: '运行详情' })).not.toBeInTheDocument();
      const active = document.activeElement as HTMLElement | null;
      expect(active?.closest('[data-run-id]')).not.toBeNull();
    } finally {
      restoreViewport();
    }
  });
});

describe('T-20261216-253 回放只读保留 composer 发起新 Run', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('历史回放完成 Run 隐藏 supersede 操作，但 composer 仍可发送新消息发起新 Run', async () => {
    const source = new DemoRuntimeDataSource();
    const startRun = vi.spyOn(source, 'startRun');
    const user = userEvent.setup();
    render(
      <AuthContext.Provider value={authenticated}>
        <MemoryRouter initialEntries={['/c/session-demo-001']}>
          <App dataSource={source} />
        </MemoryRouter>
      </AuthContext.Provider>,
    );

    expect((await screen.findAllByText('此运行回放 · 只读', {}, { timeout: 5000 })).length).toBeGreaterThan(0);
    for (const name of ['编辑并重跑', '重新生成', '回退到此']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }

    await user.type(screen.getByLabelText('消息'), '回放后继续追问');
    await user.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(startRun).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 'session-demo-001', task: '回放后继续追问',
    })));
  });
});
