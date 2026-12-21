import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { App } from '@/app/App';
import { AuthContext, type AuthContextValue } from '@/app/auth-context';
import { AppError } from '@/gateways/app-error';
import type {
  AgentSummary, CancelRunResult, ConversationSnapshot, DeleteSessionResult, RunReplay, RunSummary, RuntimeEvent,
  SessionPage, SessionSummary, StartRunCommand,
} from '@/domain/runtime/types';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import { demoAgents } from '@/mocks/runtime-fixtures';
import { clearHomeFocusAfterDelete, requestHomeFocusAfterDelete } from '@/features/home/resumeFocus';
import workbenchCss from '@/styles/workbench.css?raw';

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

const createdSession: SessionSummary = {
  sessionId: 'session-home-new', title: '新对话', updatedAt: '2026-12-01T00:00:00Z', runCount: 0,
};
const createdRun: RunSummary = {
  runId: 'run-home', sessionId: createdSession.sessionId, requestId: 'request-home',
  agentId: 'research-react-agent', task: '请先调用 ask_user 工具问我', status: 'CONNECTING',
  startedAt: '2026-12-01T00:00:01Z',
};

/** 首页/会话页集成测试数据源：startRun 默认挂起，便于断言“发送瞬间”的待启动反馈。 */
class FollowupSource implements RuntimeDataSource {
  startRunCalls: StartRunCommand[] = [];
  eventListeners: Array<(event: RuntimeEvent) => void> = [];
  resolveStart!: (run: RunSummary) => void;
  readonly started = new Promise<RunSummary>((resolve) => { this.resolveStart = resolve; });
  /** 模拟跨路由后 ChatPage 通过会话回放恢复一个仍在运行的 Run。 */
  replayActiveRun = false;

  constructor(private readonly failStart = false) {}

  async listSessions(): Promise<SessionPage> {
    return { sessions: [createdSession], hasMore: false, capabilities: { sessionLifecycle: true } };
  }

  async createSession(): Promise<SessionSummary> { return createdSession; }
  async updateSession(): Promise<SessionSummary> { return createdSession; }
  async deleteSession(sessionId: string): Promise<DeleteSessionResult> {
    return { sessionId, deleted: true, runCount: 0, fileCount: 0, artifactCount: 0 };
  }
  async getConversation(sessionId: string): Promise<ConversationSnapshot> {
    if (!this.replayActiveRun) return { session: { ...createdSession, sessionId }, replays: [], hasMore: false };
    const startedEvent: RuntimeEvent = {
      schemaVersion: 'v1', eventId: 'replay-started-1', sequence: 1, eventType: 'RUN_STARTED',
      occurredAt: createdRun.startedAt!, sessionId, runId: createdRun.runId,
      requestId: createdRun.requestId, agentId: createdRun.agentId,
      payload: { status: 'RUNNING', task: createdRun.task },
    };
    return {
      session: { ...createdSession, sessionId },
      replays: [{
        run: { ...createdRun, sessionId, status: 'RUNNING', summary: undefined, finishedAt: undefined },
        events: [startedEvent],
      }],
      hasMore: false,
    };
  }
  async listAgents() { return demoAgents; }
  async startRun(command: StartRunCommand): Promise<RunSummary> {
    this.startRunCalls.push(command);
    if (this.failStart) throw new Error('服务暂不可用，请稍后重试。');
    return this.started;
  }
  async revertRun(runId: string) { return { revertedRunIds: [runId], count: 1 }; }
  async cancelRun(runId: string): Promise<CancelRunResult> {
    return { runId, status: 'CANCELLED', accepted: true };
  }
  async subscribeRunEvents(_runId: string, listener: (event: RuntimeEvent) => void): Promise<void> {
    this.eventListeners.push(listener);
  }
  async listRuns(): Promise<RunSummary[]> { return []; }
  async getRunReplay(): Promise<RunReplay> { return { run: createdRun, events: [] }; }
}

function renderAt(path: string, source: RuntimeDataSource) {
  return render(
    <AuthContext.Provider value={authenticated}>
      <MemoryRouter initialEntries={[path]}>
        <App dataSource={source} />
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}

beforeEach(() => {
  window.localStorage.removeItem('whatuwish:draft:new-session');
  window.localStorage.removeItem('runtime-active-session-id');
  window.sessionStorage.removeItem('runtime-active-session-id');
  clearHomeFocusAfterDelete();
});

describe('HomePage 首页发现（T-20261210-97）', () => {
  it('默认“研究”分类显示 4 条建议，每条含 17px 图标与 15px 右箭头', async () => {
    renderAt('/', new FollowupSource());
    await screen.findByRole('heading', { name: '把目标交给会持续执行的 Agent' });
    const grid = screen.getByLabelText('建议提示');
    const buttons = within(grid).getAllByRole('button');
    expect(buttons).toHaveLength(4);
    expect(buttons.map((button) => button.textContent)).toEqual([
      '搜索最近一周的 AI 行业动态',
      '梳理一个 GitHub 仓库的结构',
      '核对一个说法并给出来源',
      '抓取一篇长文并总结',
    ]);
    buttons.forEach((button) => {
      const icons = button.querySelectorAll('svg');
      expect(icons).toHaveLength(2);
      expect(icons[0]).toHaveAttribute('width', '17');
      expect(icons[1]).toHaveAttribute('width', '15');
    });
  });

  it('切换分类逐类显示 4 条，累计 16 条不重复', async () => {
    const user = userEvent.setup();
    renderAt('/', new FollowupSource());
    await screen.findByRole('heading', { name: '把目标交给会持续执行的 Agent' });
    const collected: string[] = [];

    for (const name of ['研究', '写作', '数据', '代码与文件']) {
      await user.click(screen.getByRole('button', { name }));
      const rows = within(screen.getByLabelText('建议提示')).getAllByRole('button');
      expect(rows).toHaveLength(4);
      collected.push(...rows.map((row) => row.textContent ?? ''));
    }

    expect(collected).toHaveLength(16);
    expect(new Set(collected).size).toBe(16);
  });

  it('点击建议只填入 Composer：不发送、焦点在文本域且光标在末尾', async () => {
    const user = userEvent.setup();
    const source = new FollowupSource();
    renderAt('/', source);
    await screen.findByRole('heading', { name: '把目标交给会持续执行的 Agent' });
    await screen.findByRole('button', { name: '发送消息' });

    const suggestion = screen.getByRole('button', { name: '核对一个说法并给出来源。填入输入框，不发送。' });
    await user.click(suggestion);

    const textarea = screen.getByLabelText('消息') as HTMLTextAreaElement;
    await waitFor(() => expect(textarea).toHaveValue('核对一个说法并给出来源'));
    await waitFor(() => expect(textarea).toHaveFocus());
    expect(textarea.selectionStart).toBe(textarea.value.length);
    expect(textarea.selectionEnd).toBe(textarea.value.length);
    expect(source.startRunCalls).toHaveLength(0);
    expect(screen.getByText('已把建议提示填入输入框，可以直接编辑后发送。')).toBeInTheDocument();
  });

  it('无 Agent 时不伪造可用状态：显示说明、建议仍可填入、发送禁用', async () => {
    class NoAgentSource extends FollowupSource {
      async listAgents(): Promise<AgentSummary[]> { return []; }
    }
    const user = userEvent.setup();
    const source = new NoAgentSource();
    renderAt('/', source);
    await screen.findByRole('heading', { name: '把目标交给会持续执行的 Agent' });
    expect(await screen.findByText('没有可用的 Agent')).toBeInTheDocument();

    const suggestion = screen.getByRole('button', { name: '抓取一篇长文并总结。填入输入框，不发送。' });
    expect(suggestion).not.toBeDisabled();
    await user.click(suggestion);
    expect(await screen.findByLabelText('消息')).toHaveValue('抓取一篇长文并总结');
    expect(screen.getByRole('button', { name: '发送消息' })).toBeDisabled();
    expect(source.startRunCalls).toHaveLength(0);
  });

  it('离线时沿用现有提示，建议仍可填入但不伪造发送成功', async () => {
    const original = Object.getOwnPropertyDescriptor(window.navigator, 'onLine');
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => false });
    try {
      const user = userEvent.setup();
      const source = new FollowupSource();
      renderAt('/', source);
      await screen.findByRole('heading', { name: '把目标交给会持续执行的 Agent' });
      expect(screen.getByText('网络已断开')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: '搜索最近一周的 AI 行业动态。填入输入框，不发送。' }));
      expect(await screen.findByLabelText('消息')).toHaveValue('搜索最近一周的 AI 行业动态');
      expect(source.startRunCalls).toHaveLength(0);
    } finally {
      if (original) Object.defineProperty(window.navigator, 'onLine', original);
      else Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
    }
  });
});

describe('V-01 首页最近会话行（390 结构）', () => {
  it('390 主区显示最近行：标题与元信息同层，行使用固定网格 class', async () => {
    const original = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        matches: query.includes('max-width: 760px'), media: query, onchange: null,
        addEventListener: () => undefined, removeEventListener: () => undefined,
        addListener: () => undefined, removeListener: () => undefined,
        dispatchEvent: () => false,
      }),
    });
    try {
      renderAt('/', new FollowupSource());
      await screen.findByRole('heading', { name: '把目标交给会持续执行的 Agent' });
      const recent = await screen.findByRole('navigation', { name: '最近会话' });
      expect(within(recent).getByText('最近')).toHaveClass('wb-home-recent-title');
      const row = within(recent).getAllByRole('button')[0];
      expect(row).toHaveClass('wb-home-recent-row');
      expect(row.querySelector('strong')).toHaveTextContent('新对话');
      // V-09：第二行包含运行状态/次数与日期，不再只有“新会话”。
      expect(row.querySelector('small')).toHaveTextContent(/新会话 · 12月1日/);
      // 390 仍显示 4 个分类与当前分类的 4 条建议（单列由 CSS 负责）。
      expect(within(screen.getByRole('group', { name: '任务分类' })).getAllByRole('button')).toHaveLength(4);
      expect(within(screen.getByLabelText('建议提示')).getAllByRole('button')).toHaveLength(4);
      // 标题与元信息是同一行的直接子元素；单行省略/固定列由 CSS 负责，W5 在 390 复验。
      expect(row.children).toHaveLength(2);
    } finally {
      Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: original });
    }
  });

  it('桌面（非 compact）主区不渲染最近会话行，避免与侧栏重复', async () => {
    renderAt('/', new FollowupSource());
    await screen.findByRole('heading', { name: '把目标交给会持续执行的 Agent' });
    expect(screen.queryByRole('navigation', { name: '最近会话' })).not.toBeInTheDocument();
  });
});

describe('发送后待启动反馈（KI-UX-002）', () => {
  it('点击发送立即显示用户消息与“正在启动 Agent…”，RUN_CREATED 后只保留一条用户气泡', async () => {
    const source = new FollowupSource();
    source.replayActiveRun = true;
    const user = userEvent.setup();
    renderAt('/', source);
    await screen.findByRole('heading', { name: '把目标交给会持续执行的 Agent' });

    await user.type(screen.getByLabelText('消息'), createdRun.task);
    await user.click(screen.getByRole('button', { name: '发送消息' }));

    expect(await screen.findByTestId('pending-run')).toBeInTheDocument();
    expect(screen.getByTestId('pending-run-status')).toHaveTextContent('正在启动 Agent…');
    // 只统计会话区，排除输入框草稿。
    expect(within(screen.getByLabelText('当前会话消息')).getAllByText(createdRun.task)).toHaveLength(1);

    source.resolveStart(createdRun);
    await waitFor(() => expect(screen.queryByTestId('pending-run')).not.toBeInTheDocument());
    // 导航到新会话后由真实 Run 渲染，用户消息仍只有一条；REPLAY_LOADED 的 isHistorical 不得压掉 live 状态。
    await waitFor(() => {
      expect(within(screen.getByLabelText('当前会话消息')).getAllByText(createdRun.task)).toHaveLength(1);
    });
    await waitFor(() => expect(screen.getAllByText('正在运行').length).toBeGreaterThan(0));
  });

  it('启动失败时移除待启动状态并保留草稿', async () => {
    const source = new FollowupSource(true);
    const user = userEvent.setup();
    renderAt('/', source);
    await screen.findByRole('heading', { name: '把目标交给会持续执行的 Agent' });

    await user.type(screen.getByLabelText('消息'), '失败也不要丢草稿');
    await user.click(screen.getByRole('button', { name: '发送消息' }));

    expect(await screen.findByText('发送失败，消息和附件已保留，请重试。')).toBeInTheDocument();
    expect(screen.queryByTestId('pending-run')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '把目标交给会持续执行的 Agent' })).toBeInTheDocument();
    expect(screen.getByLabelText('消息')).toHaveValue('失败也不要丢草稿');
    expect(window.localStorage.getItem('whatuwish:draft:new-session')).toBe('失败也不要丢草稿');
  });
});

describe('已有会话的待启动反馈（KI-UX-002）', () => {
  it('RUN_CREATED 后 pending 消失，WAITING_USER_INPUT 到达后仍不残留', async () => {
    const source = new FollowupSource();
    const user = userEvent.setup();
    renderAt(`/c/${createdSession.sessionId}`, source);
    await screen.findByLabelText('建议提示');

    await user.type(screen.getByLabelText('消息'), '已有会话里发送');
    await user.click(screen.getByRole('button', { name: '发送消息' }));

    expect(await screen.findByTestId('pending-run')).toBeInTheDocument();
    expect(within(screen.getByLabelText('当前会话消息')).getAllByText('已有会话里发送')).toHaveLength(1);

    const run = { ...createdRun, task: '已有会话里发送' };
    source.resolveStart(run);
    await waitFor(() => expect(screen.queryByTestId('pending-run')).not.toBeInTheDocument());
    await waitFor(() => {
      expect(within(screen.getByLabelText('当前会话消息')).getAllByText('已有会话里发送')).toHaveLength(1);
    });
    expect(screen.queryByTestId('pending-run-status')).not.toBeInTheDocument();

    await waitFor(() => expect(source.eventListeners.length).toBeGreaterThan(0));
    await act(async () => {
      source.eventListeners.forEach((listener) => listener({
        schemaVersion: 'v1', eventId: 'waiting-1', sequence: 1, eventType: 'RUN_WAITING_USER_INPUT',
        occurredAt: '2026-12-01T00:00:02Z', sessionId: run.sessionId, runId: run.runId,
        requestId: run.requestId, agentId: run.agentId,
        payload: {
          status: 'WAITING_USER_INPUT', message: '等待用户回答', requestId: 'ui-home-1', kind: 'QUESTION',
          question: '要继续吗？', options: [{ id: 'opt-1', label: '继续' }], allowFreeText: false,
        },
      }));
    });

    await waitFor(() => expect(screen.queryByTestId('pending-run')).not.toBeInTheDocument());
    expect(screen.queryByTestId('pending-run-status')).not.toBeInTheDocument();
  });
});

/* ---------------------------------------------------------------------------
 * T-20261214-191：首页续接上次会话（A · 续接行）
 * ------------------------------------------------------------------------- */

const latestSession: SessionSummary = {
  sessionId: 's-latest', title: '季度增长复盘与下季度行动项',
  updatedAt: '2026-12-13T06:20:00Z', runCount: 2,
};
const olderSession: SessionSummary = {
  sessionId: 's-older', title: '更早的会话', updatedAt: '2026-12-10T06:20:00Z', runCount: 1,
};

class ContinuationSource extends FollowupSource {
  constructor(readonly items: SessionSummary[]) { super(); }

  async listSessions(): Promise<SessionPage> {
    return { sessions: this.items, hasMore: false, capabilities: { sessionLifecycle: true } };
  }

  async getConversation(sessionId: string): Promise<ConversationSnapshot> {
    const found = this.items.find((item) => item.sessionId === sessionId);
    return { session: found ?? { ...createdSession, sessionId }, replays: [], hasMore: false };
  }
}

class FailingListSource extends FollowupSource {
  constructor(private readonly failure: unknown) { super(); }
  async listSessions(): Promise<SessionPage> { throw this.failure; }
}

class RetryListSource extends ContinuationSource {
  fail = true;
  async listSessions(): Promise<SessionPage> {
    if (this.fail) throw new AppError({ status: 400, code: 'BAD_REQUEST', message: '列表失败', retryable: false });
    return super.listSessions();
  }
}

class PendingListSource extends FollowupSource {
  async listSessions(): Promise<SessionPage> { return new Promise<SessionPage>(() => undefined); }
}

function BackButton() {
  const navigate = useNavigate();
  return <button type="button" onClick={() => navigate(-1)}>测试返回</button>;
}

function renderWithBack(source: RuntimeDataSource) {
  return render(
    <AuthContext.Provider value={authenticated}>
      <MemoryRouter initialEntries={['/']}>
        <BackButton />
        <App dataSource={source} />
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}

function mockCompactViewport() {
  const original = window.matchMedia;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: query.includes('max-width: 760px'), media: query, onchange: null,
      addEventListener: () => undefined, removeEventListener: () => undefined,
      addListener: () => undefined, removeListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
  return () => Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: original });
}

describe('首页续接上次会话（T-20261214-191）', () => {
  it('按 updatedAt 选最新合格会话，不取 sessions[0]；status RUNNING 不伪造运行中', async () => {
    const pinnedOld = {
      sessionId: 's-pinned-old', title: '置顶旧会话', updatedAt: '2026-12-01T00:00:00Z',
      runCount: 5, pinned: true, status: 'RUNNING',
    };
    renderAt('/', new ContinuationSource([pinnedOld, latestSession]));

    const entry = await screen.findByTestId('home-session-continuation');
    expect(entry).toHaveTextContent('季度增长复盘与下季度行动项');
    expect(entry).not.toHaveTextContent('置顶旧会话');
    expect(entry).toHaveTextContent('继续对话');
    // 后端会话状态枚举没有 RUNNING；没有内存活跃 Run 时不能显示“查看进度”。
    expect(entry).not.toHaveTextContent('查看进度');
  });

  it('归档、localOnly 与空会话全部排除；无合格会话不渲染入口', async () => {
    const source = new ContinuationSource([
      { sessionId: 's-archived', title: '归档会话', updatedAt: '2026-12-13T00:00:00Z', runCount: 4, archived: true },
      { sessionId: 's-local', title: '本地壳', updatedAt: '2026-12-12T00:00:00Z', runCount: 4, localOnly: true },
      { sessionId: 's-empty', title: '空会话', updatedAt: '2026-12-11T00:00:00Z', runCount: 0, messageCount: 0 },
    ]);
    renderAt('/', source);
    await screen.findByRole('heading', { name: '把目标交给会持续执行的 Agent' });
    await waitFor(() => expect(screen.queryByTestId('home-session-continuation-loading')).not.toBeInTheDocument());
    expect(screen.queryByTestId('home-session-continuation')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /继续对话/ })).not.toBeInTheDocument();
  });

  it('列表 401/403：显示无权限提示与重新登录，不显示入口，输入框仍可用', async () => {
    renderAt('/', new FailingListSource(new AppError({
      status: 403, code: 'FORBIDDEN', message: '没有权限', retryable: false,
    })));

    const forbidden = await screen.findByTestId('home-session-continuation-forbidden');
    expect(forbidden).toHaveAttribute('role', 'alert');
    expect(forbidden).toHaveTextContent('当前账号无法读取上次会话');
    expect(within(forbidden).getByRole('button', { name: '重新登录' })).toBeInTheDocument();
    expect(screen.queryByTestId('home-session-continuation')).not.toBeInTheDocument();
    expect(screen.getByLabelText('消息')).toBeInTheDocument();
  });

  it('列表失败：行内提示 + 重试，重试后出现入口且输入框始终可用', async () => {
    const user = userEvent.setup();
    const source = new RetryListSource([latestSession]);
    renderAt('/', source);

    const failure = await screen.findByTestId('home-session-continuation-error');
    expect(failure).toHaveAttribute('role', 'alert');
    expect(failure).toHaveTextContent('上次会话暂时没读出来');
    expect(screen.getByLabelText('消息')).toBeInTheDocument();

    source.fail = false;
    await user.click(within(failure).getByRole('button', { name: '重试' }));
    expect(await screen.findByTestId('home-session-continuation')).toBeInTheDocument();
  });

  it('列表首屏载入：显示 skeleton + role=status，不显示旧入口', async () => {
    renderAt('/', new PendingListSource());
    const loading = await screen.findByTestId('home-session-continuation-loading');
    expect(loading).toHaveAttribute('role', 'status');
    expect(loading).toHaveTextContent('正在读取上次会话…');
    expect(screen.queryByTestId('home-session-continuation')).not.toBeInTheDocument();
  });

  it('离线有缓存：入口保留并显示“离线”，全局横幅仍由现有外壳负责', async () => {
    const original = Object.getOwnPropertyDescriptor(window.navigator, 'onLine');
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => false });
    try {
      renderAt('/', new ContinuationSource([latestSession]));
      const entry = await screen.findByTestId('home-session-continuation');
      expect(entry).toHaveTextContent('离线 · 2 次运行');
      expect(screen.getByText('网络已断开')).toBeInTheDocument();
    } finally {
      if (original) Object.defineProperty(window.navigator, 'onLine', original);
      else Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
    }
  });

  it('≤760 最近列表排除续接会话；仅剩该会话时隐藏最近区块', async () => {
    const restore = mockCompactViewport();
    try {
      const first = renderAt('/', new ContinuationSource([latestSession, olderSession]));
      await screen.findByTestId('home-session-continuation');
      const recent = await screen.findByRole('navigation', { name: '最近会话' });
      expect(within(recent).queryByText(latestSession.title)).not.toBeInTheDocument();
      expect(within(recent).getByText(olderSession.title)).toBeInTheDocument();
      first.unmount();

      renderAt('/', new ContinuationSource([latestSession]));
      await screen.findByTestId('home-session-continuation');
      expect(screen.queryByRole('navigation', { name: '最近会话' })).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it('有未发送附件：先确认；取消保留附件，继续才进入会话', async () => {
    const user = userEvent.setup();
    renderAt('/', new ContinuationSource([latestSession]));

    const entry = await screen.findByTestId('home-session-continuation');
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, {
      target: { files: [new File(['abc'], 'notes.txt', { type: 'text/plain' })] },
    });
    expect(await screen.findByText('附件将在发送时上传，刷新页面会丢失。')).toBeInTheDocument();

    await user.click(entry);
    const confirm = screen.getByTestId('home-session-continuation-confirm');
    expect(confirm).toHaveAttribute('role', 'alert');
    const cancel = within(confirm).getByRole('button', { name: '取消' });
    await waitFor(() => expect(cancel).toHaveFocus());

    fireEvent.click(cancel);
    expect(screen.queryByTestId('home-session-continuation-confirm')).not.toBeInTheDocument();
    // 取消：附件仍在上传队列里，入口恢复。
    expect(screen.getByText('附件将在发送时上传，刷新页面会丢失。')).toBeInTheDocument();
    expect(screen.getByTestId('home-session-continuation')).toBeInTheDocument();

    await user.click(screen.getByTestId('home-session-continuation'));
    const reconfirm = screen.getByTestId('home-session-continuation-confirm');
    await user.click(within(reconfirm).getByRole('button', { name: '继续' }));
    await waitFor(() => expect(document.querySelector('.wb-home-scroll')).not.toBeInTheDocument());
  });

  it('返回首页恢复滚动，并把焦点还给续接入口（终态进入先聚焦输入框）', async () => {
    const user = userEvent.setup();
    renderWithBack(new ContinuationSource([latestSession]));

    const entry = await screen.findByTestId('home-session-continuation');
    const scroll = document.querySelector('.wb-home-scroll') as HTMLElement;
    scroll.scrollTop = 140;

    await user.click(entry);
    // 终态会话进入：READY 后焦点到输入框。
    await waitFor(() => expect(document.getElementById('task-input')).toHaveFocus());

    await user.click(screen.getByRole('button', { name: '测试返回' }));
    const returned = await screen.findByTestId('home-session-continuation');
    await waitFor(() => expect(returned).toHaveFocus());
    expect((document.querySelector('.wb-home-scroll') as HTMLElement).scrollTop).toBe(140);
  });

  it('T-280：删除活动会话跳回首页后焦点落到输入框而非 body', async () => {
    requestHomeFocusAfterDelete();
    renderAt('/', new FollowupSource());
    await screen.findByRole('heading', { name: '把目标交给会持续执行的 Agent' });
    await waitFor(() => expect(screen.getByLabelText('消息')).toHaveFocus());
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe('T-20261214-208 首页 390 composer 底部锚定布局', () => {
  it('样式中 ≤760 会话流内部滚动、composer 固定底部，桌面 wrapper 保持原布局', () => {
    expect(workbenchCss).toMatch(/\.wb-home-stream\s*\{\s*display:\s*contents;/);
    expect(workbenchCss).toMatch(/@media \(max-width: 760px\)\s*\{[\s\S]*?\.wb-chat > \.conversation-scroll\.wb-home-scroll\s*\{[^}]*display:\s*flex[^}]*flex-direction:\s*column[^}]*overflow-y:\s*hidden/);
    expect(workbenchCss).toMatch(/\.wb-home-scroll \.wb-home-page\s*\{[^}]*display:\s*flex[^}]*flex-direction:\s*column[^}]*min-height:\s*0/);
    expect(workbenchCss).toMatch(/\.wb-home-scroll \.wb-home-stream\s*\{[^}]*display:\s*block[^}]*flex:\s*1 1 auto[^}]*min-height:\s*0[^}]*overflow-y:\s*auto/);
    expect(workbenchCss).toMatch(/\.wb-home-scroll \.wb-home-composer\s*\{[^}]*flex:\s*0 0 auto/);
  });

  it('≤760 首页 DOM 分区：发现/续接/最近在会话流，composer（含输入框与发送按钮）独立在后', async () => {
    const restore = mockCompactViewport();
    try {
      renderAt('/', new ContinuationSource([latestSession, olderSession]));
      await screen.findByRole('heading', { name: '把目标交给会持续执行的 Agent' });
      const page = document.querySelector('.wb-home-page');
      const stream = document.querySelector('.wb-home-stream');
      const composer = document.querySelector('.wb-home-composer');
      expect(page).not.toBeNull();
      expect(stream).not.toBeNull();
      expect(composer).not.toBeNull();
      expect(stream!.parentElement).toBe(page);
      expect(composer!.parentElement).toBe(page);
      expect(stream!.compareDocumentPosition(composer!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(stream!.contains(screen.getByLabelText('建议提示'))).toBe(true);
      expect(stream!.contains(await screen.findByTestId('home-session-continuation'))).toBe(true);
      expect(stream!.contains(screen.getByRole('navigation', { name: '最近会话' }))).toBe(true);
      expect(composer!.contains(document.querySelector('.wb-composer'))).toBe(true);
      expect(composer!.contains(screen.getByLabelText('消息'))).toBe(true);
      expect(composer!.contains(screen.getByRole('button', { name: '发送消息' }))).toBe(true);
      expect(stream!.contains(screen.getByLabelText('消息'))).toBe(false);
    } finally {
      restore();
    }
  });

  it('≤760 返回首页恢复内部会话流的滚动位置', async () => {
    const restore = mockCompactViewport();
    try {
      const user = userEvent.setup();
      renderWithBack(new ContinuationSource([latestSession]));

      const entry = await screen.findByTestId('home-session-continuation');
      const stream = document.querySelector('.wb-home-stream') as HTMLElement;
      stream.scrollTop = 140;

      await user.click(entry);
      await waitFor(() => expect(document.getElementById('task-input')).toHaveFocus());

      await user.click(screen.getByRole('button', { name: '测试返回' }));
      const returned = await screen.findByTestId('home-session-continuation');
      await waitFor(() => expect(returned).toHaveFocus());
      expect((document.querySelector('.wb-home-stream') as HTMLElement).scrollTop).toBe(140);
    } finally {
      restore();
    }
  });
});
