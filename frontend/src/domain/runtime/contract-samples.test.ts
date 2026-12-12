import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { deriveRunUserInput, readWaitingUserInputEvent } from '@/features/conversation/user-input';
import { createInitialState, runtimeReducer } from './event-reducer';
import type { RunSummary, RuntimeEvent } from './types';

/**
 * T-20261201-22 前端契约测试：直接消费 docs/contracts/runtime-event-v1/ 的样例，
 * 不复制第二份 JSON，避免样例漂移。
 *
 * samples 目录缺失时整组 skip；需要硬失败时使用：
 *   REQUIRE_CONTRACT_SAMPLES=1 npx vitest run src/domain/runtime/contract-samples.test.ts
 */
const here = dirname(fileURLToPath(import.meta.url));
const sampleDir = resolve(here, '../../../../docs/contracts/runtime-event-v1');
const samplesAvailable = existsSync(sampleDir);
const requireSamples = process.env.REQUIRE_CONTRACT_SAMPLES === '1';

/** 与 frontend `RuntimeEventType` / backend `RuntimeEventType` 枚举保持一致；RUN_CREATED 只是 reducer action，不是事件。 */
const productionEventTypes = new Set([
  'RUN_STARTED', 'INPUT_FILE', 'RUN_STATUS', 'LLM_RESPONSE', 'LLM_REASONING', 'LLM_STREAM_DELTA',
  'CONTEXT_USAGE', 'LLM_RETRY', 'LLM_FAILED',
  'TOOL_STARTED', 'TOOL_PROGRESS', 'REPORT_CONTENT_DELTA', 'TOOL_RESULT', 'ARTIFACT_CREATED',
  'DESKTOP_CONTROL', 'RUN_WAITING_USER_INPUT', 'RUN_COMPLETED', 'RUN_FAILED', 'RUN_CANCELLED',
]);

/** 握手夹具：描述 POST /run 响应头与首个 RUN_STARTED，不是 wire event。 */
const handshakeSample = 'run-created.json';
/** 旧回放对象，不是单条事件。 */
const replaySample = 'replay-v1-pre-hitl.json';
/** 单条 wire 事件样例（逐文件独立消费）。 */
const eventSampleFiles = [
  'run-started.json',
  'llm-response.json',
  'tool-started.json',
  'tool-progress.json',
  'tool-result.json',
  'artifact-created.json',
  'run-waiting-user-input-question.json',
  'run-waiting-user-input-desktop.json',
  'run-cancelled.json',
  'run-completed.json',
  'run-failed.json',
] as const;
const requiredSamples = [handshakeSample, ...eventSampleFiles, replaySample] as const;

function readJson(name: string): unknown {
  return JSON.parse(readFileSync(resolve(sampleDir, name), 'utf8')) as unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asEvents(raw: unknown): RuntimeEvent[] {
  if (Array.isArray(raw)) return raw as RuntimeEvent[];
  if (isRecord(raw) && Array.isArray(raw.events)) return raw.events as RuntimeEvent[];
  return [raw as RuntimeEvent];
}

function sampleEvents(name: string): RuntimeEvent[] {
  return asEvents(readJson(name));
}

function runFromEvent(event: RuntimeEvent, status: RunSummary['status'] = 'RUNNING'): RunSummary {
  return {
    runId: event.runId,
    sessionId: event.sessionId,
    requestId: event.requestId,
    agentId: event.agentId,
    task: '契约样例任务',
    status,
  };
}

function ingestSingle(event: RuntimeEvent) {
  let state = runtimeReducer(createInitialState(event.sessionId), { type: 'RUN_CREATED', run: runFromEvent(event) });
  state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event });
  return state;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe.skipIf(!samplesAvailable)('Runtime Event v1 样例（docs/contracts/runtime-event-v1）', () => {
  it('包含 T-22 要求的全部样例文件', () => {
    const files = readdirSync(sampleDir);
    requiredSamples.forEach((name) => expect(files, `缺少样例 ${name}`).toContain(name));
  });

  it('握手夹具与首个事件一致：X-Run-Id/X-Request-Id 对齐 RUN_STARTED', () => {
    const handshake = readJson(handshakeSample);
    expect(isRecord(handshake)).toBe(true);
    if (!isRecord(handshake) || !isRecord(handshake.run) || !isRecord(handshake.headers)) {
      throw new Error('run-created.json 缺少 run/headers');
    }
    expect(handshake.kind).toBe('run-created-handshake');
    expect(handshake.firstEventFile).toBe('run-started.json');

    const { run, headers } = handshake;
    expect(headers['X-Run-Id']).toBe(run.runId);
    expect(headers['X-Request-Id']).toBe(run.requestId);
    expect(typeof run.sessionId).toBe('string');
    expect(typeof run.agentId).toBe('string');

    const first = sampleEvents('run-started.json')[0];
    expect(first.eventType).toBe('RUN_STARTED');
    expect(first.sequence).toBe(1);
    expect(first.runId).toBe(run.runId);
    expect(first.sessionId).toBe(run.sessionId);
    expect(first.requestId).toBe(run.requestId);
    expect(first.agentId).toBe(run.agentId);
    expect((first.payload as { task?: string }).task).toBe(run.task);
  });

  it('每个事件信封字段完整且类型正确', () => {
    eventSampleFiles
      .forEach((name) => {
        sampleEvents(name).forEach((event) => {
          expect(event.schemaVersion, `${name} schemaVersion`).toBe('v1');
          expect(typeof event.eventId === 'string' && event.eventId.length > 0, `${name} eventId`).toBe(true);
          expect(Number.isInteger(event.sequence) && event.sequence >= 1, `${name} sequence`).toBe(true);
          expect(Number.isFinite(Date.parse(event.occurredAt)), `${name} occurredAt`).toBe(true);
          expect(typeof event.eventType === 'string' && event.eventType.length > 0, `${name} eventType`).toBe(true);
          expect(productionEventTypes.has(event.eventType), `${name} eventType 未被生产端支持：${event.eventType}`).toBe(true);
          expect(typeof event.sessionId === 'string' && event.sessionId.length > 0, `${name} sessionId`).toBe(true);
          expect(typeof event.runId === 'string' && event.runId.length > 0, `${name} runId`).toBe(true);
          expect(typeof event.requestId === 'string' && event.requestId.length > 0, `${name} requestId`).toBe(true);
          expect(typeof event.agentId === 'string' && event.agentId.length > 0, `${name} agentId`).toBe(true);
          expect(isRecord(event.payload), `${name} payload`).toBe(true);
        });
      });
  });

  it('同一 Run 的样例 sequence 唯一；样例不含敏感展示字段', () => {
    const byRun = new Map<string, number[]>();
    eventSampleFiles
      .forEach((name) => sampleEvents(name).forEach((event) => {
        byRun.set(event.runId, [...(byRun.get(event.runId) ?? []), event.sequence]);
        const serialized = JSON.stringify(event.payload);
        expect(serialized).not.toContain('storageKey');
        expect(serialized).not.toContain('storageRef');
        expect(serialized).not.toContain('downloadUrl');
      }));
    byRun.forEach((sequences, runId) => {
      expect(new Set(sequences).size, `Run ${runId} 样例 sequence 重复`).toBe(sequences.length);
    });
  });

  it('reducer 可消费每个事件样例且不产生 issue', () => {
    eventSampleFiles
      .forEach((name) => {
        const events = sampleEvents(name);
        let state = runtimeReducer(createInitialState(events[0].sessionId), {
          type: 'RUN_CREATED',
          run: runFromEvent(events[0]),
        });
        events.forEach((event) => {
          state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event });
        });
        expect(state.issues, `${name} 不应产生 issue`).toEqual([]);
        expect(state.eventsByRunId[events[0].runId].map((item) => item.sequence))
          .toEqual(events.map((item) => item.sequence).sort((left, right) => left - right));
      });
  });

  it('带 requestId 的 QUESTION 是可回答问题', () => {
    const [sample] = sampleEvents('run-waiting-user-input-question.json');
    const event = clone(sample);
    // 样例的 expiresAt 是固定时间；避免样例日期过期后测试变成时间炸弹，只验证 requestId 语义。
    if (isRecord(event.payload)) delete (event.payload as Record<string, unknown>).expiresAt;
    expect(event.eventType).toBe('RUN_WAITING_USER_INPUT');
    const waiting = readWaitingUserInputEvent(event);
    expect(waiting?.requestId).toBeTruthy();
    expect(waiting?.kind).toBe('QUESTION');
    expect(waiting?.question).toBeTruthy();

    const state = ingestSingle(event);
    expect(state.runsById[event.runId].status).toBe('WAITING_USER_INPUT');
    const snapshot = deriveRunUserInput(
      state.runsById[event.runId],
      state.eventsByRunId[event.runId],
      {},
      { [event.runId]: { state: 'READY' } },
      {},
      new Set(),
    );
    expect(snapshot).toMatchObject({ requestId: waiting?.requestId, status: 'PENDING', kind: 'QUESTION' });
  });

  it('旧回放/桌面接管样例没有 payload.requestId，不得产生可回答问题', () => {
    const [event] = sampleEvents('run-waiting-user-input-desktop.json');
    expect(event.eventType).toBe('RUN_WAITING_USER_INPUT');
    const payload = event.payload as { requestId?: unknown };
    expect(payload.requestId).toBeUndefined();
    expect(readWaitingUserInputEvent(event)).toBeUndefined();

    const state = ingestSingle(event);
    expect(state.runsById[event.runId].status).toBe('WAITING_USER_INPUT');
    expect(state.issues).toEqual([]);
    expect(deriveRunUserInput(
      state.runsById[event.runId],
      state.eventsByRunId[event.runId],
      {},
      {},
      {},
      new Set(),
    )).toBeUndefined();
  });

  it('旧 replay 样例可加载，不崩溃，顺序正确', () => {
    const raw = readJson('replay-v1-pre-hitl.json');
    const events = asEvents(raw);
    expect(events.length).toBeGreaterThan(0);
    const replayRun = isRecord(raw) && isRecord(raw.run) ? raw.run : {};
    const run: RunSummary = {
      runId: String(replayRun.runId ?? events[0].runId),
      sessionId: String(replayRun.sessionId ?? events[0].sessionId),
      requestId: String(replayRun.requestId ?? events[0].requestId),
      agentId: String(replayRun.agentId ?? events[0].agentId),
      task: String(replayRun.task ?? '旧回放任务'),
      status: 'RUNNING',
    };
    let state = runtimeReducer(createInitialState(run.sessionId), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, { type: 'REPLAY_LOADED', run, events });
    expect(state.issues).toEqual([]);
    expect(state.eventsByRunId[run.runId].map((item) => item.sequence))
      .toEqual([...events].map((item) => item.sequence).sort((left, right) => left - right));
  });

  it('未知扩展字段被忽略，不影响核心字段', () => {
    const [base] = sampleEvents('llm-response.json');
    const extended = clone(base) as RuntimeEvent & { futureEnvelopeField?: string };
    extended.futureEnvelopeField = 'ignored';
    (extended.payload as Record<string, unknown>).futurePayloadField = { nested: true };

    const state = ingestSingle(extended);
    expect(state.issues).toEqual([]);
    const [stored] = state.eventsByRunId[base.runId];
    expect(stored).toMatchObject({
      eventId: base.eventId,
      sequence: base.sequence,
      eventType: 'LLM_RESPONSE',
    });
    expect((stored.payload as { text?: string }).text).toBe((base.payload as { text?: string }).text);
  });

  it('未知 schemaVersion 被拒绝并记录 issue，不进入生产状态', () => {
    const [base] = sampleEvents('run-started.json');
    const unknownVersion = { ...clone(base), schemaVersion: 'v2' } as unknown as RuntimeEvent;
    const state = ingestSingle(unknownVersion);
    expect(state.eventsByRunId[base.runId]).toEqual([]);
    expect(state.issues.at(-1)?.message).toContain('未知版本');
    expect(state.runsById[base.runId].dataIncomplete).toBe(true);
  });

  it('样例不存在第二份副本（防止漂移）', () => {
    const duplicateRoots = [
      resolve(here, '../../../../WhatUWish-app/src/test/resources/contracts/runtime-event-v1'),
      resolve(here, '../../../test/contracts/runtime-event-v1'),
    ];
    duplicateRoots
      .filter((root) => existsSync(root))
      .forEach((root) => {
        requiredSamples.forEach((name) => {
          const copyPath = resolve(root, name);
          if (!existsSync(copyPath)) return;
          const source = JSON.parse(readFileSync(resolve(sampleDir, name), 'utf8')) as unknown;
          const copy = JSON.parse(readFileSync(copyPath, 'utf8')) as unknown;
          expect(copy, `样例副本漂移：${copyPath}`).toEqual(source);
        });
      });
  });
});

describe('契约样例缺口', () => {
  it.skipIf(samplesAvailable || !requireSamples)('REQUIRE_CONTRACT_SAMPLES=1 时样例目录必须存在', () => {
    expect(samplesAvailable, `样例目录缺失：${sampleDir}`).toBe(true);
  });
});
