import type { ListSessionsOptions, RuntimeDataSource, SessionUpdatePatch } from '@/gateways/RuntimeDataSource';
import type { CancelRunResult, ConversationSnapshot, DeleteSessionResult, RevertRunResult, RunReplay, RunSummary, RuntimeEvent, SessionPage, SessionSummary, StartRunCommand } from '@/domain/runtime/types';
import { isTerminalStatus } from '@/domain/runtime/types';
import { DEMO_SESSION_ID, createLiveReplay, demoAgents, historyRuns, replayFixtures } from './runtime-fixtures';

const pause = (milliseconds: number) => new Promise<void>((resolve) => window.setTimeout(resolve, milliseconds));

export class DemoRuntimeDataSource implements RuntimeDataSource {
  private readonly replays = new Map<string, RunReplay>(Object.entries(replayFixtures));
  private readonly runs = new Map<string, RunSummary>(historyRuns.map((run) => [run.runId, run]));
  private counter = 0;
  private readonly sessions = new Map<string, SessionSummary>([
    [DEMO_SESSION_ID, { sessionId: DEMO_SESSION_ID, title: '课程反馈行动建议', updatedAt: '2026-07-23T02:00:00Z', runCount: historyRuns.filter((run) => run.sessionId === DEMO_SESSION_ID).length, messageCount: historyRuns.filter((run) => run.sessionId === DEMO_SESSION_ID).length * 2 }],
    ['session-demo-002', { sessionId: 'session-demo-002', title: '下周课程设计讨论', updatedAt: '2026-07-22T09:00:00Z', runCount: 0, messageCount: 0 }],
    ['session-demo-003', { sessionId: 'session-demo-003', title: '课程运营复盘', updatedAt: '2026-07-21T09:00:00Z', runCount: 1, messageCount: 2 }],
  ]);

  async listSessions(options: ListSessionsOptions = {}): Promise<SessionPage> {
    await pause(80);
    if (options.after) return { sessions: [], hasMore: false, capabilities: { sessionLifecycle: true } };
    const q = options.q?.trim().toLocaleLowerCase();
    const archived = options.archived === true;
    const sessions = [...this.sessions.values()]
      .filter((session) => (session.archived === true) === archived)
      .filter((session) => !q
        || session.title.toLocaleLowerCase().includes(q)
        || (session.latestSummaryText ?? '').toLocaleLowerCase().includes(q))
      .sort((left, right) => Number(right.pinned === true) - Number(left.pinned === true)
        || right.updatedAt.localeCompare(left.updatedAt));
    return { sessions, hasMore: false, capabilities: { sessionLifecycle: true } };
  }

  async updateSession(sessionId: string, patch: SessionUpdatePatch): Promise<SessionSummary> {
    await pause(40);
    const current = this.sessions.get(sessionId);
    if (!current) throw new Error('未找到请求的会话。');
    const next: SessionSummary = {
      ...current,
      ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
      ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
      ...(patch.archived !== undefined ? { archived: patch.archived } : {}),
    };
    this.sessions.set(sessionId, next);
    return next;
  }

  async deleteSession(sessionId: string): Promise<DeleteSessionResult> {
    await pause(40);
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error('未找到请求的会话。');
    const runs = [...this.runs.values()].filter((run) => run.sessionId === sessionId);
    const artifactIds = new Set<string>();
    runs.forEach((run) => this.replays.get(run.runId)?.events.forEach((event) => {
      if (event.eventType === 'ARTIFACT_CREATED') {
        const artifactId = (event.payload as { artifactId?: string }).artifactId;
        if (artifactId) artifactIds.add(artifactId);
      }
    }));
    this.sessions.delete(sessionId);
    runs.forEach((run) => this.runs.delete(run.runId));
    return { sessionId, deleted: true, runCount: runs.length, fileCount: 0, artifactCount: artifactIds.size };
  }

  async createSession(): Promise<SessionSummary> {
    await pause(80);
    this.counter += 1;
    const session = { sessionId: `session-live-${this.counter}`, title: '新建对话', updatedAt: new Date().toISOString(), runCount: 0, messageCount: 0 };
    this.sessions.set(session.sessionId, session);
    return session;
  }

  async getConversation(sessionId: string, after?: string): Promise<ConversationSnapshot> {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error('未找到请求的会话。');
    if (after) return { session, replays: [], hasMore: false };
    const runs = await this.listRuns(sessionId);
    const replays = await Promise.all(runs.map((run) => this.getRunReplay(run.runId)));
    return { session, replays, hasMore: false };
  }

  async listAgents() { await pause(120); return demoAgents; }

  async startRun(command: StartRunCommand): Promise<RunSummary> {
    await pause(160);
    this.counter += 1;
    const now = new Date().toISOString();
    const runId = `run-live-${this.counter}`;
    const run: RunSummary = {
      runId, sessionId: command.sessionId || DEMO_SESSION_ID, requestId: `request-live-${this.counter}`,
      agentId: command.agentId, task: command.task.trim(), status: 'CONNECTING', startedAt: now,
    };
    const replay = createLiveReplay(run, /失败|fail/i.test(command.task));
    this.runs.set(runId, run);
    this.replays.set(runId, replay);
    if (command.supersedesRunId) {
      const previous = this.runs.get(command.supersedesRunId);
      if (previous) {
        this.runs.set(previous.runId, {
          ...previous, isSuperseded: true, supersededByRunId: runId,
          supersedeMode: command.supersedeMode ?? 'EDIT', supersededAt: now,
        });
      }
    }
    const session = this.sessions.get(run.sessionId);
    if (session) this.sessions.set(run.sessionId, { ...session, title: session.runCount === 0 ? run.task.slice(0, 22) : session.title, updatedAt: now, runCount: session.runCount + 1, messageCount: (session.messageCount ?? 0) + 2 });
    return run;
  }

  async cancelRun(runId: string): Promise<CancelRunResult> {
    await pause(40);
    const run = this.runs.get(runId);
    if (!run) throw new Error('未找到请求的运行。');
    if (isTerminalStatus(run.status)) return { runId, status: run.status, accepted: false };
    const replay = this.replays.get(runId);
    const cancelledAt = new Date().toISOString();
    if (replay) {
      replay.events = [...replay.events, {
        schemaVersion: 'v1', eventId: `cancel-${runId}`, sequence: (replay.events.at(-1)?.sequence ?? 0) + 1,
        eventType: 'RUN_CANCELLED', occurredAt: cancelledAt, sessionId: run.sessionId, runId,
        requestId: run.requestId, agentId: run.agentId, payload: { status: 'CANCELLED', message: '用户已停止运行' },
      }];
    }
    this.runs.set(runId, { ...run, status: 'CANCELLED', finishedAt: cancelledAt });
    return { runId, status: 'CANCELLING', accepted: true };
  }

  /** Demo 契约：回退目标及其后所有 Run，仅标记隐藏，不物理删除账本/回放。 */
  async revertRun(runId: string): Promise<RevertRunResult> {
    await pause(40);
    const target = this.runs.get(runId);
    if (!target) throw new Error('未找到请求的运行。');
    const ordered = [...this.runs.values()]
      .filter((run) => run.sessionId === target.sessionId)
      .sort((left, right) => (left.startedAt ?? '').localeCompare(right.startedAt ?? ''));
    const index = ordered.findIndex((run) => run.runId === runId);
    if (index < 0) throw new Error('未找到请求的运行。');
    const reverted = ordered.slice(index);
    const supersededAt = new Date().toISOString();
    reverted.forEach((run) => this.runs.set(run.runId, {
      ...run, isSuperseded: true, supersedeMode: 'REVERT', supersededAt,
    }));
    return { revertedRunIds: reverted.map((run) => run.runId), count: reverted.length };
  }

  async subscribeRunEvents(runId: string, listener: (event: RuntimeEvent) => void, signal: AbortSignal): Promise<void> {
    const replay = this.replays.get(runId);
    if (!replay) throw new Error('未找到请求的 Run。');
    const events = replay.events;
    const delivery = events.length > 3 ? [events[0], events[2], events[1], events[1], ...events.slice(3)] : events;
    for (const item of delivery) {
      if (signal.aborted) return;
      await pause(260);
      if (signal.aborted) return;
      listener(item);
    }
  }

  async listRuns(sessionId: string): Promise<RunSummary[]> {
    await pause(100);
    return [...this.runs.values()]
      // 默认历史排除被替代 Run；深链 getRunReplay 仍可读取旧 Run。
      .filter((run) => run.sessionId === sessionId && run.isSuperseded !== true)
      .sort((left, right) => (right.startedAt ?? '').localeCompare(left.startedAt ?? ''))
      .slice(0, 4);
  }

  async getRunReplay(runId: string): Promise<RunReplay> {
    await pause(180);
    const replay = this.replays.get(runId);
    if (replay) return replay;
    const run = this.runs.get(runId);
    if (!run) throw new Error('未找到历史 Run。');
    return createLiveReplay({ ...run, status: 'RUNNING', finishedAt: undefined, summary: undefined, error: undefined, isHistorical: true }, run.status === 'FAILED');
  }
}
