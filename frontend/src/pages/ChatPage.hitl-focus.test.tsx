import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { App } from '@/app/App';
import { AuthContext, type AuthContextValue } from '@/app/auth-context';
import type {
  CancelRunResult, ConversationSnapshot, DeleteSessionResult, RunReplay, RunSummary,
  RuntimeEvent, SessionPage, SessionSummary, StartRunCommand, UserInputRequest,
} from '@/domain/runtime/types';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import { demoAgents } from '@/mocks/runtime-fixtures';

vi.mock('@/features/runtime-workspace/RuntimeWorkspace', () => ({
  RuntimeWorkspace: () => <div data-testid="mock-workspace">运行详情已加载</div>,
}));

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
  sessionId: 'session-hitl-focus', title: 'HITL 焦点', updatedAt: '2026-12-13T00:00:10Z', runCount: 2,
};

const waitingRun: RunSummary = {
  runId: 'run-hitl-focus', sessionId: session.sessionId, requestId: 'request-hitl-focus',
  agentId: 'research-react-agent', task: '统计本月新增用户', status: 'WAITING_USER_INPUT',
  startedAt: '2026-12-13T00:00:00Z', finishedAt: '2026-12-13T00:00:08Z', isHistorical: true,
};

const resumedRun: RunSummary = {
  runId: 'run-resumed-focus', sessionId: session.sessionId, requestId: 'resume-focus',
  agentId: 'research-react-agent', task: '', status: 'RUNNING',
  startedAt: '2026-12-13T00:00:09Z', isHistorical: false,
};

function waitingEvent(): RuntimeEvent {
  return {
    schemaVersion: 'v1', eventId: 'hitl-focus-waiting', sequence: 2, eventType: 'RUN_WAITING_USER_INPUT',
    occurredAt: '2026-12-13T00:00:08Z', sessionId: session.sessionId, runId: waitingRun.runId,
    requestId: waitingRun.requestId, agentId: waitingRun.agentId,
    payload: {
      status: 'WAITING_USER_INPUT',
      requestId: 'ui_focus_1',
      kind: 'QUESTION',
      question: '要用哪个口径统计本月新增用户？',
      options: [{ id: 'opt_1', label: '按注册时间' }],
      allowFreeText: true,
    },
  };
}

const replay: RunReplay = {
  run: waitingRun,
  events: [
    {
      schemaVersion: 'v1', eventId: 'hitl-focus-started', sequence: 1, eventType: 'RUN_STARTED',
      occurredAt: '2026-12-13T00:00:00Z', sessionId: session.sessionId, runId: waitingRun.runId,
      requestId: waitingRun.requestId, agentId: waitingRun.agentId,
      payload: { status: 'RUNNING', task: waitingRun.task },
    },
    waitingEvent(),
  ],
};

const pendingRequest: UserInputRequest = {
  requestId: 'ui_focus_1', runId: waitingRun.runId, sessionId: session.sessionId, kind: 'QUESTION',
  question: '要用哪个口径统计本月新增用户？', options: [{ id: 'opt_1', label: '按注册时间' }],
  allowFreeText: true, status: 'PENDING',
};

class HitlFocusSource implements RuntimeDataSource {
  resumed = false;

  async listSessions(): Promise<SessionPage> {
    return { sessions: [session], hasMore: false, capabilities: { sessionLifecycle: true } };
  }
  async createSession(): Promise<SessionSummary> { return session; }
  async updateSession(): Promise<SessionSummary> { return session; }
  async deleteSession(sessionId: string): Promise<DeleteSessionResult> {
    return { sessionId, deleted: true, runCount: 0, fileCount: 0, artifactCount: 0 };
  }
  async getConversation(): Promise<ConversationSnapshot> {
    return { session, replays: [replay], hasMore: false };
  }
  async listAgents() { return demoAgents; }
  async startRun(command: StartRunCommand): Promise<RunSummary> {
    return { ...waitingRun, sessionId: command.sessionId, task: command.task };
  }
  async cancelRun(runId: string): Promise<CancelRunResult> {
    return { runId, status: 'CANCELLED', accepted: true };
  }
  async revertRun(runId: string) { return { revertedRunIds: [runId], count: 1 }; }
  async subscribeRunEvents(): Promise<void> { return; }
  async listRuns(): Promise<RunSummary[]> {
    return this.resumed ? [waitingRun, resumedRun] : [waitingRun];
  }
  async getRunReplay(runId: string): Promise<RunReplay> {
    return runId === resumedRun.runId ? { run: resumedRun, events: [] } : replay;
  }
  async listUserInputs(): Promise<UserInputRequest[]> { return [pendingRequest]; }
  async answerUserInput() {
    this.resumed = true;
    return { requestId: 'ui_focus_1', status: 'ANSWERED' as const, resumeRequestId: 'resume_focus' };
  }
  async resumeUserInput(): Promise<RunSummary> {
    this.resumed = true;
    return resumedRun;
  }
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

describe('ChatPage HITL 回答后焦点（T-20261213-173 B7）', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('提交成功后自动打开运行详情不抢 composer，焦点保持在 #task-input', async () => {
    const user = userEvent.setup();
    renderPage(new HitlFocusSource());

    const dock = await screen.findByTestId('user-input-dock', {}, { timeout: 5_000 });
    expect(dock).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /按注册时间/ }));
    await user.click(screen.getByRole('button', { name: '提交回答' }));

    // Dock 消失、运行详情自动打开，composer 挂载。
    await waitFor(() => expect(screen.queryByTestId('user-input-dock')).not.toBeInTheDocument());
    expect(await screen.findByText('运行详情')).toBeInTheDocument();
    const textarea = await screen.findByLabelText('消息');

    await waitFor(() => expect(textarea).toHaveFocus(), { timeout: 3_000 });
    // 观察窗内保持：自动打开的详情不再把焦点带回其关闭控件/body。
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 150)); });
    expect(textarea).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);
  }, 15_000);
});
