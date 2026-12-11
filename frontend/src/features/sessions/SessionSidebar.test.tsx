import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationSnapshot, DeleteSessionResult, RunReplay, RunSummary, RuntimeEvent, SessionPage, SessionSummary } from '@/domain/runtime/types';
import type { ListSessionsOptions, RuntimeDataSource, SessionUpdatePatch } from '@/gateways/RuntimeDataSource';
import { AppError } from '@/gateways/app-error';
import { RuntimeProvider } from '@/app/RuntimeProvider';
import { SessionSidebar } from './SessionSidebar';

const { listedFiles } = vi.hoisted(() => ({ listedFiles: [
  { fileId: 'file-1', sessionId: 'session-1', name: '反馈.csv', mimeType: 'text/csv', size: 10, status: 'READY', createdAt: '', downloadSupported: true },
  { fileId: 'file-2', sessionId: 'session-1', name: '报告.md', mimeType: 'text/markdown', size: 20, status: 'READY', createdAt: '', downloadSupported: true },
] }));
vi.mock('@/gateways/ConversationFileApi', () => ({ conversationFileApi: { list: vi.fn(async () => listedFiles) } }));

const baseSessions: SessionSummary[] = [
  { sessionId: 'session-1', title: '课程反馈行动建议', updatedAt: '2026-07-24T09:30:00Z', runCount: 1, messageCount: 2 },
  { sessionId: 'session-2', title: '下周课程设计讨论', updatedAt: '2026-07-23T09:30:00Z', runCount: 0, messageCount: 0 },
];

const run: RunSummary = {
  runId: 'run-1', sessionId: 'session-1', requestId: 'request-1', agentId: 'agent-1', task: '整理反馈',
  status: 'COMPLETED', startedAt: '2026-07-24T09:00:00Z',
};

const artifactEvent = {
  schemaVersion: 'v1', eventId: 'event-1', sequence: 1, eventType: 'ARTIFACT_CREATED', occurredAt: '2026-07-24T09:01:00Z',
  sessionId: 'session-1', runId: 'run-1', requestId: 'request-1', agentId: 'agent-1',
  payload: { artifactId: 'artifact-1', reference: 'artifact:1', name: '报告.md', artifactType: 'report', visibility: 'VISIBLE' },
} as RuntimeEvent;

class FakeSource implements RuntimeDataSource {
  readonly updates: Array<{ sessionId: string; patch: SessionUpdatePatch }> = [];
  readonly deleted: string[] = [];
  readonly calls: ListSessionsOptions[] = [];
  lifecycle = true;
  constructor(public sessions: SessionSummary[] = baseSessions.map((session) => ({ ...session }))) {}

  async listSessions(options: ListSessionsOptions = {}): Promise<SessionPage> {
    this.calls.push({ ...options });
    const q = options.q?.toLocaleLowerCase();
    const archived = options.archived === true;
    const sessions = this.sessions
      .filter((session) => (session.archived === true) === archived)
      .filter((session) => !q || session.title.toLocaleLowerCase().includes(q))
      .sort((left, right) => Number(right.pinned === true) - Number(left.pinned === true)
        || right.updatedAt.localeCompare(left.updatedAt));
    return { sessions, hasMore: false, capabilities: { sessionLifecycle: this.lifecycle } };
  }

  async createSession(): Promise<SessionSummary> {
    return { sessionId: 'session-new', title: '新建对话', updatedAt: '', runCount: 0 };
  }

  async updateSession(sessionId: string, patch: SessionUpdatePatch): Promise<SessionSummary> {
    this.updates.push({ sessionId, patch });
    const current = this.sessions.find((session) => session.sessionId === sessionId);
    if (!current) throw new Error('未找到请求的会话。');
    const next = {
      ...current,
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
      ...(patch.archived !== undefined ? { archived: patch.archived } : {}),
    };
    this.sessions = this.sessions.map((session) => session.sessionId === sessionId ? next : session);
    return next;
  }

  async deleteSession(sessionId: string): Promise<DeleteSessionResult> {
    this.deleted.push(sessionId);
    this.sessions = this.sessions.filter((session) => session.sessionId !== sessionId);
    return { sessionId, deleted: true, runCount: 1, fileCount: 2, artifactCount: 1 };
  }

  async getConversation(sessionId: string): Promise<ConversationSnapshot> {
    const session = this.sessions.find((item) => item.sessionId === sessionId);
    if (!session) throw new Error('未找到请求的会话。');
    const replay: RunReplay = { run, events: [artifactEvent] };
    return { session, replays: [replay], hasMore: false };
  }

  async listAgents() { return []; }
  async startRun(): Promise<RunSummary> { return run; }
  async cancelRun(runId: string) { return { runId, status: 'CANCELLING' as const, accepted: true }; }
  async subscribeRunEvents(): Promise<void> { return; }
  async listRuns() { return [run]; }
  async getRunReplay(): Promise<RunReplay> { return { run, events: [artifactEvent] }; }
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + decodeURIComponent(location.search)}</output>;
}

function Harness({ source, activeSessionId = 'session-1', initialEntry = '/c/session-1', onToggle = vi.fn(), onCreate = vi.fn(), onSelect = vi.fn(), onLoadMore }: {
  source: FakeSource;
  activeSessionId?: string;
  initialEntry?: string;
  onToggle?(): void;
  onCreate?(): void;
  onSelect?(sessionId: string): void;
  onLoadMore?(): void;
}) {
  const [query, setQuery] = useState('');
  return <MemoryRouter initialEntries={[initialEntry]}>
    <RuntimeProvider dataSource={source}>
      <SessionSidebar sessions={source.sessions} activeSessionId={activeSessionId} collapsed={false}
        searchQuery={query} onSearchQueryChange={setQuery}
        onToggle={onToggle} onCreate={onCreate} onSelect={onSelect} onLoadMore={onLoadMore} />
      <LocationProbe />
    </RuntimeProvider>
  </MemoryRouter>;
}

describe('SessionSidebar', () => {
  beforeEach(() => {
    window.localStorage.removeItem('runtime-active-session-id');
    window.sessionStorage.removeItem('runtime-active-session-id');
  });

  it('提供新建对话、当前选中态和会话切换', async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    const onSelect = vi.fn();
    render(<Harness source={new FakeSource()} onCreate={onCreate} onSelect={onSelect} />);

    expect(await screen.findByRole('button', { name: /课程反馈行动建议/ })).toHaveClass('wb-session-active');
    expect(screen.getByRole('button', { name: /课程反馈行动建议/ })).toHaveAttribute('aria-current', 'page');
    await user.click(screen.getByRole('button', { name: '新建对话' }));
    await user.click(screen.getByRole('button', { name: /下周课程设计讨论/ }));
    expect(onCreate).toHaveBeenCalledOnce();
    expect(onSelect).toHaveBeenCalledWith('session-2');
  });

  it('收起后仍保留可发现的导航展开入口', () => {
    render(<MemoryRouter><RuntimeProvider dataSource={new FakeSource()}>
      <SessionSidebar sessions={baseSessions} activeSessionId="session-1" collapsed onToggle={vi.fn()} onCreate={vi.fn()} onSelect={vi.fn()} />
    </RuntimeProvider></MemoryRouter>);
    expect(screen.getByRole('button', { name: '展开会话导航' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '新建对话' })).not.toBeInTheDocument();
  });

  it('打开菜单后行内重命名，Enter 保存并更新标题', async () => {
    const user = userEvent.setup();
    const source = new FakeSource();
    render(<Harness source={source} />);

    const row = (await screen.findByRole('button', { name: /课程反馈行动建议/ })).parentElement!;
    await user.click(await within(row).findByRole('button', { name: '会话操作' }));
    await user.click(screen.getByRole('menuitem', { name: '重命名' }));
    const input = screen.getByRole('textbox', { name: '重命名会话' });
    expect(input).toHaveFocus();
    await user.clear(input);
    await user.type(input, '课程运营复盘{Enter}');

    await waitFor(() => expect(source.updates).toContainEqual({ sessionId: 'session-1', patch: { title: '课程运营复盘' } }));
    expect(await screen.findByRole('button', { name: /课程运营复盘/ })).toBeInTheDocument();
  });

  it('置顶后排到最前，取消置顶恢复原顺序', async () => {
    const user = userEvent.setup();
    const source = new FakeSource();
    render(<Harness source={source} />);

    const secondRow = (await screen.findByRole('button', { name: /下周课程设计讨论/ })).parentElement!;
    await user.click(await within(secondRow).findByRole('button', { name: '会话操作' }));
    await user.click(screen.getByRole('menuitem', { name: '置顶' }));

    await waitFor(() => {
      const titles = screen.getAllByRole('button', { name: /课程|下周/ }).map((button) => button.textContent ?? '');
      expect(titles[0]).toContain('下周课程设计讨论');
    });

    const firstRow = screen.getByRole('button', { name: /下周课程设计讨论/ }).parentElement!;
    await user.click(await within(firstRow).findByRole('button', { name: '会话操作' }));
    await user.click(screen.getByRole('menuitem', { name: '取消置顶' }));
    await waitFor(() => expect(screen.getAllByRole('button', { name: /课程|下周/ })[0].textContent).toContain('课程反馈行动建议'));
  });

  it('归档后最近列表消失，侧栏“归档”入口进入独立归档路由', async () => {
    const user = userEvent.setup();
    render(<Harness source={new FakeSource()} />);

    const row = (await screen.findByRole('button', { name: /课程反馈行动建议/ })).parentElement!;
    await user.click(await within(row).findByRole('button', { name: '会话操作' }));
    await user.click(screen.getByRole('menuitem', { name: '归档' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: /课程反馈行动建议/ })).not.toBeInTheDocument());
    // 侧栏不再切换本地归档视图；归档工作区由 /archive 页面自己加载数据。
    await user.click(screen.getByRole('link', { name: /归档/ }));
    expect(screen.getByTestId('location')).toHaveTextContent('/archive?state=archive');
  });

  it('删除二次确认展示运行/文件/产物计数，确认后移除并跳回 /', async () => {
    const user = userEvent.setup();
    const source = new FakeSource();
    render(<Harness source={source} />);

    const row = (await screen.findByRole('button', { name: /课程反馈行动建议/ })).parentElement!;
    await user.click(await within(row).findByRole('button', { name: '会话操作' }));
    await user.click(screen.getByRole('menuitem', { name: '删除会话' }));

    const dialog = await screen.findByRole('dialog', { name: '删除会话？' });
    expect(await within(dialog).findByText('将删除 1 次运行、2 个文件与 1 个产物。此操作不可恢复。')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '删除会话' }));

    await waitFor(() => expect(source.deleted).toEqual(['session-1']));
    // 删除完成后跳 "/" 是异步导航：source.deleted 先落账，路由跳转可能晚一拍，必须用 waitFor 等待。
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/));
    // userEvent 交互在并行负载下可能超过默认 5s，单独放宽该用例的 per-test 超时。
  }, 15_000);

  it('搜索 250ms 防抖后请求服务端并写入 URL，清空立即恢复', async () => {
    render(<Harness source={new FakeSource()} />);
    await screen.findByRole('button', { name: /课程反馈行动建议/ });

    const searchbox = await screen.findByRole('searchbox', { name: '按标题搜索会话' });
    fireEvent.change(searchbox, { target: { value: '课程设计' } });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('?q=课程设计'), { timeout: 1500 });
    await waitFor(() => expect(screen.queryByRole('button', { name: /课程反馈行动建议/ })).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: /下周课程设计讨论/ })).toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox', { name: '按标题搜索会话' }), { target: { value: '' } });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/c\/session-1$/));
    expect(await screen.findByRole('button', { name: /课程反馈行动建议/ })).toBeInTheDocument();
  });

  it('连续输入只在防抖结束后发出一次搜索请求', async () => {
    const source = new FakeSource();
    render(<Harness source={source} />);
    await screen.findByRole('button', { name: /课程反馈行动建议/ });
    const searchbox = await screen.findByRole('searchbox', { name: '按标题搜索会话' });
    const before = source.calls.length;

    fireEvent.change(searchbox, { target: { value: '课' } });
    fireEvent.change(searchbox, { target: { value: '课程' } });
    fireEvent.change(searchbox, { target: { value: '课程设计' } });

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('?q=课程设计'), { timeout: 1500 });
    const searched = source.calls.slice(before).filter((options) => options.q);
    expect(searched).toHaveLength(1);
    expect(searched[0]).toMatchObject({ q: '课程设计', archived: false, limit: 20 });
  });

  it('刷新时从 URL 恢复 q 并保留检查器参数', async () => {
    render(<Harness source={new FakeSource()} initialEntry="/c/session-1?q=%E8%AF%BE%E7%A8%8B%E8%AE%BE%E8%AE%A1&panel=artifact&artifactId=a-1" />);

    const searchbox = await screen.findByRole('searchbox', { name: '按标题搜索会话' });
    await waitFor(() => expect(searchbox).toHaveValue('课程设计'));
    expect(screen.getByTestId('location')).toHaveTextContent('?q=课程设计&panel=artifact&artifactId=a-1');
    expect(screen.getByRole('link', { name: /归档/ })).toHaveAttribute('href', '/archive?state=archive');
  });

  it('搜索只写 q，不把归档状态写进会话 URL', async () => {
    render(<Harness source={new FakeSource()} initialEntry="/c/session-1?panel=artifact" />);
    const searchbox = await screen.findByRole('searchbox', { name: '按标题搜索会话' });

    fireEvent.change(searchbox, { target: { value: '课程' } });

    await waitFor(() => {
      const location = screen.getByTestId('location').textContent ?? '';
      expect(location).toContain('q=课程');
      expect(location).toContain('panel=artifact');
      expect(location).not.toContain('archived');
    });
  });

  it('首次加载显示加载态而不是空态', async () => {
    const source = new FakeSource([]);
    let resolveList: ((page: SessionPage) => void) | undefined;
    vi.spyOn(source, 'listSessions').mockImplementationOnce(() => new Promise<SessionPage>((resolve) => { resolveList = resolve; }));
    render(<Harness source={source} activeSessionId="" />);

    expect(await screen.findByText('正在加载会话…')).toBeInTheDocument();
    expect(screen.queryByText('暂无会话')).not.toBeInTheDocument();

    resolveList?.({ sessions: [], hasMore: false, capabilities: { sessionLifecycle: true } });
    expect(await screen.findByText('暂无会话')).toBeInTheDocument();
  });

  it('列表加载失败显示统一错误并可重试', async () => {
    const user = userEvent.setup();
    const source = new FakeSource([]);
    const listSessions = vi.spyOn(source, 'listSessions').mockRejectedValueOnce(
      new AppError({ status: 404, code: 'NOT_FOUND', message: '不存在', retryable: false }),
    );
    render(<Harness source={source} activeSessionId="" />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('无法加载会话列表，请稍后重试。');
    await user.click(within(alert).getByRole('button', { name: '重试' }));

    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(await screen.findByText('暂无会话')).toBeInTheDocument();
    expect(listSessions).toHaveBeenCalledTimes(2);
  });

  it('sessionLifecycle=false 时隐藏搜索、菜单与归档开关，列表仍可用', async () => {
    const source = new FakeSource();
    source.lifecycle = false;
    render(<Harness source={source} />);

    expect(await screen.findByRole('button', { name: /课程反馈行动建议/ })).toBeInTheDocument();
    expect(screen.queryByRole('searchbox', { name: '按标题搜索会话' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '会话操作' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '显示归档会话' })).not.toBeInTheDocument();
  });

  it('未落账的壳会话即使启用生命周期也不显示会话操作菜单', async () => {
    const source = new FakeSource([
      { sessionId: 'session-shell', title: '未落账会话', updatedAt: '', runCount: 0, localOnly: true },
      ...baseSessions.map((session) => ({ ...session })),
    ]);
    render(<Harness source={source} />);

    const shellRow = (await screen.findByRole('button', { name: /未落账会话/ })).parentElement!;
    expect(within(shellRow).queryByRole('button', { name: '会话操作' })).not.toBeInTheDocument();
    const ledgerRow = (await screen.findByRole('button', { name: /课程反馈行动建议/ })).parentElement!;
    expect(await within(ledgerRow).findByRole('button', { name: '会话操作' })).toBeInTheDocument();
    expect(within(shellRow).queryByRole('button', { name: '会话操作' })).not.toBeInTheDocument();
  });

  it('更新失败时回滚标题并显示错误', async () => {
    const user = userEvent.setup();
    const source = new FakeSource();
    vi.spyOn(source, 'updateSession').mockRejectedValueOnce(new Error('网络不可用，修改未保存'));
    render(<Harness source={source} />);

    const row = (await screen.findByRole('button', { name: /课程反馈行动建议/ })).parentElement!;
    await user.click(await within(row).findByRole('button', { name: '会话操作' }));
    await user.click(screen.getByRole('menuitem', { name: '重命名' }));
    const input = screen.getByRole('textbox', { name: '重命名会话' });
    await user.clear(input);
    await user.type(input, '不会保存{Enter}');

    expect(await screen.findByText('网络不可用，修改未保存')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '重命名会话' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /不会保存/ })).not.toBeInTheDocument();
  });
});
