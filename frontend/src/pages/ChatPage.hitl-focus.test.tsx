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
import type { RuntimeDataSource, UserInputQuestion } from '@/gateways/RuntimeDataSource';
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

// T-175：进行中的 Run 会先把全屏检查器自动打开；HITL 随后到达时它不应再盖住回答区。
const liveRun: RunSummary = {
  runId: 'run-hitl-live', sessionId: session.sessionId, requestId: 'request-hitl-live',
  agentId: 'research-react-agent', task: '先执行一个长任务', status: 'RUNNING',
  startedAt: '2026-12-13T00:00:00Z', isHistorical: false,
};
const liveReplay: RunReplay = {
  run: liveRun,
  events: [{
    schemaVersion: 'v1', eventId: 'hitl-live-started', sequence: 1, eventType: 'RUN_STARTED',
    occurredAt: '2026-12-13T00:00:00Z', sessionId: session.sessionId, runId: liveRun.runId,
    requestId: liveRun.requestId, agentId: liveRun.agentId,
    payload: { status: 'RUNNING', task: liveRun.task },
  }],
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

/** T-175：先有进行中 Run（会触发自动打开检查器），随后同一会话出现待答问题。 */
class LiveThenHitlSource extends HitlFocusSource {
  override async getConversation(): Promise<ConversationSnapshot> {
    return { session: { ...session, runCount: 2 }, replays: [liveReplay, replay], hasMore: false };
  }
  override async listRuns(): Promise<RunSummary[]> { return [liveRun, waitingRun]; }
  override async getRunReplay(runId: string): Promise<RunReplay> {
    return runId === liveRun.runId ? liveReplay : replay;
  }
}

const multiQuestions: UserInputQuestion[] = [
  {
    id: 'q1', header: '研究范围', question: '统计范围按哪种口径？',
    options: [{ id: 'all', label: '全部' }, { id: 'core', label: '仅核心' }],
    multiSelect: false, allowOther: true,
  },
  {
    id: 'q2', header: '输出格式', question: '交付物用哪种格式？',
    options: [{ id: 'pdf', label: 'PDF' }, { id: 'markdown', label: 'Markdown' }],
    multiSelect: false, allowOther: false,
  },
];
const multiPendingRequest = {
  ...pendingRequest,
  questions: multiQuestions,
} as UserInputRequest & { questions: UserInputQuestion[] };

class MobileMultiHitlSource extends HitlFocusSource {
  override async listUserInputs(): Promise<UserInputRequest[]> { return [multiPendingRequest]; }
  override async answerUserInput() {
    return { requestId: 'ui_focus_1', status: 'ANSWERED' as const, resumeRequestId: 'resume_focus' };
  }
}

describe('ChatPage HITL 回答后焦点（T-20261213-173 B7）', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('提交成功后自动打开运行详情不抢 composer，焦点保持在 #task-input', async () => {
    // T-20261214-183（D-079）：自动打开只在 ≥901 桌面停靠列保留；该焦点用例按桌面语义验证。
    const restoreViewport = setViewportWidth(1440);
    try {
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
    } finally {
      restoreViewport();
    }
  }, 15_000);
});

describe('ChatPage HITL 390 检查器遮挡与 Escape 焦点（T-20261214-175）', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    // jsdom 未实现 scrollIntoView；UserInputMarker 在窄屏下会调用它。
    if (typeof Element.prototype.scrollIntoView !== 'function') {
      Element.prototype.scrollIntoView = () => undefined;
    }
  });

  it('390 HITL 到达时检查器不自动遮挡，焦点落允许目标且 data-hitl-autofocus=FOCUSED', async () => {
    const restoreViewport = setViewportWidth(390);
    try {
      renderPage(new LiveThenHitlSource());

      // T-20261214-183（D-079）：普通 Run 不再自动打开全屏检查器；HITL 到达时回答区直接可见。
      // T-175 的“自动打开的检查器在 HITL 到达时收起”逻辑保持不变；这里断言新的前置行为。
      const dock = await screen.findByTestId('user-input-dock', {}, { timeout: 5_000 });
      expect(screen.queryByTestId('mock-workspace')).not.toBeInTheDocument();

      const radio = screen.getByRole('radio', { name: /按注册时间/ });
      await waitFor(() => expect(radio).toHaveFocus(), { timeout: 5_000 });
      expect(dock).toHaveAttribute('data-hitl-autofocus', 'FOCUSED');
    } finally {
      restoreViewport();
    }
  }, 15_000);

  it('390 关闭检查器后焦点回 dock，数字键与 Enter 作用于 dock 而不是重新打开检查器', async () => {
    const restoreViewport = setViewportWidth(390);
    try {
      const user = userEvent.setup();
      renderPage(new MobileMultiHitlSource());

      const firstRadio = await screen.findByRole('radio', { name: /全部/ }, { timeout: 5_000 });
      await waitFor(() => expect(firstRadio).toHaveFocus());

      await user.click(screen.getByRole('button', { name: '打开检查器' }));
      expect(await screen.findByTestId('mock-workspace')).toBeInTheDocument();

      // 焦点在检查器内时 Escape 关闭检查器，焦点应回到 dock 的第一个允许目标。
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByTestId('mock-workspace')).not.toBeInTheDocument());
      await waitFor(() => expect(screen.getByRole('radio', { name: /全部/ })).toHaveFocus());

      await user.keyboard('1');
      expect(screen.getByRole('radio', { name: /全部/ })).toBeChecked();
      await user.keyboard('{Enter}');
      expect(await screen.findByText('第 2 / 2 题')).toBeInTheDocument();
      // Enter 进入下一题，而不是激活“打开检查器”。
      expect(screen.queryByTestId('mock-workspace')).not.toBeInTheDocument();
    } finally {
      restoreViewport();
    }
  }, 15_000);

  it('1440 检查器打开时 Escape 只收起 dock，焦点回“展开回答面板”，检查器保持打开', async () => {
    const restoreViewport = setViewportWidth(1440);
    try {
      const user = userEvent.setup();
      renderPage(new HitlFocusSource());

      const radio = await screen.findByRole('radio', { name: /按注册时间/ }, { timeout: 5_000 });
      await waitFor(() => expect(radio).toHaveFocus());
      await user.click(screen.getByRole('button', { name: '打开检查器' }));
      expect(await screen.findByTestId('mock-workspace')).toBeInTheDocument();

      radio.focus();
      await user.keyboard('{Escape}');

      expect(screen.getByRole('button', { name: '展开回答面板' })).toHaveFocus();
      expect(screen.getByTestId('mock-workspace')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '关闭检查器' })).toBeInTheDocument();
    } finally {
      restoreViewport();
    }
  }, 15_000);
});

const r4Question: UserInputQuestion = {
  id: 'audience', header: '受众', question: '这份季度销量复盘报告主要给谁看？',
  options: [{ id: 'management', label: '管理层' }, { id: 'frontline', label: '一线团队' }],
  multiSelect: false, allowOther: true,
};
const r4PendingRequest: UserInputRequest = {
  ...pendingRequest,
  question: r4Question.question,
  options: r4Question.options,
};

function r4WaitingEvent(overrides: Record<string, unknown> = {}): RuntimeEvent {
  return {
    ...replay.events[1],
    eventId: 'hitl-r4-waiting',
    payload: {
      status: 'WAITING_USER_INPUT',
      message: '等待用户回答',
      requestId: 'ui_focus_1',
      kind: 'QUESTION',
      question: r4Question.question,
      options: r4Question.options,
      allowFreeText: true,
      questions: [r4Question],
      answers: [],
      requestStatus: 'PENDING',
      ...overrides,
    },
  } as RuntimeEvent;
}

function r4PendingReplay(): RunReplay {
  return { run: waitingRun, events: [replay.events[0], r4WaitingEvent()] };
}

function r4AnsweredReplay(): RunReplay {
  return {
    run: waitingRun,
    events: [
      replay.events[0],
      r4WaitingEvent({
        answers: [{ questionId: 'audience', optionIds: ['management'] }],
        requestStatus: 'ANSWERED',
        answeredAt: '2026-12-13T00:00:12Z',
        resumeRequestId: 'resume_focus',
        resumeRunId: resumedRun.runId,
      }),
    ],
  };
}

/** Replay 只带等待事件终态；查询仍返回陈旧 PENDING，验证终态不被回退。 */
class R4ReplayStaleQuerySource extends HitlFocusSource {
  listUserInputs = vi.fn(async () => [r4PendingRequest]);
  override async getConversation(): Promise<ConversationSnapshot> {
    return { session: { ...session, runCount: 2 }, replays: [r4AnsweredReplay()], hasMore: false };
  }
  override async getRunReplay(runId: string): Promise<RunReplay> {
    return runId === resumedRun.runId ? { run: resumedRun, events: [] } : r4AnsweredReplay();
  }
  override async listRuns(): Promise<RunSummary[]> { return [waitingRun]; }
}

/** Live 初始 PENDING；回答+续跑后后端回放/查询均返回 ANSWERED，供卸载重挂模拟刷新。 */
class R4LiveAnswerSource extends HitlFocusSource {
  answered = false;
  override async getConversation(): Promise<ConversationSnapshot> {
    return {
      session: { ...session, runCount: this.answered ? 2 : 1 },
      replays: [this.answered ? r4AnsweredReplay() : r4PendingReplay()],
      hasMore: false,
    };
  }
  override async getRunReplay(runId: string): Promise<RunReplay> {
    if (runId === resumedRun.runId) return { run: resumedRun, events: [] };
    return this.answered ? r4AnsweredReplay() : r4PendingReplay();
  }
  override async listUserInputs(): Promise<UserInputRequest[]> {
    return [this.answered
      ? {
        ...r4PendingRequest, status: 'ANSWERED', answerOptionId: 'management',
        resumeRequestId: 'resume_focus', resumeRunId: resumedRun.runId,
      }
      : r4PendingRequest];
  }
  override async listRuns(): Promise<RunSummary[]> { return [waitingRun]; }
  override async answerUserInput() {
    this.answered = true;
    return { requestId: 'ui_focus_1', status: 'ANSWERED' as const, resumeRequestId: 'resume_focus' };
  }
  override async resumeUserInput(): Promise<RunSummary> {
    this.answered = true;
    return resumedRun;
  }
}

describe('ChatPage HITL 已回答不再显示等待（T-404 R4）', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('Live 回答后与刷新后都只显示已回答，不残留等待摘要/标题/可回答表单', async () => {
    const restoreViewport = setViewportWidth(1440);
    try {
      const user = userEvent.setup();
      const source = new R4LiveAnswerSource();
      const view = renderPage(source);

      const dock = await screen.findByTestId('user-input-dock', {}, { timeout: 5_000 });
      expect(dock).toBeInTheDocument();
      await user.click(screen.getByRole('radio', { name: /管理层/ }));
      await user.click(screen.getByRole('button', { name: /提交(全部)?回答/ }));
      await waitFor(() => expect(screen.queryByTestId('user-input-dock')).not.toBeInTheDocument());
      expect(await screen.findByText(/已回答：.*管理层/)).toBeInTheDocument();
      expect(document.body.textContent).toContain('已回答');
      expect(document.body.textContent).not.toMatch(/等待你的回答|等待回答/);
      expect(screen.queryByRole('radio', { name: /管理层/ })).not.toBeInTheDocument();

      // 刷新：卸载后以同一后端状态重新挂载页面状态。
      view.unmount();
      renderPage(source);
      expect(await screen.findByText(/已回答：.*管理层/)).toBeInTheDocument();
      expect(document.body.textContent).not.toMatch(/等待你的回答|等待回答/);
      expect(screen.queryByTestId('user-input-dock')).not.toBeInTheDocument();
    } finally {
      restoreViewport();
    }
  }, 15_000);

  it('Replay 仅由等待事件终态投影为已回答，陈旧 PENDING 查询不回退', async () => {
    const restoreViewport = setViewportWidth(1440);
    try {
      const source = new R4ReplayStaleQuerySource();
      renderPage(source);

      expect(await screen.findByText(/已回答：.*管理层/)).toBeInTheDocument();
      await waitFor(() => expect(source.listUserInputs).toHaveBeenCalledWith(waitingRun.runId));
      await waitFor(() => expect(screen.queryByTestId('user-input-dock')).not.toBeInTheDocument());
      expect(document.body.textContent).not.toMatch(/等待你的回答|等待回答/);
    } finally {
      restoreViewport();
    }
  }, 15_000);
});
