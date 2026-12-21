import { describe, expect, it } from 'vitest';
import type { RunSummary, SessionSummary } from '@/domain/runtime/types';
import {
  continuationAction, continuationMeta, isEligibleContinuationSession,
  selectContinuationActivity, selectContinuationSession,
} from './homeContinuation';

const NOW = new Date('2026-12-14T14:40:00+08:00');

function session(overrides: Partial<SessionSummary> & Pick<SessionSummary, 'sessionId' | 'updatedAt'>): SessionSummary {
  return { title: overrides.sessionId, runCount: 1, ...overrides };
}

function run(overrides: Partial<RunSummary> & Pick<RunSummary, 'runId' | 'sessionId' | 'status'>): RunSummary {
  return {
    requestId: `req-${overrides.runId}`, agentId: 'agent', task: 'task',
    startedAt: '2026-12-14T06:00:00Z', ...overrides,
  };
}

describe('selectContinuationSession', () => {
  it('按 updatedAt 选最新合格会话，不取 sessions[0]（置顶旧会话不能抢）', () => {
    const pinnedOld = session({
      sessionId: 's-old', title: '置顶旧会话', updatedAt: '2026-12-01T00:00:00Z', pinned: true,
    });
    const latest = session({ sessionId: 's-new', title: '最新会话', updatedAt: '2026-12-13T00:00:00Z' });

    expect(selectContinuationSession([pinnedOld, latest])?.sessionId).toBe('s-new');
    expect(selectContinuationSession([latest, pinnedOld])?.sessionId).toBe('s-new');
  });

  it('排除归档、localOnly 与空会话；有摘要/消息也算合格', () => {
    expect(isEligibleContinuationSession(session({
      sessionId: 's-archived', updatedAt: '2026-12-13T00:00:00Z', archived: true,
    }))).toBe(false);
    expect(isEligibleContinuationSession(session({
      sessionId: 's-local', updatedAt: '2026-12-13T00:00:00Z', localOnly: true,
    }))).toBe(false);
    expect(isEligibleContinuationSession(session({
      sessionId: 's-empty', updatedAt: '2026-12-13T00:00:00Z', runCount: 0,
    }))).toBe(false);
    expect(isEligibleContinuationSession(session({
      sessionId: 's-summary', updatedAt: '2026-12-13T00:00:00Z', runCount: 0, latestSummaryText: '上次结论',
    }))).toBe(true);
    expect(isEligibleContinuationSession(session({
      sessionId: 's-messages', updatedAt: '2026-12-13T00:00:00Z', runCount: 0, messageCount: 2,
    }))).toBe(true);
  });

  it('全部不合格时返回 undefined（无历史态，不伪造入口）', () => {
    const sessions = [
      session({ sessionId: 's-archived', updatedAt: '2026-12-13T00:00:00Z', archived: true }),
      session({ sessionId: 's-local', updatedAt: '2026-12-12T00:00:00Z', localOnly: true }),
      session({ sessionId: 's-empty', updatedAt: '2026-12-11T00:00:00Z', runCount: 0, messageCount: 0 }),
    ];
    expect(selectContinuationSession(sessions)).toBeUndefined();
  });

  it('同一 updatedAt 用 sessionId 升序 tie-break', () => {
    const sameTime = '2026-12-13T00:00:00Z';
    expect(selectContinuationSession([
      session({ sessionId: 's-b', updatedAt: sameTime }),
      session({ sessionId: 's-a', updatedAt: sameTime }),
    ])?.sessionId).toBe('s-a');
  });
});

describe('selectContinuationActivity', () => {
  const runsById: Record<string, RunSummary> = {
    'run-running': run({ runId: 'run-running', sessionId: 's-1', status: 'RUNNING' }),
    'run-waiting': run({ runId: 'run-waiting', sessionId: 's-1', status: 'WAITING_USER_INPUT' }),
    'run-done': run({ runId: 'run-done', sessionId: 's-1', status: 'COMPLETED' }),
  };

  it('运行中/等待回答只来自内存 Run，不使用 session.status', () => {
    const sessionStatusRunning = session({
      sessionId: 's-1', updatedAt: '2026-12-13T00:00:00Z', status: 'RUNNING',
    });
    // 会话字段写着 RUNNING，但内存里没有活跃 Run：不得伪造“运行中”。
    expect(selectContinuationActivity(
      sessionStatusRunning.sessionId, {}, {}, new Set(),
    )).toBeUndefined();

    expect(selectContinuationActivity(
      's-1', { 's-1': ['run-running'] }, runsById, new Set(),
    )).toEqual({ kind: 'running', runId: 'run-running' });
    expect(selectContinuationActivity(
      's-1', { 's-1': ['run-waiting'] }, runsById, new Set(),
    )).toEqual({ kind: 'waiting', runId: 'run-waiting' });
  });

  it('已判定不可停止的 Run 不再显示运行中；终态 Run 不算活跃', () => {
    expect(selectContinuationActivity(
      's-1', { 's-1': ['run-running'] }, runsById, new Set(['run-running']),
    )).toBeUndefined();
    expect(selectContinuationActivity(
      's-1', { 's-1': ['run-done'] }, runsById, new Set(),
    )).toBeUndefined();
  });

  it('终态 Run 之后仍保留更旧活跃 Run 的提醒（与 ChatPage activeRunId 同语义）', () => {
    // 从最近插入顺序向前找：旧 RUNNING 在下、最新 COMPLETED 在上，仍会看到旧 RUNNING；
    // ChatPage 的 activeRunId 也按这一语义决定是否提供停止入口。
    expect(selectContinuationActivity(
      's-1', { 's-1': ['run-running', 'run-done'] }, runsById, new Set(),
    )).toEqual({ kind: 'running', runId: 'run-running' });
  });

  it('superseded Run 不参与状态判定', () => {
    const superseded = { ...runsById['run-running'], isSuperseded: true };
    expect(selectContinuationActivity(
      's-1', { 's-1': ['run-running'] }, { 'run-running': superseded }, new Set(),
    )).toBeUndefined();
  });

  it('已回答/已终止的问题不再把遗留 WAITING_USER_INPUT 显示成等待回答', () => {
    expect(selectContinuationActivity(
      's-1', { 's-1': ['run-waiting'] }, runsById, new Set(),
      { 'run-waiting': 'ANSWERED' },
    )).toBeUndefined();
    expect(selectContinuationActivity(
      's-1', { 's-1': ['run-waiting'] }, runsById, new Set(),
      { 'run-waiting': 'PENDING' },
    )).toEqual({ kind: 'waiting', runId: 'run-waiting' });
  });
});

describe('continuationMeta / continuationAction', () => {
  it('正常/失败/运行中/等待/离线文案可读且含时间', () => {
    const updatedAt = '2026-12-14T06:20:00Z';
    const target = session({ sessionId: 's-1', updatedAt, runCount: 3 });
    // 与 formatSessionMeta 共用本地时间格式；这里动态算期望，避免测试机时区不同。
    const time = new Date(updatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
    const label = `今天 ${time}`;
    expect(continuationMeta(target, undefined, false, NOW)).toBe(`上次会话 · 3 次运行 · ${label}`);
    expect(continuationMeta({ ...target, status: 'FAILED' }, undefined, false, NOW)).toBe(`上次运行失败 · ${label}`);
    expect(continuationMeta(target, { kind: 'running', runId: 'r' }, false, NOW)).toBe(`上次会话正在运行 · ${label}`);
    expect(continuationMeta(target, { kind: 'waiting', runId: 'r' }, false, NOW)).toBe(`上次会话在等你回答 · ${label}`);
    expect(continuationMeta(target, undefined, true, NOW)).toBe(`离线 · 3 次运行 · ${label}`);
  });

  it('动作与状态一致', () => {
    expect(continuationAction(undefined)).toBe('继续对话');
    expect(continuationAction({ kind: 'running', runId: 'r' })).toBe('查看进度');
    expect(continuationAction({ kind: 'waiting', runId: 'r' })).toBe('去回答');
  });
});
