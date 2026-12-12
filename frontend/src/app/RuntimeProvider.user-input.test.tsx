import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RunReplay, RunSummary, RuntimeEvent, UserInputRequest } from '@/domain/runtime/types';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import { AppError } from '@/gateways/app-error';
import { presentResumeError } from '@/features/conversation/user-input';
import { RuntimeProvider, useRuntimeContext } from './RuntimeProvider';

const sessionId = 'session-hitl';
const runId = 'run-hitl';

const waitingRun: RunSummary = {
  runId,
  sessionId,
  requestId: 'request-hitl',
  agentId: 'react-runtime',
  task: '统计本月新增用户',
  status: 'WAITING_USER_INPUT',
  startedAt: '2026-12-01T08:00:00Z',
  finishedAt: '2026-12-01T08:00:10Z',
  isHistorical: true,
};

function waitingEvent(withRequestId = true): RuntimeEvent {
  return {
    schemaVersion: 'v1',
    eventId: 'waiting-event-1',
    sequence: 1,
    eventType: 'RUN_WAITING_USER_INPUT',
    occurredAt: '2026-12-01T08:00:10Z',
    sessionId,
    runId,
    requestId: waitingRun.requestId,
    agentId: waitingRun.agentId,
    payload: {
      status: 'WAITING_USER_INPUT',
      message: '等待用户回答',
      ...(withRequestId ? {
        requestId: 'ui_1',
        kind: 'QUESTION',
        question: '要用哪个口径统计本月新增用户？',
        options: [{ id: 'opt_1', label: '按注册时间' }],
        allowFreeText: true,
      } : {}),
    },
  };
}

const pendingRequest: UserInputRequest = {
  requestId: 'ui_1',
  runId,
  sessionId,
  kind: 'QUESTION',
  question: '要用哪个口径统计本月新增用户？',
  options: [{ id: 'opt_1', label: '按注册时间' }],
  allowFreeText: true,
  status: 'PENDING',
};

function replay(events: RuntimeEvent[] = [waitingEvent()]): RunReplay {
  return { run: waitingRun, events };
}

function createDataSource(overrides: Partial<RuntimeDataSource> = {}): RuntimeDataSource {
  return {
    listSessions: async () => ({ sessions: [
      { sessionId, title: 'HITL 会话', updatedAt: '2026-12-01T08:00:00Z', runCount: 1 },
    ], hasMore: false }),
    createSession: async () => ({ sessionId: 'created', title: '新建对话', updatedAt: '', runCount: 0 }),
    updateSession: async (id, patch) => ({ sessionId: id, title: patch.title ?? '会话', updatedAt: '', runCount: 0 }),
    deleteSession: async (id) => ({ sessionId: id, deleted: true, runCount: 0, fileCount: 0, artifactCount: 0 }),
    getConversation: async (id) => ({
      session: { sessionId: id, title: 'HITL 会话', updatedAt: '2026-12-01T08:00:00Z', runCount: 1 },
      replays: [replay()],
      hasMore: false,
    }),
    listAgents: async () => [],
    startRun: async () => waitingRun,
    cancelRun: async (id) => ({ runId: id, status: 'CANCELLING', accepted: true }),
    revertRun: async (id) => ({ revertedRunIds: [id], count: 1 }),
    subscribeRunEvents: async () => undefined,
    listRuns: async () => [waitingRun],
    getRunReplay: async () => replay(),
    listUserInputs: async () => [pendingRequest],
    answerUserInput: async () => ({ requestId: 'ui_1', status: 'ANSWERED', resumeRequestId: 'resume_1' }),
    resumeUserInput: async () => ({
      runId: 'run-resumed', sessionId, requestId: 'resume_1', agentId: waitingRun.agentId,
      task: '', status: 'CONNECTING', startedAt: '2026-12-01T08:01:00Z',
    }),
    ...overrides,
  };
}

function HitlProbe() {
  const {
    state, userInputsByRequestId, userInputQueryByRunId, answeringRequestIds, answerErrorsByRequestId,
    answerUserInput, resumeAnsweredUserInput, cancelRun,
  } = useRuntimeContext();
  const request = userInputsByRequestId.ui_1;
  const target = { sessionId, runId, requestId: 'ui_1' };
  const answerError = answerErrorsByRequestId.ui_1;
  return <>
    <button type="button" onClick={() => { void answerUserInput(target, { optionId: 'opt_1' }); }}>回答</button>
    <button type="button" onClick={() => { void answerUserInput(target, { optionId: 'opt_1' }); }}>再次回答</button>
    <button type="button" onClick={() => { void resumeAnsweredUserInput(target); }}>继续运行</button>
    <button type="button" onClick={() => { void resumeAnsweredUserInput(target); }}>再次继续</button>
    <button type="button" onClick={() => { void cancelRun(runId); }}>停止等待</button>
    <output data-testid="hitl-state">
      {[
        request?.status ?? 'NONE',
        String(answeringRequestIds.has('ui_1')),
        String(Object.keys(answerErrorsByRequestId).length),
        (state.runIdsBySession[sessionId] ?? []).join(','),
        userInputQueryByRunId[runId]?.state ?? 'IDLE',
        state.runsById[runId]?.status ?? 'MISSING',
      ].join('|')}
    </output>
    <output data-testid="hitl-resume-state">
      {[
        request?.resumeRequestId ?? 'NO_RESUME_REQUEST',
        request?.resumeRunId ?? 'NO_RESUME_RUN',
        answerError ? presentResumeError(answerError) : 'NO_ERROR',
      ].join('|')}
    </output>
  </>;
}

function renderProvider(source: RuntimeDataSource) {
  return render(<RuntimeProvider dataSource={source}><HitlProbe /></RuntimeProvider>);
}

describe('RuntimeProvider HITL', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.localStorage.setItem('runtime-active-session-id', sessionId);
  });

  it('刷新恢复等待 Run 时按 requestId 查询问题详情', async () => {
    const listUserInputs = vi.fn(async () => [pendingRequest]);
    renderProvider(createDataSource({ listUserInputs }));

    await waitFor(() => expect(screen.getByTestId('hitl-state')).toHaveTextContent('PENDING'));
    expect(listUserInputs).toHaveBeenCalledWith(runId);
    expect(screen.getByTestId('hitl-state')).toHaveTextContent('|READY|WAITING_USER_INPUT');
  });

  it('没有 requestId 的桌面接管不调用 user-input API', async () => {
    const listUserInputs = vi.fn(async () => []);
    const getConversation = vi.fn(async () => ({
      session: { sessionId, title: 'HITL 会话', updatedAt: '2026-12-01T08:00:00Z', runCount: 1 },
      replays: [replay([waitingEvent(false)])],
      hasMore: false,
    }));
    renderProvider(createDataSource({ listUserInputs, getConversation }));

    await waitFor(() => expect(getConversation).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(listUserInputs).not.toHaveBeenCalled();
  });

  it('并发重复提交只发一次回答/续跑，成功后创建新 Run', async () => {
    let release!: (value: { requestId: string; status: 'ANSWERED'; resumeRequestId: string }) => void;
    const answerUserInput = vi.fn(() => new Promise<{ requestId: string; status: 'ANSWERED'; resumeRequestId: string }>(
      (resolve) => { release = resolve; },
    ));
    const resumeUserInput = vi.fn(async () => ({
      runId: 'run-resumed', sessionId, requestId: 'resume_1', agentId: waitingRun.agentId,
      task: '', status: 'CONNECTING' as const, startedAt: '2026-12-01T08:01:00Z',
    }));
    renderProvider(createDataSource({ answerUserInput, resumeUserInput }));

    await waitFor(() => expect(screen.getByTestId('hitl-state')).toHaveTextContent('PENDING'));
    fireEvent.click(screen.getByRole('button', { name: '回答' }));
    fireEvent.click(screen.getByRole('button', { name: '再次回答' }));
    expect(answerUserInput).toHaveBeenCalledTimes(1);

    await act(async () => { release({ requestId: 'ui_1', status: 'ANSWERED', resumeRequestId: 'resume_1' }); });

    await waitFor(() => expect(screen.getByTestId('hitl-state')).toHaveTextContent('ANSWERED|false|0|run-resumed,run-hitl|READY|WAITING_USER_INPUT'));
    expect(resumeUserInput).toHaveBeenCalledTimes(1);
    expect(resumeUserInput).toHaveBeenCalledWith(sessionId, 'resume_1', waitingRun.agentId);

    // 已回答后再次点击不再发请求。
    fireEvent.click(screen.getByRole('button', { name: '再次回答' }));
    await act(async () => { await Promise.resolve(); });
    expect(answerUserInput).toHaveBeenCalledTimes(1);
  });

  it('409 回答失败保留错误并按服务端状态刷新问题', async () => {
    const listUserInputs = vi.fn()
      .mockResolvedValueOnce([pendingRequest])
      .mockResolvedValue([{ ...pendingRequest, status: 'EXPIRED' as const }]);
    const answerUserInput = vi.fn(async () => {
      throw new AppError({ status: 409, code: 'USER_INPUT_NOT_ANSWERABLE', message: '已结束' });
    });
    renderProvider(createDataSource({ answerUserInput, listUserInputs }));

    await waitFor(() => expect(screen.getByTestId('hitl-state')).toHaveTextContent('PENDING'));
    expect(listUserInputs).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '回答' }));

    await waitFor(() => expect(screen.getByTestId('hitl-state')).toHaveTextContent('EXPIRED|false|1'));
    expect(listUserInputs).toHaveBeenCalledTimes(2);
  });

  it('answer 成功、resume 失败时保留已回答与真实续跑错误，不回退成“未提交”', async () => {
    const answerUserInput = vi.fn(async () => ({ requestId: 'ui_1', status: 'ANSWERED' as const, resumeRequestId: 'resume_1' }));
    const resumeUserInput = vi.fn(async () => {
      throw new AppError({
        status: 0, code: 'NETWORK_ERROR', message: '网络连接中断，回答已保存但运行未能继续。请重试。', retryable: true,
      });
    });
    renderProvider(createDataSource({ answerUserInput, resumeUserInput }));

    await waitFor(() => expect(screen.getByTestId('hitl-state')).toHaveTextContent('PENDING'));
    fireEvent.click(screen.getByRole('button', { name: '回答' }));

    await waitFor(() => expect(screen.getByTestId('hitl-state')).toHaveTextContent('ANSWERED|false|1'));
    expect(screen.getByTestId('hitl-resume-state')).toHaveTextContent(
      'resume_1|NO_RESUME_RUN|网络连接中断，回答已保存但运行未能继续。请重试。',
    );
    expect(answerUserInput).toHaveBeenCalledTimes(1);
    expect(resumeUserInput).toHaveBeenCalledTimes(1);
  });

  it('刷新后 ANSWERED 且无 resumeRunId 时只续跑，不重复回答', async () => {
    const answeredRequest: UserInputRequest = {
      ...pendingRequest, status: 'ANSWERED', answerOptionId: 'opt_1', resumeRequestId: 'resume_1',
    };
    const answerUserInput = vi.fn(async () => ({ requestId: 'ui_1', status: 'ANSWERED' as const, resumeRequestId: 'resume_1' }));
    const resumeUserInput = vi.fn(async () => ({
      runId: 'run-resumed', sessionId, requestId: 'resume_1', agentId: waitingRun.agentId,
      task: '', status: 'CONNECTING' as const, startedAt: '2026-12-01T08:01:00Z',
    }));
    renderProvider(createDataSource({
      answerUserInput, resumeUserInput, listUserInputs: async () => [answeredRequest],
    }));

    await waitFor(() => expect(screen.getByTestId('hitl-state')).toHaveTextContent('ANSWERED'));
    expect(screen.getByTestId('hitl-resume-state')).toHaveTextContent('resume_1|NO_RESUME_RUN');
    fireEvent.click(screen.getByRole('button', { name: '继续运行' }));

    await waitFor(() => expect(resumeUserInput).toHaveBeenCalledWith(sessionId, 'resume_1', waitingRun.agentId));
    expect(answerUserInput).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId('hitl-resume-state')).toHaveTextContent('resume_1|run-resumed'));
  });

  it('重复点击继续运行只发一次 resume，成功后不再发请求', async () => {
    const answeredRequest: UserInputRequest = {
      ...pendingRequest, status: 'ANSWERED', answerOptionId: 'opt_1', resumeRequestId: 'resume_1',
    };
    let release!: (run: RunSummary) => void;
    const resumeUserInput = vi.fn(() => new Promise<RunSummary>((resolve) => { release = resolve; }));
    renderProvider(createDataSource({ resumeUserInput, listUserInputs: async () => [answeredRequest] }));

    await waitFor(() => expect(screen.getByTestId('hitl-state')).toHaveTextContent('ANSWERED'));
    fireEvent.click(screen.getByRole('button', { name: '继续运行' }));
    fireEvent.click(screen.getByRole('button', { name: '再次继续' }));
    expect(resumeUserInput).toHaveBeenCalledTimes(1);

    await act(async () => { release({
      runId: 'run-resumed', sessionId, requestId: 'resume_1', agentId: waitingRun.agentId,
      task: '', status: 'CONNECTING', startedAt: '2026-12-01T08:01:00Z',
    }); });
    await waitFor(() => expect(screen.getByTestId('hitl-resume-state')).toHaveTextContent('run-resumed'));

    fireEvent.click(screen.getByRole('button', { name: '再次继续' }));
    await act(async () => { await Promise.resolve(); });
    expect(resumeUserInput).toHaveBeenCalledTimes(1);
  });

  it('续跑 409 时刷新 Run 与问题状态', async () => {
    const answeredRequest: UserInputRequest = {
      ...pendingRequest, status: 'ANSWERED', answerOptionId: 'opt_1', resumeRequestId: 'resume_1',
    };
    const listUserInputs = vi.fn(async () => [answeredRequest]);
    const listRuns = vi.fn(async () => [waitingRun]);
    const resumeUserInput = vi.fn(async () => {
      throw new AppError({ status: 409, code: 'USER_INPUT_NOT_ANSWERABLE', message: '该问题已结束。' });
    });
    renderProvider(createDataSource({ resumeUserInput, listUserInputs, listRuns }));

    await waitFor(() => expect(screen.getByTestId('hitl-state')).toHaveTextContent('ANSWERED'));
    fireEvent.click(screen.getByRole('button', { name: '继续运行' }));

    await waitFor(() => expect(screen.getByTestId('hitl-state')).toHaveTextContent('ANSWERED|false|1'));
    await waitFor(() => expect(listUserInputs).toHaveBeenCalledTimes(2));
    expect(listRuns).toHaveBeenCalled();
  });

  it('停止等待中的 Run 受理后主动回放，收敛为已停止', async () => {
    const cancelRun = vi.fn(async (id: string) => ({ runId: id, status: 'CANCELLING' as const, accepted: true }));
    const getRunReplay = vi.fn(async () => ({
      run: { ...waitingRun, status: 'CANCELLED' as const, isHistorical: true },
      events: [...replay().events, {
        schemaVersion: 'v1' as const, eventId: 'cancelled-1', sequence: 2, eventType: 'RUN_CANCELLED' as const,
        occurredAt: '2026-12-01T08:02:00Z', sessionId, runId, requestId: waitingRun.requestId,
        agentId: waitingRun.agentId, payload: { status: 'CANCELLED' as const, message: '用户停止' },
      }],
    }));
    renderProvider(createDataSource({ cancelRun, getRunReplay }));

    await waitFor(() => expect(screen.getByTestId('hitl-state')).toHaveTextContent('PENDING'));
    fireEvent.click(screen.getByRole('button', { name: '停止等待' }));

    await waitFor(() => expect(cancelRun).toHaveBeenCalledWith(runId));
    await waitFor(() => expect(getRunReplay).toHaveBeenCalledWith(runId));
    await waitFor(() => expect(screen.getByTestId('hitl-state')).toHaveTextContent('|CANCELLED'));
  });
});
