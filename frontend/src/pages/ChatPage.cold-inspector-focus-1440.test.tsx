import { render, screen, waitFor, within } from '@testing-library/react';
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

// T-20261216-250：用异步 mock 工厂模拟 React.lazy 首次解析被延迟，确保先渲染 Suspense fallback。
const gate = vi.hoisted(() => {
  let resolveGate: (() => void) | null = null;
  let pending: Promise<void> | null = null;
  return {
    reset() {
      pending = new Promise<void>((resolve) => { resolveGate = resolve; });
    },
    wait() {
      return pending ?? Promise.resolve();
    },
    release() {
      resolveGate?.();
      resolveGate = null;
      pending = null;
    },
  };
});

vi.mock('@/features/runtime-workspace/RuntimeWorkspace', async () => {
  await gate.wait();
  return {
    RuntimeWorkspace: () => (
      <div data-testid="lazy-workspace">
        <button type="button" aria-label="关闭运行详情">关闭</button>
        <div>运行详情已加载</div>
      </div>
    ),
  };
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
  sessionId: 'session-cold-focus-1440', title: '检查器冷加载焦点', updatedAt: '2026-12-16T00:00:10Z', runCount: 1,
};
const run: RunSummary = {
  runId: 'run-cold-focus-1440', sessionId: session.sessionId, requestId: 'request-cold-focus-1440',
  agentId: 'research-react-agent', task: '读取并汇总报告', status: 'COMPLETED',
  startedAt: '2026-12-16T00:00:00Z', finishedAt: '2026-12-16T00:00:10Z', summary: '报告已读取。', isHistorical: true,
};
const events: RuntimeEvent[] = [
  { schemaVersion: 'v1', eventId: 'cold-1440-evt-1', sequence: 1, eventType: 'RUN_STARTED', occurredAt: '2026-12-16T00:00:00Z',
    sessionId: session.sessionId, runId: run.runId, requestId: run.requestId, agentId: run.agentId,
    payload: { status: 'RUNNING', task: run.task } },
  { schemaVersion: 'v1', eventId: 'cold-1440-evt-2', sequence: 2, eventType: 'RUN_COMPLETED', occurredAt: '2026-12-16T00:00:10Z',
    sessionId: session.sessionId, runId: run.runId, requestId: run.requestId, agentId: run.agentId,
    payload: { status: 'COMPLETED', summary: '报告已读取。' } },
];
const replay: RunReplay = { run, events };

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

class ColdFocusSource implements RuntimeDataSource {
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

describe('ChatPage 检查器冷加载焦点移交（1440 桌面 docked）', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    gate.reset();
  });

  it('fallback 获焦关闭按钮被懒加载 RuntimeWorkspace 替换后，焦点仍在 docked 检查器内而不落 body', async () => {
    const restoreViewport = setViewportWidth(1440);
    try {
      const user = userEvent.setup();
      render(
        <AuthContext.Provider value={authenticated}>
          <MemoryRouter initialEntries={[`/c/${session.sessionId}`]}>
            <App dataSource={new ColdFocusSource()} />
          </MemoryRouter>
        </AuthContext.Provider>,
      );

      await screen.findByText('读取并汇总报告', {}, { timeout: 10_000 });
      await user.click(screen.getByRole('button', { name: '打开检查器' }));

      // 懒加载未解析：docked 面板（无 aria-modal/scrim）先渲染 fallback，关闭按钮获焦。
      const dialog = await screen.findByRole('dialog', { name: '运行详情' }, { timeout: 5_000 });
      expect(dialog).not.toHaveAttribute('aria-modal');
      expect(screen.queryByTestId('inspector-scrim')).not.toBeInTheDocument();
      expect(dialog).toHaveClass('wb-inspector-panel-docked');
      const fallbackClose = within(dialog).getByRole('button', { name: '关闭运行详情' });
      await waitFor(() => expect(fallbackClose).toHaveFocus());
      expect(screen.queryByTestId('lazy-workspace')).not.toBeInTheDocument();

      // 懒加载解析：fallback 卸载替换掉获焦按钮，焦点必须移交到检查器内部的关闭按钮。
      gate.release();
      expect(await screen.findByTestId('lazy-workspace', {}, { timeout: 5_000 })).toBeInTheDocument();
      const loadedClose = within(dialog).getByRole('button', { name: '关闭运行详情' });
      expect(loadedClose).not.toBe(fallbackClose);
      await waitFor(() => expect(loadedClose).toHaveFocus());
      expect(document.activeElement).not.toBe(document.body);
      expect(dialog.contains(document.activeElement)).toBe(true);
    } finally {
      gate.release();
      restoreViewport();
    }
  }, 15_000);
});
