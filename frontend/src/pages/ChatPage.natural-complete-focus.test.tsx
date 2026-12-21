import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { App } from '@/app/App';
import { AuthContext, type AuthContextValue } from '@/app/auth-context';
import type {
  CancelRunResult, ConversationSnapshot, DeleteSessionResult, RunReplay, RunSummary,
  RuntimeEvent, SessionPage, SessionSummary, StartRunCommand,
} from '@/domain/runtime/types';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import { requestContinuationFocus, clearContinuationEntry } from '@/features/home/resumeFocus';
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
  sessionId: 'session-natural-focus', title: '自然完成焦点', updatedAt: '2026-12-17T00:00:00Z', runCount: 1,
};
const runningRun: RunSummary = {
  runId: 'run-natural-focus', sessionId: session.sessionId, requestId: 'request-natural-focus',
  agentId: 'research-react-agent', task: '直接回答一个问题', status: 'RUNNING',
  startedAt: '2026-12-17T00:00:00Z', isHistorical: false,
};
const startedEvent: RuntimeEvent = {
  schemaVersion: 'v1', eventId: 'natural-focus-started', sequence: 1, eventType: 'RUN_STARTED',
  occurredAt: '2026-12-17T00:00:00Z', sessionId: session.sessionId, runId: runningRun.runId,
  requestId: runningRun.requestId, agentId: runningRun.agentId,
  payload: { status: 'RUNNING', task: runningRun.task },
};
const replay: RunReplay = { run: runningRun, events: [startedEvent] };

function llmResponseEvent(): RuntimeEvent {
  return {
    schemaVersion: 'v1', eventId: 'natural-focus-response', sequence: 2, eventType: 'LLM_RESPONSE',
    occurredAt: '2026-12-17T00:00:01Z', sessionId: session.sessionId, runId: runningRun.runId,
    requestId: runningRun.requestId, agentId: runningRun.agentId,
    payload: { llmInvocationId: 'llm-1', scene: 'react_tool_ask', text: '先核对一下。', toolCallCount: 1 },
  };
}

function completedEvent(): RuntimeEvent {
  return {
    schemaVersion: 'v1', eventId: 'natural-focus-completed', sequence: 3, eventType: 'RUN_COMPLETED',
    occurredAt: '2026-12-17T00:00:02Z', sessionId: session.sessionId, runId: runningRun.runId,
    requestId: runningRun.requestId, agentId: runningRun.agentId,
    payload: { status: 'COMPLETED', summary: '完成' },
  };
}

/** 模拟首页续接进入后的 SSE：运行自然完成，期间没有工具步骤（摘要节点是 [role=status] span）。 */
class NaturalFocusSource implements RuntimeDataSource {
  attachListener?: (event: RuntimeEvent) => void;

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
  async cancelRun(runId: string): Promise<CancelRunResult> {
    return { runId, status: 'CANCELLING', accepted: true };
  }
  async revertRun(runId: string) { return { revertedRunIds: [runId], count: 1 }; }
  async subscribeRunEvents(): Promise<void> { return; }
  async attachRunEvents(_runId: string, listener: (event: RuntimeEvent) => void): Promise<void> {
    this.attachListener = listener;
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

describe('ChatPage 运行自然完成后的焦点（C2）', () => {
  beforeEach(() => {
    window.localStorage.removeItem('runtime-active-session-id');
    window.sessionStorage.removeItem('runtime-active-session-id');
    clearContinuationEntry();
  });

  it('首页续接聚焦的状态节点随摘要键卸载后，焦点回 #task-input', async () => {
    const restoreViewport = setDesktopViewport();
    try {
      const source = new NaturalFocusSource();
      requestContinuationFocus('running', runningRun.runId);
      renderPage(source);

      const input = await screen.findByLabelText('消息', {}, { timeout: 5_000 });
      await waitFor(() => expect(source.attachListener).toBeDefined());
      await waitFor(() => {
        const status = document.querySelector<HTMLElement>('[data-run-id] [role="status"]');
        expect(status).not.toBeNull();
        expect(status).toHaveFocus();
      });

      act(() => source.emit(llmResponseEvent()));
      act(() => source.emit(completedEvent()));
      await waitFor(() => expect(input).toHaveFocus(), { timeout: 1_000 });
      expect(document.activeElement).not.toBe(document.body);
    } finally {
      restoreViewport();
    }
  }, 15_000);

  it('完成前用户已把焦点移到输入框时不抢焦', async () => {
    const restoreViewport = setDesktopViewport();
    try {
      const source = new NaturalFocusSource();
      const user = userEvent.setup();
      requestContinuationFocus('running', runningRun.runId);
      renderPage(source);

      const input = await screen.findByLabelText('消息', {}, { timeout: 5_000 });
      await waitFor(() => expect(source.attachListener).toBeDefined());
      await waitFor(() => {
        const status = document.querySelector<HTMLElement>('[data-run-id] [role="status"]');
        expect(status).not.toBeNull();
        expect(status).toHaveFocus();
      });

      await user.click(input);
      expect(input).toHaveFocus();

      act(() => source.emit(llmResponseEvent()));
      act(() => source.emit(completedEvent()));
      await waitFor(() => expect(document.querySelector('[data-run-summary]')).not.toBeNull());
      expect(input).toHaveFocus();
    } finally {
      restoreViewport();
    }
  }, 15_000);
});
