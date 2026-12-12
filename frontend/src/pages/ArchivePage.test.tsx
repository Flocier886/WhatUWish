import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { RuntimeProvider } from '@/app/RuntimeProvider';
import { AuthContext, type AuthContextValue } from '@/app/auth-context';
import type {
  CancelRunResult, ConversationSnapshot, DeleteSessionResult, RunReplay, RunSummary, SessionPage, SessionSummary,
} from '@/domain/runtime/types';
import type { ListSessionsOptions, RuntimeDataSource, SessionUpdatePatch } from '@/gateways/RuntimeDataSource';
import { ArchivePage } from './ArchivePage';

const recent: SessionSummary[] = [
  { sessionId: 'recent-1', title: '最近任务', updatedAt: '2026-12-05T08:00:00Z', runCount: 2 },
];
const archived: SessionSummary[] = [
  { sessionId: 'arch-1', title: '季度复盘', latestSummaryText: '上一季度的结论', updatedAt: '2026-12-01T08:00:00Z', runCount: 3, archived: true },
  { sessionId: 'arch-2', title: '旧项目交付', latestSummaryText: '已交付', updatedAt: '2026-11-20T08:00:00Z', runCount: 1, archived: true },
];

class ArchiveSource implements RuntimeDataSource {
  updates: Array<{ sessionId: string; patch: SessionUpdatePatch }> = [];

  async listSessions(options: ListSessionsOptions = {}): Promise<SessionPage> {
    const q = options.q?.toLowerCase();
    const pool = options.archived === true ? archived : recent;
    return {
      sessions: pool.filter((session) => !q || `${session.title} ${session.latestSummaryText ?? ''}`.toLowerCase().includes(q)),
      hasMore: false,
      capabilities: { sessionLifecycle: true },
    };
  }

  async updateSession(sessionId: string, patch: SessionUpdatePatch): Promise<SessionSummary> {
    this.updates.push({ sessionId, patch });
    return { ...archived.find((session) => session.sessionId === sessionId)!, ...patch };
  }

  async createSession(): Promise<SessionSummary> { return recent[0]; }
  async deleteSession(sessionId: string): Promise<DeleteSessionResult> {
    return { sessionId, deleted: true, runCount: 0, fileCount: 0, artifactCount: 0 };
  }
  async getConversation(): Promise<ConversationSnapshot> {
    return { session: recent[0], replays: [], hasMore: false };
  }
  async listAgents() { return []; }
  async startRun(): Promise<RunSummary> { throw new Error('not used'); }
  async cancelRun(runId: string): Promise<CancelRunResult> { return { runId, status: 'CANCELLED', accepted: true }; }
  async revertRun(runId: string) { return { revertedRunIds: [runId], count: 1 }; }
  async subscribeRunEvents(): Promise<void> { return; }
  async listRuns() { return []; }
  async getRunReplay(): Promise<RunReplay> { return { run: {} as RunSummary, events: [] }; }
}

const noop = async () => undefined;
const authenticated: AuthContextValue = {
  status: 'authenticated',
  account: { userId: 'u-1', loginName: 'alice', nickname: 'Alice', role: 'USER' },
  accessToken: 'access-test',
  login: noop, register: noop, logout: noop, logoutAll: noop, changePassword: noop,
};

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + decodeURIComponent(location.search)}</output>;
}

function renderArchive(entry: string, source = new ArchiveSource()) {
  return render(<AuthContext.Provider value={authenticated}>
    <MemoryRouter initialEntries={[entry]}>
      <RuntimeProvider dataSource={source}>
        <ArchivePage dataSource={source} />
        <LocationProbe />
      </RuntimeProvider>
    </MemoryRouter>
  </AuthContext.Provider>);
}

describe('ArchivePage', () => {
  it('从 URL 恢复归档分段、计数与真实列表', async () => {
    renderArchive('/archive?state=archive');
    expect(await screen.findByRole('tab', { name: '归档 2' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: '最近 1' })).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: '归档会话' });
    expect(within(list).getByText('季度复盘')).toBeInTheDocument();
    expect(within(list).getByText('旧项目交付')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/archive?state=archive');
  });

  it('空归档计数为 0，返回最近会话更新 URL', async () => {
    const source = new ArchiveSource();
    source.listSessions = async (options: ListSessionsOptions = {}) => ({
      sessions: options.archived === true ? [] : recent,
      hasMore: false,
      capabilities: { sessionLifecycle: true },
    });
    renderArchive('/archive?state=archive', source);

    expect(await screen.findByRole('tab', { name: '归档 0' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '还没有归档会话' })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: '返回最近会话' }));

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/archive?state=recent'));
    const recentList = await screen.findByRole('list', { name: '最近会话' });
    expect(within(recentList).getByText('最近任务')).toBeInTheDocument();
  });

  it('搜索无结果单独成态，计数保持实际归档条数', async () => {
    const user = userEvent.setup();
    renderArchive('/archive?state=archive');

    await screen.findByRole('tab', { name: '归档 2' });
    await user.type(screen.getByRole('searchbox', { name: '搜索归档会话' }), '不存在');

    expect(await screen.findByRole('heading', { name: '没有匹配的归档会话' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '归档 2' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('q=不存在');

    await user.click(screen.getByRole('button', { name: '清除搜索' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: '没有匹配的归档会话' })).not.toBeInTheDocument());
    expect(screen.getByText('季度复盘')).toBeInTheDocument();
  });

  it('深链带 q 时恢复搜索并过滤归档列表', async () => {
    renderArchive('/archive?state=archive&q=季度');
    const searchbox = await screen.findByRole('searchbox', { name: '搜索归档会话' });
    expect(searchbox).toHaveValue('季度');
    expect(await screen.findByText('季度复盘')).toBeInTheDocument();
    expect(screen.queryByText('旧项目交付')).not.toBeInTheDocument();
  });

  it('恢复到最近调用会话更新并给出反馈', async () => {
    const user = userEvent.setup();
    const source = new ArchiveSource();
    renderArchive('/archive?state=archive', source);

    const row = (await screen.findByText('季度复盘')).closest('li')!;
    await user.click(within(row).getByRole('button', { name: '恢复到最近' }));

    await waitFor(() => expect(source.updates).toContainEqual({ sessionId: 'arch-1', patch: { archived: false } }));
    expect(await screen.findByText(/已把「季度复盘」恢复到最近/)).toBeInTheDocument();
  });
});
