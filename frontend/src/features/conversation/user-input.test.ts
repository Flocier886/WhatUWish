import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RunSummary, RuntimeEvent, UserInputRequest } from '@/domain/runtime/types';
import { AppError } from '@/gateways/app-error';
import {
  answeredSummary, clearUserInputDraft, COMPOSER_FOCUS_EVENT, consumeComposerFocusRequest,
  deriveRunUserInput, deriveSessionUserInputs, describeExpiry, dispatchComposerFocusEvent,
  mergeUserInputRequest, presentAnswerError, presentResumeError, readUserInputDraft, readWaitingUserInputEvent,
  selectActiveUserInput, writeUserInputDraft,
} from './user-input';

const run: RunSummary = {
  runId: 'run-hitl',
  sessionId: 'session-hitl',
  requestId: 'request-hitl',
  agentId: 'react-runtime',
  task: '统计本月新增用户',
  status: 'WAITING_USER_INPUT',
};

const waitingEvent: RuntimeEvent = {
  schemaVersion: 'v1',
  eventId: 'waiting-1',
  sequence: 4,
  eventType: 'RUN_WAITING_USER_INPUT',
  occurredAt: '2026-12-01T08:00:00Z',
  sessionId: run.sessionId,
  runId: run.runId,
  requestId: run.requestId,
  agentId: run.agentId,
  payload: {
    status: 'WAITING_USER_INPUT',
    message: '等待用户回答',
    requestId: 'ui_1',
    kind: 'QUESTION',
    question: '要用哪个口径统计本月新增用户？',
    options: [
      { id: 'opt_1', label: '按注册时间', description: '以账号创建时间为准' },
      { id: 'opt_2', label: '按首次登录' },
    ],
    allowFreeText: true,
    // 默认夹具不设置 expiresAt：过期语义由“本地时间超过 expiresAt 时视为过期”显式用例覆盖，
    // 避免写死日期在之后某天把 PENDING 用例变成时间炸弹。
  },
};

function request(overrides: Partial<UserInputRequest> = {}): UserInputRequest {
  return {
    requestId: 'ui_1', runId: run.runId, sessionId: run.sessionId, kind: 'QUESTION',
    question: '要用哪个口径统计本月新增用户？', allowFreeText: true, status: 'PENDING', ...overrides,
  };
}

function derive(overrides: {
  run?: Partial<RunSummary>; events?: RuntimeEvent[]; requests?: Record<string, UserInputRequest>;
  query?: Record<string, { state: 'LOADING' | 'READY' | 'ERROR'; error?: unknown }>;
  errors?: Record<string, unknown>; answering?: Set<string>;
} = {}) {
  const events = overrides.events ?? [waitingEvent];
  return deriveRunUserInput({ ...run, ...overrides.run }, events, overrides.requests ?? {},
    overrides.query ?? { [run.runId]: { state: 'READY' } }, overrides.errors ?? {}, overrides.answering ?? new Set());
}

describe('HITL user input projection', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('没有 requestId 的等待事件仍按桌面接管处理，不生成可回答投影', () => {
    const event = { ...waitingEvent, payload: { status: 'WAITING_USER_INPUT', message: '等待用户完成桌面操作' } } as RuntimeEvent;
    expect(readWaitingUserInputEvent(event)).toBeUndefined();
    expect(derive({ events: [event] })).toBeUndefined();
  });

  it('缺省 allowFreeText 为 true，并清洗控制字符与超长问题', () => {
    const event = {
      ...waitingEvent,
      payload: { status: 'WAITING_USER_INPUT', message: '等待', requestId: 'ui_2', question: `口径\u0007${'长'.repeat(2100)}`, options: [] },
    } as RuntimeEvent;
    const parsed = readWaitingUserInputEvent(event);
    expect(parsed?.allowFreeText).toBe(true);
    expect(parsed?.question).not.toContain('\u0007');
    expect(parsed?.question?.length).toBe(2000);
  });

  it('服务端查询结果覆盖事件字段，已回答显示答案摘要', () => {
    const snapshot = derive({ requests: {
      ui_1: request({ status: 'ANSWERED', answerOptionId: 'opt_2' }),
    }, events: [waitingEvent] });
    expect(snapshot?.status).toBe('ANSWERED');
    expect(snapshot?.answerOptionId).toBe('opt_2');
    expect(answeredSummary(snapshot!)).toBe('按首次登录');
  });

  it('本地时间超过 expiresAt 时视为过期', () => {
    const snapshot = derive({ query: { [run.runId]: { state: 'READY' } }, requests: {
      ui_1: request({ expiresAt: '2020-01-01T00:00:00Z' }),
    } });
    expect(snapshot?.status).toBe('EXPIRED');
  });

  it('源 Run 已停止但请求仍为 PENDING 时，投影收敛为已取消', () => {
    const snapshot = derive({ run: { status: 'CANCELLED' } });
    expect(snapshot?.status).toBe('CANCELLED');
  });

  it('回放等待事件携带 requestStatus/answers/resume 时无查询即为已回答，且不进入 Dock', () => {
    const questions = [{
      id: 'audience', header: '受众', question: '这份季度销量复盘报告主要给谁看？',
      options: [{ id: 'management', label: '管理层' }], multiSelect: false, allowOther: true,
    }];
    const answeredEvent = {
      ...waitingEvent,
      payload: {
        ...waitingEvent.payload,
        questions,
        answers: [{ questionId: 'audience', optionIds: ['management'] }],
        requestStatus: 'ANSWERED',
        answeredAt: '2026-12-01T08:05:00Z',
        resumeRequestId: 'resume_1',
        resumeRunId: 'run-resumed',
      },
    } as RuntimeEvent;
    const snapshot = derive({
      events: [answeredEvent], requests: {}, query: {},
    });
    expect(snapshot).toMatchObject({
      status: 'ANSWERED', questions, resumeRequestId: 'resume_1', resumeRunId: 'run-resumed', loadState: 'IDLE',
    });
    expect(answeredSummary(snapshot!)).toBe('1. 受众：管理层');
    expect(selectActiveUserInput([run.runId], { [run.runId]: run }, { [run.runId]: snapshot! })).toBeUndefined();
  });

  it('本地已回答不被陈旧 PENDING 覆盖；回放终态也可覆盖本地 PENDING', () => {
    const localAnswered = request({
      status: 'ANSWERED', answerOptionId: 'opt_1', resumeRequestId: 'resume_1', resumeRunId: 'run-resumed',
    });
    const staleSnapshot = derive({
      events: [{ ...waitingEvent, payload: { ...waitingEvent.payload, requestStatus: 'PENDING' } } as RuntimeEvent],
      requests: { ui_1: localAnswered },
    });
    expect(staleSnapshot).toMatchObject({
      status: 'ANSWERED', answerOptionId: 'opt_1', resumeRequestId: 'resume_1', resumeRunId: 'run-resumed',
    });

    const replayAnswered = derive({
      events: [{
        ...waitingEvent,
        payload: {
          ...waitingEvent.payload, requestStatus: 'ANSWERED', answers: [{ questionId: 'q1', optionIds: ['opt_1'] }],
          resumeRequestId: 'resume_2', resumeRunId: 'run-resumed-2',
        },
      } as RuntimeEvent],
      requests: { ui_1: request({ status: 'PENDING' }) },
    });
    expect(replayAnswered).toMatchObject({
      status: 'ANSWERED', resumeRequestId: 'resume_2', resumeRunId: 'run-resumed-2',
    });
    expect(selectActiveUserInput([run.runId], { [run.runId]: run }, {
      [run.runId]: replayAnswered!,
    })).toBeUndefined();
  });

  it('已回答快照即使查询失败也不进入 Dock；真正待答的查询失败仍由 Dock 承接', () => {
    const loadError = new AppError({ status: 502, code: 'UPSTREAM_UNAVAILABLE', message: '服务不可用', retryable: true });
    const answered = derive({
      requests: { ui_1: request({ status: 'ANSWERED', answerOptionId: 'opt_1' }) },
      query: { [run.runId]: { state: 'ERROR', error: loadError } },
    })!;
    expect(answered.loadState).toBe('ERROR');
    expect(selectActiveUserInput([run.runId], { [run.runId]: run }, { [run.runId]: answered })).toBeUndefined();

    const pending = derive({
      requests: { ui_1: request() }, query: { [run.runId]: { state: 'ERROR', error: loadError } },
    })!;
    expect(selectActiveUserInput([run.runId], { [run.runId]: run }, { [run.runId]: pending })?.requestId).toBe('ui_1');
  });

  it('同一 requestId 合并：本地终态不被陈旧 PENDING 覆盖，续跑字段与多题快照不丢', () => {
    const questions = [{
      id: 'q1', question: '统计范围？', options: [{ id: 'all', label: '全部' }], multiSelect: false, allowOther: true,
    }];
    const local: UserInputRequest & { questions: typeof questions } = {
      ...request(), status: 'ANSWERED', answerOptionId: 'all', resumeRequestId: 'resume_1', resumeRunId: 'run-resumed',
      questions,
    };
    const stalePending = mergeUserInputRequest(local, request({ status: 'PENDING', question: '旧问题' }));
    expect(stalePending).toMatchObject({
      status: 'ANSWERED', answerOptionId: 'all', resumeRequestId: 'resume_1', resumeRunId: 'run-resumed', questions,
    });
    expect(stalePending.question).toBe(local.question);

    const serverTerminal = mergeUserInputRequest(
      request(),
      request({ status: 'ANSWERED', answerOptionId: 'opt_2', resumeRequestId: 'resume_2' }),
    );
    expect(serverTerminal).toMatchObject({
      status: 'ANSWERED', answerOptionId: 'opt_2', resumeRequestId: 'resume_2',
    });

    const keptResume = mergeUserInputRequest(
      { ...request(), status: 'ANSWERED', resumeRequestId: 'resume_1', resumeRunId: 'run-resumed' },
      request({ status: 'ANSWERED' }),
    );
    expect(keptResume).toMatchObject({ resumeRequestId: 'resume_1', resumeRunId: 'run-resumed' });
  });

  it('查询失败只标记载入错误，不改写等待状态', () => {
    const error = new AppError({ status: 502, code: 'UPSTREAM_UNAVAILABLE', message: '服务不可用', retryable: true });
    const snapshot = derive({ query: { [run.runId]: { state: 'ERROR', error } }, requests: {} });
    expect(snapshot?.loadState).toBe('ERROR');
    expect(snapshot?.status).toBe('PENDING');
    expect(snapshot?.loadError).toBe(error);
  });

  it('只把当前等待 Run 的 PENDING/EXPIRED/查询失败投影交给 Dock', () => {
    const pending = derive({ requests: { ui_1: request() } })!;
    const answered = derive({ requests: { ui_1: request({ status: 'ANSWERED' }) } })!;
    const snapshots = {
      [run.runId]: pending,
      'run-answered': { ...answered, runId: 'run-answered' },
    };
    expect(selectActiveUserInput([run.runId], { [run.runId]: run }, snapshots)?.requestId).toBe('ui_1');
    expect(selectActiveUserInput(['run-answered'], {
      'run-answered': { ...run, runId: 'run-answered' },
    }, snapshots)).toBeUndefined();
  });

  it('会话投影按 Run 汇总，空会话不产生条目', () => {
    const snapshots = deriveSessionUserInputs([run.runId, 'run-missing'], { [run.runId]: run },
      { [run.runId]: [waitingEvent] }, { ui_1: request() }, {}, {}, new Set());
    expect(Object.keys(snapshots)).toEqual([run.runId]);
  });

  it('T-116 等待事件被回放裁剪时，用会话级待答补全 Run 投影', () => {
    const snapshots = deriveSessionUserInputs([run.runId], { [run.runId]: run }, {}, { ui_1: request() },
      {}, {}, new Set(), run.sessionId);
    expect(snapshots[run.runId]).toMatchObject({ requestId: 'ui_1', loadState: 'READY', status: 'PENDING' });
    expect(selectActiveUserInput([run.runId], { [run.runId]: run }, snapshots, run.sessionId)?.requestId).toBe('ui_1');
  });

  it('T-116 Run 不在当前快照时仍生成待答 Dock 投影', () => {
    const snapshots = deriveSessionUserInputs([], {}, {}, { ui_1: request() }, {}, {}, new Set(), run.sessionId);
    expect(snapshots[run.runId]).toMatchObject({ requestId: 'ui_1', runId: run.runId, sessionId: run.sessionId });
    // 不伪造 Run：只按 request 自带身份生成 Dock 投影。
    expect(selectActiveUserInput([], {}, snapshots, run.sessionId)?.requestId).toBe('ui_1');
  });

  it('T-116 跨会话或已回答请求不生成孤儿 Dock；非等待 Run 不重新弹表单', () => {
    const otherSession = deriveSessionUserInputs([], {}, {}, { ui_1: request() }, {}, {}, new Set(), 'session-other');
    expect(otherSession).toEqual({});
    const answered = deriveSessionUserInputs([], {}, {}, {
      ui_1: request({ status: 'ANSWERED' }),
    }, {}, {}, new Set(), run.sessionId);
    expect(answered).toEqual({});
    const completed = deriveSessionUserInputs([run.runId], { [run.runId]: { ...run, status: 'COMPLETED' } },
      {}, { ui_1: request() }, {}, {}, new Set(), run.sessionId);
    expect(completed).toEqual({});
  });

  it('409/404/网络错误映射固定文案，409/404 锁定输入', () => {
    const conflict = presentAnswerError(new AppError({ status: 409, code: 'USER_INPUT_NOT_ANSWERABLE', message: 'x' }));
    expect(conflict).toMatchObject({ kind: 'CONFLICT', locked: true });
    expect(conflict.message).toContain('请刷新后查看当前状态');

    const missing = presentAnswerError(new AppError({ status: 404, code: 'NOT_FOUND', message: 'x' }));
    expect(missing).toMatchObject({ kind: 'NOT_FOUND', locked: true });
    expect(missing.message).toContain('问题不存在或已被删除');
    expect(missing.message).toContain('问题已失效或会话已更新');

    const network = presentAnswerError(new AppError({ status: 0, code: 'NETWORK_ERROR', message: 'x' }));
    expect(network).toMatchObject({ kind: 'NETWORK', locked: false, retryable: true });
    expect(network.message).toContain('网络连接中断');
  });

  it('409 RUN_IN_PROGRESS 不视为问题结束，可重试且不锁定输入', () => {
    const conflict = presentAnswerError(new AppError({
      status: 409,
      code: 'CONFLICT',
      message: '当前会话已有运行中的任务，请等待完成或先停止',
      details: { activeRunId: 'run-active', activeSessionId: 'session-1' },
    }));
    expect(conflict).toMatchObject({ kind: 'CONFLICT', locked: false, retryable: true });
    expect(conflict.message).toBe('当前会话已有运行中的任务，请等待完成或先停止');
  });

  it('续跑 RUN_IN_PROGRESS 冲突明确回答已保存且可重试', () => {
    const message = presentResumeError(new AppError({
      status: 409,
      code: 'CONFLICT',
      message: '当前会话已有运行中的任务，请等待完成或先停止',
      details: { activeRunId: 'run-active', activeSessionId: 'session-1' },
    }));
    expect(message).toContain('回答已保存');
    expect(message).toContain('已有运行中的任务');
    expect(message).not.toContain('回答未提交');
    expect(message).not.toContain('回答没有提交成功');
  });

  it('续跑失败使用网关真实说明，不再声称回答未提交', () => {
    const message = presentResumeError(new AppError({
      status: 0, code: 'NETWORK_ERROR', message: '网络连接中断，回答已保存但运行未能继续。请重试。', retryable: true,
    }));
    expect(message).toBe('网络连接中断，回答已保存但运行未能继续。请重试。');
    expect(message).not.toContain('回答没有提交成功');
    expect(presentResumeError(new AppError({ status: 409, code: 'USER_INPUT_NOT_ANSWERABLE', message: 'x' })))
      .toContain('已刷新运行状态');
  });

  it('到期说明保留剩余时间与已过期时间', () => {
    const now = Date.parse('2026-12-01T08:00:00Z');
    expect(describeExpiry('2026-12-01T08:42:00Z', now)).toBe('还剩 42 分钟');
    expect(describeExpiry('2026-12-01T07:00:00Z', now)).toContain('过期');
    expect(describeExpiry(undefined, now)).toBeUndefined();
  });

  it('刷新恢复读取并清除回答草稿', () => {
    writeUserInputDraft('ui_1', { optionId: 'opt_1', text: '补充说明' });
    expect(readUserInputDraft('ui_1')).toEqual({ optionId: 'opt_1', text: '补充说明' });
    clearUserInputDraft('ui_1');
    expect(readUserInputDraft('ui_1')).toEqual({});
  });

  it('T-88 多题 questions/answers 覆盖等待事件，并生成逐题摘要', () => {
    const questions = [
      { id: 'q1', header: '研究范围', question: '这次研究覆盖哪些来源？',
        options: [{ id: 'official', label: '仅官方文档' }], multiSelect: false, allowOther: true },
      { id: 'q2', header: '来源筛选', question: '需要包含哪些来源？',
        options: [{ id: 'blog', label: '博客' }, { id: 'news', label: '新闻' }], multiSelect: true, allowOther: true },
    ];
    const details = {
      ...request({ status: 'ANSWERED' }),
      questions,
      answers: [
        { questionId: 'q1', optionIds: ['official'], text: '只要官方' },
        { questionId: 'q2', optionIds: ['blog', 'news'] },
      ],
    };
    const snapshot = derive({ requests: { ui_1: details } });

    expect(snapshot?.questions).toEqual(questions);
    expect(snapshot?.answers).toEqual(details.answers);
    expect(answeredSummary(snapshot!)).toBe('1. 研究范围：仅官方文档、只要官方；2. 来源筛选：博客、新闻');
  });

  it('T-88 多题草稿往返当前步与逐题回答', () => {
    writeUserInputDraft('ui_multi', {
      currentIndex: 2,
      answers: [
        { questionId: 'q1', optionIds: ['official'] },
        { questionId: 'q2', text: '近 30 天' },
      ],
    });
    expect(readUserInputDraft('ui_multi')).toEqual({
      optionId: undefined,
      text: undefined,
      currentIndex: 2,
      answers: [
        { questionId: 'q1', optionIds: ['official'] },
        { questionId: 'q2', text: '近 30 天' },
      ],
    });
    clearUserInputDraft('ui_multi');
    expect(readUserInputDraft('ui_multi')).toEqual({});
  });
});

describe('T-20261214-203 跨页输入框焦点事件', () => {
  it('dispatchComposerFocusEvent 只派发已挂载监听可消费的事件，不留下易丢的一次性 token', () => {
    consumeComposerFocusRequest();
    const listener = vi.fn();
    window.addEventListener(COMPOSER_FOCUS_EVENT, listener);
    try {
      dispatchComposerFocusEvent();
      expect(listener).toHaveBeenCalledTimes(1);
      // 不写 token：StrictMode 下 TaskComposer 二次挂载不会因为“已消费”而丢焦点。
      expect(consumeComposerFocusRequest()).toBe(false);
    } finally {
      window.removeEventListener(COMPOSER_FOCUS_EVENT, listener);
    }
  });
});
