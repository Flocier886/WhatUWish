import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
  sessionId: 'session-stop-focus', title: '停止焦点', updatedAt: '2026-12-14T00:00:00Z', runCount: 1,
};
const runningRun: RunSummary = {
  runId: 'run-stop-focus', sessionId: session.sessionId, requestId: 'request-stop-focus',
  agentId: 'research-react-agent', task: '请写一份长报告', status: 'RUNNING',
  startedAt: '2026-12-14T00:00:00Z', isHistorical: false,
};
const startedEvent: RuntimeEvent = {
  schemaVersion: 'v1', eventId: 'stop-focus-started', sequence: 1, eventType: 'RUN_STARTED',
  occurredAt: '2026-12-14T00:00:00Z', sessionId: session.sessionId, runId: runningRun.runId,
  requestId: runningRun.requestId, agentId: runningRun.agentId,
  payload: { status: 'RUNNING', task: runningRun.task },
};
const replay: RunReplay = { run: runningRun, events: [startedEvent] };

function cancelledEvent(): RuntimeEvent {
  return {
    schemaVersion: 'v1', eventId: 'stop-focus-cancelled', sequence: 2, eventType: 'RUN_CANCELLED',
    occurredAt: '2026-12-14T00:00:02Z', sessionId: session.sessionId, runId: runningRun.runId,
    requestId: runningRun.requestId, agentId: runningRun.agentId,
    payload: { status: 'CANCELLED', message: '运行已由用户停止' },
  };
}

/** 模拟真实 SSE：停止受理后由服务端推送 RUN_CANCELLED 终态。 */
class StopFocusSource implements RuntimeDataSource {
  readonly cancelRun = vi.fn(async (runId: string): Promise<CancelRunResult> => {
    if (this.cancelError) throw this.cancelError;
    return { runId, status: 'CANCELLING', accepted: true };
  });
  attachListener?: (event: RuntimeEvent) => void;
  cancelError?: unknown;

  constructor(cancelError?: unknown) { this.cancelError = cancelError; }

  async listSessions(): Promise<SessionPage> {
    return { sessions: [session], hasMore: false, capabilities: { sessionLifecycle: true } };
  }
  async createSession(): Promise<SessionSummary> { return session; }
  async updateSession(): Promise<SessionSummary> { return session; }
  async deleteSession(sessionId: string): Promise<DeleteSessionResult> {
    return { sessionId, deleted: true, runCount: 1, fileCount: 0, artifactCount: 0 };
  }
  async getConversation(): Promise<ConversationSnapshot> {
    return { session, replays: [replay], hasMore: false };
  }
  async listAgents() { return demoAgents; }
  async startRun(command: StartRunCommand): Promise<RunSummary> {
    return { ...runningRun, sessionId: command.sessionId, task: command.task };
  }
  async revertRun(runId: string) { return { revertedRunIds: [runId], count: 1 }; }
  async subscribeRunEvents(): Promise<void> { return; }
  async attachRunEvents(_runId: string, listener: (event: RuntimeEvent) => void): Promise<void> {
    this.attachListener = listener;
    // 保持连接打开，模拟真实 SSE 直到终态事件到达。
    return new Promise<void>(() => undefined);
  }
  async listRuns(): Promise<RunSummary[]> { return [runningRun]; }
  async getRunReplay(): Promise<RunReplay> { return replay; }

  emit(event: RuntimeEvent) { this.attachListener?.(event); }
}

function renderPage(source: RuntimeDataSource) {
  return render(
    <AuthContext.Provider value={authenticated}>
      <MemoryRouter initialEntries={[`/c/${session.sessionId}`]}>
        <App dataSource={source} />
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}

/** 1440 桌面布局：检查器停靠，不与输入区争夺焦点。 */
function setDesktopViewport() {
  const original = window.matchMedia;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: query.includes('min-width: 901px'), media: query, onchange: null,
      addEventListener: () => undefined, removeEventListener: () => undefined,
      addListener: () => undefined, removeListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
  return () => Object.defineProperty(window, 'matchMedia', {
    configurable: true, writable: true, value: original,
  });
}

describe('ChatPage 停止运行后焦点（T-20261214-176）', () => {
  beforeEach(() => {
    window.localStorage.removeItem('runtime-active-session-id');
    window.sessionStorage.removeItem('runtime-active-session-id');
  });

  it('服务端确认 CANCELLED 后 ≤1s 焦点回 #task-input 并保持，草稿不丢', async () => {
    const restoreViewport = setDesktopViewport();
    try {
      const source = new StopFocusSource();
      const user = userEvent.setup();
      renderPage(source);

      const input = await screen.findByLabelText('消息', {}, { timeout: 5_000 });
      await waitFor(() => expect(source.attachListener).toBeDefined());
      // 自动打开的检查器可能抢走输入焦点；用受控 change 写入草稿，验证停止后原值仍在。
      fireEvent.change(input, { target: { value: '停止后继续改目标' } });
      expect(input).toHaveValue('停止后继续改目标');

      const stop = await screen.findByRole('button', { name: '停止运行' });
      await user.click(stop);
      expect(source.cancelRun).toHaveBeenCalledWith(runningRun.runId);

      // 停止请求在途：不抢焦点。
      expect(input).not.toHaveFocus();

      act(() => source.emit(cancelledEvent()));
      await waitFor(() => expect(input).toHaveFocus(), { timeout: 1_000 });
      expect(input).toHaveValue('停止后继续改目标');

      // 保持：观察窗内不被 BODY 或检查器关闭流程抢走。
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 120)); });
      expect(input).toHaveFocus();
      expect(document.activeElement).not.toBe(document.body);
    } finally {
      restoreViewport();
    }
  }, 15_000);

  it('停止失败时焦点落在可操作错误控件，不丢到 BODY', async () => {
    const restoreViewport = setDesktopViewport();
    try {
      const source = new StopFocusSource(new AppError({
        status: 0, code: 'NETWORK_ERROR', message: '网络不可用，停止请求未发送。', retryable: true, action: 'RETRY',
      }));
      const user = userEvent.setup();
      renderPage(source);

      const stop = await screen.findByRole('button', { name: '停止运行' }, { timeout: 5_000 });
      await user.click(stop);

      const retry = await screen.findByRole('button', { name: '重试停止' });
      await waitFor(() => expect(retry).toHaveFocus());
      expect(document.activeElement).not.toBe(document.body);
    } finally {
      restoreViewport();
    }
  }, 15_000);
});
