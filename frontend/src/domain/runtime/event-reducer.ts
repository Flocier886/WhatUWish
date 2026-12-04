import type { ArtifactViewV1 } from '@/features/artifacts/view/ArtifactView';
import type { ArtifactCreatedPayload, ArtifactPreviewDescriptor, ArtifactReference, ReportContentDeltaPayload, ReportLiveDraft, RunSummary, RuntimeConsoleState, RuntimeEvent, RuntimeIssue, ToolProgressPayload, ToolStartedPayload } from './types';
import { isTerminalStatus } from './types';

export type RuntimeAction =
  | { type: 'AGENTS_LOADING' }
  | { type: 'AGENTS_LOADED'; agents: RuntimeConsoleState['agents'] }
  | { type: 'AGENTS_FAILED'; message: string }
  | { type: 'RUN_CREATED'; run: RunSummary }
  | { type: 'RUNS_LOADED'; runs: RunSummary[]; prepend?: boolean }
  | { type: 'EVENT_RECEIVED'; event: RuntimeEvent }
  | { type: 'REPLAY_LOADED'; run: RunSummary; events: RuntimeEvent[] }
  | { type: 'RUN_SELECTED'; runId: string }
  | { type: 'SESSION_SELECTED'; sessionId: string }
  | { type: 'STREAM_STATE_CHANGED'; state: RuntimeConsoleState['streamState']; message?: string }
  | { type: 'ISSUE_REPORTED'; issue: RuntimeIssue };

export const createInitialState = (sessionId = ''): RuntimeConsoleState => ({
  agents: [],
  agentsLoadState: 'IDLE',
  activeSessionId: sessionId,
  runsById: {},
  runIdsBySession: {},
  eventsByRunId: {},
  artifactsById: {},
  reportDraftsByToolInvocationId: {},
  streamState: 'IDLE',
  issues: [],
});

const forbiddenArtifactKeys = new Set(['storageRef', 'storageKey', 'downloadUrl', 'previewUrl', 'path', 'localPath', 'content']);
const permittedArtifactKeys = new Set(['artifactId', 'reference', 'name', 'artifactType', 'mimeType', 'size', 'summary', 'visibility', 'sourceToolInvocationId', 'sourceStage', 'accessState', 'previewSupported', 'downloadSupported', 'view']);

const descriptorToken = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

function sanitizePreview(value: unknown): ArtifactPreviewDescriptor | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.kind !== 'string' || typeof candidate.schemaVersion !== 'string') return undefined;
  const kind = candidate.kind.trim();
  const schemaVersion = candidate.schemaVersion.trim();
  if (!descriptorToken.test(kind) || !descriptorToken.test(schemaVersion)) return undefined;
  return { kind, schemaVersion };
}

const accessStates = new Set<ArtifactViewV1['access']['state']>(['AVAILABLE', 'UNAVAILABLE', 'FORBIDDEN', 'NOT_FOUND']);
const missingReasons = new Set(['DELETED', 'EXPIRED', 'ACCESS_DENIED', 'STORAGE_UNAVAILABLE', 'UNKNOWN']);
const relativePathPattern = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;

function safeViewText(value: unknown, max = 512): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text && text.length <= max ? text : undefined;
}

/** view.params 只保留 JSON 原始值，且拒绝敏感键。 */
function sanitizeViewParams(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const params: Record<string, unknown> = {};
  Object.entries(value as Record<string, unknown>).forEach(([key, item]) => {
    if (forbiddenArtifactKeys.has(key) || item === undefined) return;
    if (item === null || typeof item === 'string' || typeof item === 'boolean'
      || (typeof item === 'number' && Number.isFinite(item))) params[key] = item;
  });
  return Object.keys(params).length > 0 ? params : undefined;
}

function sanitizeArtifactView(value: unknown): ArtifactViewV1 | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const candidate = value as Record<string, unknown>;
  const artifactId = safeViewText(candidate.artifactId);
  const name = safeViewText(candidate.name);
  const accessCandidate = candidate.access && typeof candidate.access === 'object' && !Array.isArray(candidate.access)
    ? candidate.access as Record<string, unknown> : undefined;
  const accessState = accessCandidate?.state;
  if (!artifactId || !name || typeof accessState !== 'string' || !accessStates.has(accessState as ArtifactViewV1['access']['state'])) {
    return undefined;
  }
  const view: ArtifactViewV1 = {
    artifactId,
    name,
    access: {
      state: accessState as ArtifactViewV1['access']['state'],
      missingReason: typeof accessCandidate?.missingReason === 'string' && missingReasons.has(accessCandidate.missingReason)
        ? accessCandidate.missingReason as NonNullable<ArtifactViewV1['access']['missingReason']>
        : null,
      missingMessage: safeViewText(accessCandidate?.missingMessage, 200) ?? null,
    },
  };
  const schemaVersion = safeViewText(candidate.schemaVersion, 64);
  if (schemaVersion) view.schemaVersion = schemaVersion;
  const reference = safeViewText(candidate.reference);
  if (reference) view.reference = reference;
  const artifactType = safeViewText(candidate.artifactType, 128);
  if (artifactType) view.artifactType = artifactType;
  const mimeType = safeViewText(candidate.mimeType, 128);
  if (mimeType) view.mimeType = mimeType;
  if (typeof candidate.size === 'number' && Number.isFinite(candidate.size) && candidate.size >= 0) view.size = candidate.size;
  const summary = safeViewText(candidate.summary, 1000);
  if (summary) view.summary = summary;
  if (candidate.visibility === 'VISIBLE' || candidate.visibility === 'RESTRICTED') view.visibility = candidate.visibility;
  if (typeof candidate.primary === 'boolean' || candidate.primary === null) view.primary = candidate.primary;
  const relativePath = safeViewText(candidate.relativePath, 255);
  // 只接受受控相对路径；绝对路径与反斜杠一律丢弃。
  if (relativePath && relativePath === relativePath.trim() && !relativePath.includes('\\')
    && !relativePath.startsWith('/') && relativePathPattern.test(relativePath)) view.relativePath = relativePath;
  if (candidate.preview && typeof candidate.preview === 'object' && !Array.isArray(candidate.preview)) {
    const preview = candidate.preview as Record<string, unknown>;
    const kind = safeViewText(preview.kind, 64);
    const previewSchema = safeViewText(preview.schemaVersion, 64);
    if (kind && previewSchema && descriptorToken.test(kind) && descriptorToken.test(previewSchema)) {
      view.preview = { kind, schemaVersion: previewSchema, params: sanitizeViewParams(preview.params) };
    }
  }
  if (candidate.capabilities && typeof candidate.capabilities === 'object' && !Array.isArray(candidate.capabilities)) {
    const capabilities = candidate.capabilities as Record<string, unknown>;
    const sanitized: { preview?: boolean; download?: boolean } = {};
    if (typeof capabilities.preview === 'boolean') sanitized.preview = capabilities.preview;
    if (typeof capabilities.download === 'boolean') sanitized.download = capabilities.download;
    if (Object.keys(sanitized).length > 0) view.capabilities = sanitized;
  }
  if (candidate.provenance && typeof candidate.provenance === 'object' && !Array.isArray(candidate.provenance)) {
    const provenance = candidate.provenance as Record<string, unknown>;
    const sanitized: ArtifactViewV1['provenance'] = {};
    const sourceType = safeViewText(provenance.sourceType, 128);
    const sourceName = safeViewText(provenance.sourceName, 128);
    const toolInvocationId = safeViewText(provenance.toolInvocationId, 128);
    const toolCallId = safeViewText(provenance.toolCallId, 128);
    const stage = safeViewText(provenance.stage, 128);
    if (sourceType) sanitized.sourceType = sourceType;
    if (sourceName) sanitized.sourceName = sourceName;
    if (toolInvocationId) sanitized.toolInvocationId = toolInvocationId;
    if (toolCallId) sanitized.toolCallId = toolCallId;
    if (typeof provenance.stepNo === 'number' && Number.isInteger(provenance.stepNo) && provenance.stepNo >= 0) sanitized.stepNo = provenance.stepNo;
    if (stage) sanitized.stage = stage;
    if (Object.keys(sanitized).length > 0) view.provenance = sanitized;
  }
  return view;
}

export function sanitizeArtifact(payload: ArtifactCreatedPayload, runId = ''): ArtifactReference {
  const candidate = payload as unknown as Record<string, unknown>;
  const sanitized: Record<string, unknown> = {};
  Object.entries(candidate).forEach(([key, value]) => {
    if (key === 'view') return;
    if (permittedArtifactKeys.has(key) && !forbiddenArtifactKeys.has(key)) sanitized[key] = value;
  });
  const preview = sanitizePreview(candidate.preview);
  if (preview) sanitized.preview = preview;
  const view = sanitizeArtifactView(candidate.view);
  if (view) sanitized.view = view;
  return { ...(sanitized as unknown as ArtifactReference), runId };
}

function appendIssue(state: RuntimeConsoleState, issue: RuntimeIssue): RuntimeConsoleState {
  return { ...state, issues: [...state.issues.slice(-19), issue] };
}

const associations = new Set<ToolStartedPayload['association']>(['PERSISTED', 'INFERRED', 'ORPHAN']);
const reportOutputTypes = new Set<ReportContentDeltaPayload['outputType']>(['markdown', 'html', 'ppt']);
const MAX_REPORT_DRAFT_LENGTH = 48_000;

function sanitizeToolStarted(payload: Partial<ToolStartedPayload>): ToolStartedPayload | undefined {
  if (typeof payload.toolInvocationId !== 'string' || !payload.toolInvocationId.trim()
    || typeof payload.toolName !== 'string' || !payload.toolName.trim()
    || payload.status !== 'RUNNING') return undefined;
  const sanitized: ToolStartedPayload = {
    toolInvocationId: payload.toolInvocationId.trim(),
    toolName: payload.toolName.trim(),
    status: 'RUNNING',
  };
  if (typeof payload.toolCallId === 'string' && payload.toolCallId.trim()) sanitized.toolCallId = payload.toolCallId.trim();
  if (typeof payload.parentLlmInvocationId === 'string' && payload.parentLlmInvocationId.trim()) sanitized.parentLlmInvocationId = payload.parentLlmInvocationId.trim();
  if (typeof payload.stepNo === 'number' && Number.isInteger(payload.stepNo) && payload.stepNo >= 0) sanitized.stepNo = payload.stepNo;
  if (typeof payload.dispatchOrder === 'number' && Number.isInteger(payload.dispatchOrder) && payload.dispatchOrder >= 0) sanitized.dispatchOrder = payload.dispatchOrder;
  if (payload.association && associations.has(payload.association)) sanitized.association = payload.association;
  if (typeof payload.argumentsSummary === 'string' && payload.argumentsSummary.trim()) sanitized.argumentsSummary = payload.argumentsSummary.trim();
  return sanitized;
}

function sanitizeReportContentDelta(payload: Partial<ReportContentDeltaPayload>): ReportContentDeltaPayload | undefined {
  if (payload.schemaVersion !== 'report.content_delta.v1'
    || typeof payload.toolInvocationId !== 'string' || !payload.toolInvocationId.trim()
    || typeof payload.toolName !== 'string' || !payload.toolName.trim()
    || typeof payload.outputType !== 'string' || !reportOutputTypes.has(payload.outputType as ReportContentDeltaPayload['outputType'])
    || !Number.isInteger(payload.chunkIndex) || Number(payload.chunkIndex) < 1
    || typeof payload.content !== 'string' || !payload.content.trim() || payload.content.length > 4000) return undefined;
  return {
    schemaVersion: 'report.content_delta.v1',
    toolInvocationId: payload.toolInvocationId.trim(),
    toolName: payload.toolName.trim(),
    outputType: payload.outputType as ReportContentDeltaPayload['outputType'],
    chunkIndex: Number(payload.chunkIndex),
    content: payload.content,
  };
}

function clearReportDraftsForRun(state: RuntimeConsoleState, runId: string): RuntimeConsoleState {
  const entries = Object.entries(state.reportDraftsByToolInvocationId)
    .filter(([, draft]) => draft.runId !== runId);
  if (entries.length === Object.keys(state.reportDraftsByToolInvocationId).length) return state;
  return { ...state, reportDraftsByToolInvocationId: Object.fromEntries(entries) };
}

function applyReportContentDelta(state: RuntimeConsoleState, event: RuntimeEvent, payload: ReportContentDeltaPayload): RuntimeConsoleState {
  const existing = state.reportDraftsByToolInvocationId[payload.toolInvocationId];
  if (existing && (existing.runId !== event.runId || payload.chunkIndex <= existing.lastChunkIndex)) return state;
  const accumulated = `${existing?.content ?? ''}${payload.content}`;
  const truncated = accumulated.length > MAX_REPORT_DRAFT_LENGTH;
  const content = truncated ? accumulated.slice(-MAX_REPORT_DRAFT_LENGTH) : accumulated;
  const draft: ReportLiveDraft = {
    runId: event.runId,
    toolInvocationId: payload.toolInvocationId,
    toolName: payload.toolName,
    outputType: payload.outputType,
    lastChunkIndex: payload.chunkIndex,
    content,
    truncated: existing?.truncated || truncated,
  };
  return {
    ...state,
    reportDraftsByToolInvocationId: { ...state.reportDraftsByToolInvocationId, [draft.toolInvocationId]: draft },
  };
}

/** T-34：退避重连与回退轮询期间，replay 轮询不得把可见连接状态降为 STREAMING。 */
function isTransientConnectionState(streamState: RuntimeConsoleState['streamState']): boolean {
  return streamState === 'RECONNECTING' || streamState === 'REPLAY_FALLBACK';
}

function reportEventIssue(state: RuntimeConsoleState, event: Partial<RuntimeEvent>, message: string): RuntimeConsoleState {
  const withIssue = appendIssue(state, { id: `issue-${Date.now()}-${state.issues.length}`, runId: event.runId, message });
  if (!event.runId || !withIssue.runsById[event.runId]) return withIssue;
  return {
    ...withIssue,
    runsById: { ...withIssue.runsById, [event.runId]: { ...withIssue.runsById[event.runId], dataIncomplete: true } },
  };
}

function addRun(state: RuntimeConsoleState, run: RunSummary): RuntimeConsoleState {
  const currentIds = state.runIdsBySession[run.sessionId] ?? [];
  const runIds = currentIds.includes(run.runId) ? currentIds : [run.runId, ...currentIds];
  return {
    ...state,
    activeSessionId: run.sessionId,
    selectedRunId: run.runId,
    runsById: { ...state.runsById, [run.runId]: run },
    runIdsBySession: { ...state.runIdsBySession, [run.sessionId]: runIds },
    eventsByRunId: state.eventsByRunId[run.runId] ? state.eventsByRunId : { ...state.eventsByRunId, [run.runId]: [] },
  };
}

function applyTerminalEvent(run: RunSummary, event: RuntimeEvent): RunSummary {
  if (event.eventType === 'RUN_WAITING_USER_INPUT') return { ...run, status: 'WAITING_USER_INPUT', finishedAt: event.occurredAt };
  if (event.eventType === 'RUN_COMPLETED') {
    const payload = event.payload as { summary: string };
    return { ...run, status: 'COMPLETED', summary: payload.summary, finishedAt: event.occurredAt };
  }
  if (event.eventType === 'RUN_FAILED') {
    const payload = event.payload as { errorCode?: string; errorMessage: string };
    return { ...run, status: 'FAILED', finishedAt: event.occurredAt, error: { code: payload.errorCode, message: payload.errorMessage } };
  }
  if (event.eventType === 'RUN_CANCELLED') {
    // 取消是独立终态：不写 error、不写 summary，避免被当作失败或完成。
    return { ...run, status: 'CANCELLED', finishedAt: event.occurredAt };
  }
  if (event.eventType === 'RUN_STARTED' || event.eventType === 'RUN_STATUS') {
    const payload = event.payload as { status: RunSummary['status'] };
    return { ...run, status: payload.status, startedAt: run.startedAt ?? event.occurredAt };
  }
  return run;
}

function ingestEvent(state: RuntimeConsoleState, event: RuntimeEvent): RuntimeConsoleState {
  if (event.schemaVersion !== 'v1' || !event.eventId || !event.runId || !event.sessionId || !event.requestId || !event.agentId || event.sequence < 1) {
    return reportEventIssue(state, event, '收到缺少稳定关联字段、未知版本或无效 sequence 的运行事件。');
  }
  const run = state.runsById[event.runId];
  if (!run) return reportEventIssue(state, event, '收到的事件未关联到当前已知 Run。');
  if (isTerminalStatus(run.status) && event.eventType !== 'RUN_COMPLETED' && event.eventType !== 'RUN_FAILED'
    && event.eventType !== 'RUN_WAITING_USER_INPUT' && event.eventType !== 'RUN_CANCELLED') return state;
  let acceptedEvent = event;
  if (event.eventType === 'TOOL_STARTED') {
    const payload = sanitizeToolStarted(event.payload as Partial<ToolStartedPayload>);
    if (!payload) return reportEventIssue(state, event, '工具开始事件缺少稳定调用身份、工具名称或 RUNNING 状态。');
    acceptedEvent = { ...event, payload };
  }
  if (event.eventType === 'TOOL_PROGRESS') {
    const payload = event.payload as Partial<ToolProgressPayload>;
    if (!payload.runtimeEventId || payload.runtimeEventId !== event.eventId || !payload.toolInvocationId) {
      return reportEventIssue(state, event, '工具过程事件缺少稳定事实身份或调用归属。');
    }
  }
  if (event.eventType === 'REPORT_CONTENT_DELTA') {
    const payload = sanitizeReportContentDelta(event.payload as Partial<ReportContentDeltaPayload>);
    if (!payload) return reportEventIssue(state, event, 'Report 正文增量不符合受控 Live 协议。');
    acceptedEvent = { ...event, payload };
  }

  const existing = state.eventsByRunId[event.runId] ?? [];
  if (existing.some((item) => item.eventId === event.eventId)) return state;
  if (existing.some((item) => item.sequence === event.sequence)) {
    return reportEventIssue(state, event, `Run ${event.runId} 收到重复 sequence ${event.sequence} 的不同事件。`);
  }

  const events = [...existing, acceptedEvent].sort((left, right) => left.sequence - right.sequence);
  const updatedRun = applyTerminalEvent(run, acceptedEvent);
  const next: RuntimeConsoleState = {
    ...state,
    eventsByRunId: { ...state.eventsByRunId, [event.runId]: events },
    runsById: { ...state.runsById, [event.runId]: updatedRun },
    streamState: acceptedEvent.eventType === 'RUN_COMPLETED' || acceptedEvent.eventType === 'RUN_FAILED'
      || acceptedEvent.eventType === 'RUN_WAITING_USER_INPUT' || acceptedEvent.eventType === 'RUN_CANCELLED' ? 'IDLE' : 'STREAMING',
  };
  let nextWithDraft = next;
  if (acceptedEvent.eventType === 'REPORT_CONTENT_DELTA') {
    nextWithDraft = applyReportContentDelta(next, acceptedEvent, acceptedEvent.payload as ReportContentDeltaPayload);
  }
  if (acceptedEvent.eventType === 'RUN_COMPLETED' || acceptedEvent.eventType === 'RUN_FAILED'
    || acceptedEvent.eventType === 'RUN_CANCELLED') {
    nextWithDraft = clearReportDraftsForRun(nextWithDraft, event.runId);
  }
  if (event.eventType === 'ARTIFACT_CREATED') {
    const artifact = sanitizeArtifact(event.payload as ArtifactCreatedPayload, event.runId);
    if (!artifact.artifactId || !artifact.reference || !artifact.name || !artifact.artifactType || !artifact.visibility) {
      return reportEventIssue(nextWithDraft, event, 'artifact 事件缺少安全展示所需的元数据。');
    }
    return { ...nextWithDraft, artifactsById: { ...nextWithDraft.artifactsById, [artifact.artifactId]: artifact } };
  }
  return nextWithDraft;
}

export function runtimeReducer(state: RuntimeConsoleState, action: RuntimeAction): RuntimeConsoleState {
  switch (action.type) {
    case 'AGENTS_LOADING': return { ...state, agentsLoadState: 'LOADING' };
    case 'AGENTS_LOADED': return { ...state, agents: action.agents, agentsLoadState: 'READY' };
    case 'AGENTS_FAILED': return { ...state, agentsLoadState: 'ERROR', issues: [...state.issues, { id: `agents-${Date.now()}`, message: action.message }] };
    case 'RUN_CREATED': return addRun(state, action.run);
    case 'RUNS_LOADED': {
      // 更早的记录需要插到会话头部；倒序处理配合前插可保持输入顺序。
      const ordered = action.prepend ? [...action.runs].reverse() : action.runs;
      return ordered.reduce((next, run) => {
        const currentIds = next.runIdsBySession[run.sessionId] ?? [];
        const ids = currentIds.includes(run.runId) ? currentIds
          : action.prepend ? [run.runId, ...currentIds] : [...currentIds, run.runId];
        const existing = next.runsById[run.runId];
        // T-16：列表查询缓存不得把终态回退成 RUNNING；只允许合并终态或非终态间的更新。
        let merged = existing && isTerminalStatus(existing.status) && !isTerminalStatus(run.status)
          ? { ...run, ...existing }
          : { ...existing, ...run };
        // T-32：列表快照可能不带 summary；不得覆盖已持久化的 COMPLETED 摘要。
        if (merged.status === 'COMPLETED' && !merged.summary
          && existing?.status === 'COMPLETED' && existing.summary) {
          merged = { ...merged, summary: existing.summary };
        }
        return {
          ...next,
          runsById: { ...next.runsById, [run.runId]: merged },
          runIdsBySession: { ...next.runIdsBySession, [run.sessionId]: ids },
          eventsByRunId: next.eventsByRunId[run.runId] ? next.eventsByRunId : { ...next.eventsByRunId, [run.runId]: [] },
        };
      }, state);
    }
    case 'EVENT_RECEIVED': return ingestEvent(state, action.event);
    case 'SESSION_SELECTED': return { ...state, activeSessionId: action.sessionId, selectedRunId: undefined };
    case 'RUN_SELECTED': return state.runsById[action.runId] ? { ...state, selectedRunId: action.runId } : state;
    case 'STREAM_STATE_CHANGED': {
      const next = action.message
        ? appendIssue({ ...state, streamState: action.state }, { id: `stream-${Date.now()}`, message: action.message })
        : { ...state, streamState: action.state };
      if (action.state !== 'ERROR') return next;
      const activeRunIds = Object.values(next.runsById)
        .filter((run) => !isTerminalStatus(run.status))
        .map((run) => run.runId);
      return activeRunIds.reduce((current, runId) => clearReportDraftsForRun(current, runId), next);
    }
    case 'ISSUE_REPORTED': return appendIssue(state, action.issue);
    case 'REPLAY_LOADED': {
      const previous = state.runsById[action.run.runId];
      const replayingRun = { ...action.run, status: 'RUNNING' as const, finishedAt: undefined, summary: undefined, error: undefined, isHistorical: true };
      let next = clearReportDraftsForRun(
        addRun({ ...state, eventsByRunId: { ...state.eventsByRunId, [action.run.runId]: [] } }, replayingRun),
        action.run.runId,
      );
      [...action.events].sort((left, right) => left.sequence - right.sequence).forEach((event) => { next = ingestEvent(next, event); });
      // T-32：非终态 replay 不继承旧摘要，避免运行中误显示上一次完成结果。
      if (!isTerminalStatus(action.run.status)) {
        const current = next.runsById[action.run.runId];
        // T-33/T-34：退避重连或回退轮询中的非终态 replay 不得把可见连接状态降为 STREAMING；
        // 若 replay 事件已带终态，ingestEvent 已置 IDLE，不在此恢复。
        if (isTransientConnectionState(state.streamState) && current && !isTerminalStatus(current.status)) {
          return { ...next, streamState: state.streamState };
        }
        return next;
      }
      const current = next.runsById[action.run.runId];
      if (!current) return next;
      // T-18/T-32：续流可能因 dataIncomplete 缺少终态事件；已持久化的 Run 摘要仍是权威终态，
      // 否则等待/HITL 或已完成的 Run 会被回放误显示为 RUNNING，且空 summary 会覆盖旧摘要。
      const currentTerminal = isTerminalStatus(current.status);
      const status = currentTerminal ? current.status : action.run.status;
      const summary = status === 'COMPLETED'
        ? current.summary ?? action.run.summary
          ?? (previous?.status === 'COMPLETED' ? previous.summary : undefined)
        : status === 'FAILED'
          // W1-3：续流可能缺少 RUN_FAILED 终态事件；顶层 error.message 仍可给出失败原因。
          ? current.summary ?? action.run.summary ?? action.run.error?.message
            ?? (previous?.status === 'FAILED' ? previous.summary : undefined)
          : undefined;
      const finishedAt = current.finishedAt ?? action.run.finishedAt
        ?? (previous && isTerminalStatus(previous.status) ? previous.finishedAt : undefined);
      const error = status === 'FAILED'
        ? current.error ?? action.run.error
          ?? (previous?.status === 'FAILED' ? previous.error : undefined)
        : undefined;
      if (currentTerminal && status === current.status && summary === current.summary
        && finishedAt === current.finishedAt && error === current.error) return next;
      return {
        ...next,
        streamState: 'IDLE',
        runsById: {
          ...next.runsById,
          [action.run.runId]: { ...current, status, finishedAt, summary, error },
        },
      };
    }
    default: return state;
  }
}
