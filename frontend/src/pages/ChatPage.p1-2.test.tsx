import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { App } from '@/app/App';
import { AuthContext, type AuthContextValue } from '@/app/auth-context';
import type {
  CancelRunResult, ConversationSnapshot, DeleteSessionResult, RunReplay, RunSummary,
  RuntimeEvent, SessionPage, SessionSummary, StartRunCommand, UserInputRequest,
} from '@/domain/runtime/types';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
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
  sessionId: 'session-p1-2', title: 'P1-2 续跑检查器', updatedAt: '2026-12-17T00:00:20Z', runCount: 2,
};

const waitingRun: RunSummary = {
  runId: 'run-p1-2-old', sessionId: session.sessionId, requestId: 'request-old',
  agentId: 'research-react-agent', task: '统计本月新增用户', status: 'WAITING_USER_INPUT',
  startedAt: '2026-12-17T00:00:00Z', finishedAt: '2026-12-17T00:00:08Z', isHistorical: true,
  tokenSummary: {
    promptTokens: 22000, completionTokens: 300, totalTokens: 22300,
    cachedPromptTokens: null, invocationCount: 2, failedInvocationCount: 0,
  },
};

const resumedRun: RunSummary = {
  runId: 'run-p1-2-new', sessionId: session.sessionId, requestId: 'request-new',
  agentId: 'research-react-agent', task: '', status: 'RUNNING',
  startedAt: '2026-12-17T00:00:12Z', isHistorical: false,
  tokenSummary: {
    promptTokens: 1200, completionTokens: 300, totalTokens: 1500,
    cachedPromptTokens: null, invocationCount: 1, failedInvocationCount: 0,
  },
};

function baseEvent(run: RunSummary, sequence: number, eventType: RuntimeEvent['eventType'], payload: RuntimeEvent['payload']): RuntimeEvent {
  return {
    schemaVersion: 'v1', eventId: `${run.runId}-evt-${sequence}`, sequence, eventType,
    occurredAt: `2026-12-17T00:00:${String(sequence).padStart(2, '0')}Z`,
    sessionId: run.sessionId, runId: run.runId, requestId: run.requestId, agentId: run.agentId,
    payload,
  };
}

const pendingRequest: UserInputRequest = {
  requestId: 'ui_p1_2', runId: waitingRun.runId, sessionId: session.sessionId, kind: 'QUESTION',
  question: '要用哪个口径统计本月新增用户？', options: [{ id: 'opt_all', label: '按注册时间' }],
  allowFreeText: true, status: 'PENDING',
};

const oldReplay: RunReplay = {
  run: waitingRun,
  events: [
    baseEvent(waitingRun, 1, 'RUN_STARTED', { status: 'RUNNING', task: waitingRun.task }),
    baseEvent(waitingRun, 2, 'TOOL_STARTED', {
      toolInvocationId: 'ask-1', toolName: 'ask_user', status: 'RUNNING', stepNo: 1, argumentsSummary: '询问统计口径',
    }),
    baseEvent(waitingRun, 3, 'RUN_WAITING_USER_INPUT', {
      status: 'WAITING_USER_INPUT', requestId: pendingRequest.requestId, kind: 'QUESTION',
      question: pendingRequest.question, options: pendingRequest.options, allowFreeText: true,
    }),
  ],
};

const newEvents: RuntimeEvent[] = [
  baseEvent(resumedRun, 1, 'RUN_STARTED', { status: 'RUNNING', task: '按注册时间统计' }),
  baseEvent(resumedRun, 2, 'TOOL_STARTED', {
    toolInvocationId: 'write-1', toolName: 'workspace_write', status: 'RUNNING', stepNo: 1,
    argumentsSummary: '写入 outputs/report.md',
  }),
  baseEvent(resumedRun, 3, 'TOOL_RESULT', {
    toolInvocationId: 'write-1', toolName: 'workspace_write', status: 'SUCCEEDED', stepNo: 1,
    argumentsSummary: '写入 outputs/report.md', resultSummary: '已写入 1 个文件', observation: '写入完成',
  }),
  baseEvent(resumedRun, 4, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '已完成统计。' }),
];
const newReplay: RunReplay = { run: resumedRun, events: newEvents };

class P12Source implements RuntimeDataSource {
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
    return { session, replays: [oldReplay], hasMore: false };
  }
  async listAgents() { return demoAgents; }
  async startRun(command: StartRunCommand): Promise<RunSummary> {
    return { ...waitingRun, sessionId: command.sessionId, task: command.task };
  }
  async cancelRun(runId: string): Promise<CancelRunResult> {
    return { runId, status: 'CANCELLED', accepted: true };
  }
  async revertRun(runId: string) { return { revertedRunIds: [runId], count: 1 }; }
  async subscribeRunEvents(
    runId: string,
    listener: (event: RuntimeEvent) => void,
    signal: AbortSignal,
  ): Promise<void> {
    if (runId !== resumedRun.runId) return;
    for (const event of newEvents) {
      if (signal.aborted) return;
      listener(event);
    }
  }
  async listRuns(): Promise<RunSummary[]> {
    return this.resumed ? [waitingRun, resumedRun] : [waitingRun];
  }
  async getRunReplay(runId: string): Promise<RunReplay> {
    return runId === resumedRun.runId ? newReplay : oldReplay;
  }
  async listUserInputs(): Promise<UserInputRequest[]> {
    return this.resumed ? [] : [pendingRequest];
  }
  async answerUserInput() {
    this.resumed = true;
    return { requestId: pendingRequest.requestId, status: 'ANSWERED' as const, resumeRequestId: 'resume_p1_2' };
  }
  async resumeUserInput(): Promise<RunSummary> {
    this.resumed = true;
    return resumedRun;
  }
}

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
  return () => Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: original });
}

describe('ChatPage P1-2 续跑后检查器跟随最新 Run', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('HITL 续跑后不再停留在旧 ask_user/旧用量，切换到新 Run 的工具与用量', async () => {
    const restoreViewport = setViewportWidth(1440);
    try {
      const user = userEvent.setup();
      render(
        <AuthContext.Provider value={authenticated}>
          <MemoryRouter initialEntries={[`/c/${session.sessionId}`]}>
            <App dataSource={new P12Source()} />
          </MemoryRouter>
        </AuthContext.Provider>,
      );

      // 先打开旧 Run 的 ask_user 详情（与验收中“续跑前检查器已打开”一致）。
      const inspect = await screen.findByTestId('tool-inspect-ask-1', {}, { timeout: 5000 });
      await user.click(inspect);
      const dialog = await screen.findByRole('dialog', { name: '运行详情' });
      await waitFor(() => expect(dialog).toHaveTextContent('等待你回答'), { timeout: 5000 });
      expect(dialog).toHaveTextContent('22,300');

      // HITL 回答并续跑，产生新 Run。
      const radio = await screen.findByRole('radio', { name: /按注册时间/ }, { timeout: 5000 });
      await user.click(radio);
      await user.click(screen.getByRole('button', { name: '提交回答' }));

      await waitFor(() => expect(screen.queryByTestId('user-input-dock')).not.toBeInTheDocument());
      const currentDialog = screen.getByRole('dialog', { name: '运行详情' });
      await waitFor(() => expect(currentDialog).toHaveTextContent('写入文件'), { timeout: 5000 });
      expect(currentDialog).not.toHaveTextContent('等待你回答');
      expect(currentDialog).not.toHaveTextContent('22,300');
      await waitFor(() => expect(currentDialog).toHaveTextContent('1,200'));
    } finally {
      restoreViewport();
    }
  }, 20_000);
});
