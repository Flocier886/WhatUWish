import {
  safeArtifactVersions, safePreviewUnavailable, safeVersionCount, safeVersionId,
} from '@/features/artifacts/view/ArtifactView';
import type { ArtifactViewV1 } from './artifact-view';
import { latestContextUsage, sanitizeContextUsage, sanitizeLlmFailed, sanitizeLlmRetry } from './observability';
import type { ArtifactCreatedPayload, ArtifactPreviewDescriptor, ArtifactReference, LlmFinalChannels, LlmPendingChunks, LlmResponsePayload, LlmRetryPayload, LlmStreamChannel, LlmStreamDeltaPayload, LlmStreamDraft, ReportContentDeltaPayload, ReportLiveDraft, RunSummary, RunSupersededPayload, RuntimeConsoleState, RuntimeEvent, RuntimeIssue, SupersedeMode, ToolArgsDeltaPayload, ToolArgsDraft, ToolArgsPendingChunks, ToolProgressPayload, ToolStartedPayload } from './types';
import { isTerminalStatus } from './types';

export type RuntimeAction =
  | { type: 'AGENTS_LOADING' }
  | { type: 'AGENTS_LOADED'; agents: RuntimeConsoleState['agents'] }
  | { type: 'AGENTS_FAILED'; message: string }
  | { type: 'RUN_CREATED'; run: RunSummary }
  /** 会话跟随流发现的 Run：只补缺失快照，不改变选中轮与当前会话。 */
  | { type: 'RUN_DISCOVERED'; run: RunSummary }
  | { type: 'RUNS_LOADED'; runs: RunSummary[]; prepend?: boolean }
  /** T-20261212-137：服务端确认替代/回退后只标记隐藏；不物理删除 Run/事件/产物。 */
  | { type: 'RUNS_SUPERSEDED'; runIds: string[]; mode?: SupersedeMode; supersededByRunId?: string; supersededAt?: string }
  /** T-13：allowLlmBaseline 只由续接连接携带，用于首个 chunkIndex>1 建立新基线。 */
  | { type: 'EVENT_RECEIVED'; event: RuntimeEvent; allowLlmBaseline?: boolean }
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
  llmDraftsByInvocationId: {},
  llmFinalChannelsByInvocationId: {},
  llmPendingChunksByInvocationId: {},
  toolArgsDraftsByToolCallId: {},
  toolArgsPendingChunksByToolCallId: {},
  llmArchivedDraftsByRunId: {},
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
  const createdAt = safeViewText(candidate.createdAt, 64);
  if (createdAt) view.createdAt = createdAt;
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
  // T-166 additive：只转发受控的 OVERSIZE 原因；旧事件无该字段时保持缺省。
  const previewUnavailable = safePreviewUnavailable(candidate.previewUnavailable);
  if (previewUnavailable) view.previewUnavailable = previewUnavailable;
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
    const runTask = safeViewText(provenance.runTask, 2000);
    if (sourceType) sanitized.sourceType = sourceType;
    if (sourceName) sanitized.sourceName = sourceName;
    if (toolInvocationId) sanitized.toolInvocationId = toolInvocationId;
    if (toolCallId) sanitized.toolCallId = toolCallId;
    if (typeof provenance.stepNo === 'number' && Number.isInteger(provenance.stepNo) && provenance.stepNo >= 0) sanitized.stepNo = provenance.stepNo;
    if (stage) sanitized.stage = stage;
    if (runTask) sanitized.runTask = runTask;
    if (Object.keys(sanitized).length > 0) view.provenance = sanitized;
  }
  // T-20261212-145：只保留版本句柄与安全元数据；未知字段/存储字段不会进入视图。
  const versionCount = safeVersionCount(candidate.versionCount);
  if (versionCount !== undefined) view.versionCount = versionCount;
  const currentVersionId = safeVersionId(candidate.currentVersionId);
  if (currentVersionId) view.currentVersionId = currentVersionId;
  const versions = safeArtifactVersions(candidate.versions);
  if (versions) view.versions = versions;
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

const LLM_STREAM_SCHEMA_VERSION = 'llm.stream_delta.v1';
const MAX_LLM_STREAM_TEXT_LENGTH = 2000;

type LlmStreamValidation =
  | { kind: 'accepted'; payload: LlmStreamDeltaPayload }
  | { kind: 'unknown-version' }
  | { kind: 'invalid'; message: string };

/** D-041：scene 只做展示/诊断，按 channel 固定；不参与草稿合并。 */
function sceneForLlmChannel(channel: LlmStreamChannel): string {
  return channel === 'content' ? 'react_tool_ask' : 'llm_reasoning';
}

function emptyLlmPending(): LlmPendingChunks {
  return { reasoning: {}, content: {} };
}

function hasLlmPending(pending: LlmPendingChunks): boolean {
  return Object.keys(pending.reasoning).length > 0 || Object.keys(pending.content).length > 0;
}

function sanitizeLlmStreamDelta(payload: Partial<LlmStreamDeltaPayload> | undefined): LlmStreamValidation {
  if (!payload) return { kind: 'invalid', message: 'LLM 流式增量缺少 payload。' };
  // 未知 payload 版本是“拒绝并记录”，不是结构损坏；不得升级为 dataIncomplete。
  if (payload.schemaVersion !== LLM_STREAM_SCHEMA_VERSION) return { kind: 'unknown-version' };
  if (typeof payload.llmInvocationId !== 'string' || !payload.llmInvocationId.trim()) {
    return { kind: 'invalid', message: 'LLM 流式增量缺少稳定的调用身份。' };
  }
  if (payload.channel !== 'content' && payload.channel !== 'reasoning') {
    return { kind: 'invalid', message: 'LLM 流式增量的 channel 不受支持。' };
  }
  if (!Number.isInteger(payload.chunkIndex) || Number(payload.chunkIndex) < 1) {
    return { kind: 'invalid', message: 'LLM 流式增量的 chunkIndex 无效。' };
  }
  // 空白是合法增量：只拒绝空串与超长，不 trim、不跳过。
  if (typeof payload.text !== 'string' || payload.text.length < 1 || payload.text.length > MAX_LLM_STREAM_TEXT_LENGTH) {
    return { kind: 'invalid', message: 'LLM 流式增量的文本为空或超过单条上限。' };
  }
  const sanitized: LlmStreamDeltaPayload = {
    schemaVersion: LLM_STREAM_SCHEMA_VERSION,
    llmInvocationId: payload.llmInvocationId.trim(),
    channel: payload.channel,
    chunkIndex: Number(payload.chunkIndex),
    text: payload.text,
  };
  if (typeof payload.stepNo === 'number' && Number.isInteger(payload.stepNo) && payload.stepNo >= 0) {
    sanitized.stepNo = payload.stepNo;
  }
  if (typeof payload.scene === 'string' || payload.scene === null) sanitized.scene = payload.scene;
  return { kind: 'accepted', payload: sanitized };
}

function appendLlmDraftChunk(
  draft: LlmStreamDraft,
  channel: LlmStreamChannel,
  chunkIndex: number,
  text: string,
): LlmStreamDraft {
  if (channel === 'content') {
    return {
      ...draft,
      content: draft.content + text,
      lastChunkIndex: { ...draft.lastChunkIndex, content: chunkIndex },
    };
  }
  return {
    ...draft,
    reasoning: draft.reasoning + text,
    lastChunkIndex: { ...draft.lastChunkIndex, reasoning: chunkIndex },
  };
}

/** 当前 index 补齐后，把后续连续缓冲分片按序并入。 */
function flushLlmPending(
  draft: LlmStreamDraft,
  pending: LlmPendingChunks,
  channel: LlmStreamChannel,
): { draft: LlmStreamDraft; pending: LlmPendingChunks } {
  const buffered = pending[channel];
  let next = draft;
  let index = next.lastChunkIndex[channel] + 1;
  while (buffered[index] !== undefined) {
    next = appendLlmDraftChunk(next, channel, index, buffered[index]);
    index += 1;
  }
  const remaining: Record<number, string> = {};
  Object.entries(buffered).forEach(([key, value]) => {
    const chunkIndex = Number(key);
    if (chunkIndex > next.lastChunkIndex[channel]) remaining[chunkIndex] = value;
  });
  return { draft: next, pending: { ...pending, [channel]: remaining } };
}

/** 工具执行期间接受同 invocation 的正文增量属于协议违例；只查当前 Run 的未结束工具调用。 */
function hasRunningToolForInvocation(events: RuntimeEvent[], llmInvocationId: string): boolean {
  const running = new Set<string>();
  events.forEach((event) => {
    const payload = event.payload as { toolInvocationId?: string; parentLlmInvocationId?: string };
    if (event.eventType === 'TOOL_STARTED' && payload.parentLlmInvocationId === llmInvocationId
      && typeof payload.toolInvocationId === 'string') {
      running.add(payload.toolInvocationId);
    }
    if (event.eventType === 'TOOL_RESULT' && typeof payload.toolInvocationId === 'string') {
      running.delete(payload.toolInvocationId);
    }
  });
  return running.size > 0;
}

function applyLlmStreamDelta(
  state: RuntimeConsoleState,
  event: RuntimeEvent,
  payload: LlmStreamDeltaPayload,
  allowLlmBaseline: boolean,
): RuntimeConsoleState {
  const invocationId = payload.llmInvocationId;
  // final 后迟到的同 channel delta：丢弃，不重建草稿。
  if (state.llmFinalChannelsByInvocationId[invocationId]?.[payload.channel]) return state;
  if (payload.channel === 'content'
    && hasRunningToolForInvocation(state.eventsByRunId[event.runId] ?? [], invocationId)) {
    return appendIssue(state, {
      id: `llm-stream-${Date.now()}-${state.issues.length}`,
      runId: event.runId,
      sessionId: event.sessionId,
      message: '工具执行期间收到同一次模型调用的正文增量，已丢弃。',
    });
  }
  const existing = state.llmDraftsByInvocationId[invocationId];
  if (existing && existing.runId !== event.runId) {
    return appendIssue(state, {
      id: `llm-stream-${Date.now()}-${state.issues.length}`,
      runId: event.runId,
      sessionId: event.sessionId,
      message: 'LLM 流式增量归属的 Run 与已有草稿冲突，已丢弃。',
    });
  }
  const pending = state.llmPendingChunksByInvocationId[invocationId] ?? emptyLlmPending();
  // 重复或回退：静默丢弃，不报错。
  if (payload.chunkIndex <= (existing?.lastChunkIndex[payload.channel] ?? 0)
    || pending[payload.channel][payload.chunkIndex] !== undefined) return state;

  let draft: LlmStreamDraft = existing ?? {
    runId: event.runId,
    llmInvocationId: invocationId,
    reasoning: '',
    content: '',
    lastChunkIndex: { reasoning: 0, content: 0 },
    truncated: false,
  };
  if (payload.stepNo !== undefined) draft = { ...draft, stepNo: payload.stepNo };
  draft = { ...draft, scene: sceneForLlmChannel(payload.channel) };

  let nextPending = pending;
  // T-13：续接后当前 invocation/channel 可能从 chunkIndex>1 开始（缺失前缀不补假文本）。
  // 必须按 channel 判断：reasoning 已建草稿不能阻止 content 的首帧建立基线。
  const channelLast = existing?.lastChunkIndex[payload.channel] ?? 0;
  const establishBaseline = allowLlmBaseline && channelLast === 0 && payload.chunkIndex > 1;
  if (establishBaseline) {
    draft = appendLlmDraftChunk(draft, payload.channel, payload.chunkIndex, payload.text);
    const flushed = flushLlmPending(draft, nextPending, payload.channel);
    draft = flushed.draft;
    nextPending = flushed.pending;
  } else if (payload.chunkIndex === draft.lastChunkIndex[payload.channel] + 1) {
    draft = appendLlmDraftChunk(draft, payload.channel, payload.chunkIndex, payload.text);
    const flushed = flushLlmPending(draft, nextPending, payload.channel);
    draft = flushed.draft;
    nextPending = flushed.pending;
  } else {
    // 断号：先按 chunkIndex 缓冲；补齐后再按序并入，避免乱序拼接。
    nextPending = {
      ...nextPending,
      [payload.channel]: { ...nextPending[payload.channel], [payload.chunkIndex]: payload.text },
    };
  }

  const pendingByInvocation = { ...state.llmPendingChunksByInvocationId };
  if (hasLlmPending(nextPending)) pendingByInvocation[invocationId] = nextPending;
  else delete pendingByInvocation[invocationId];
  return {
    ...state,
    llmDraftsByInvocationId: { ...state.llmDraftsByInvocationId, [invocationId]: draft },
    llmPendingChunksByInvocationId: pendingByInvocation,
    streamState: 'STREAMING',
  };
}

const TOOL_ARGS_SCHEMA_VERSION = 'tool.args_delta.v1';
const MAX_TOOL_ARGS_CHUNK_LENGTH = 4000;
const MAX_TOOL_ARGS_TEXT_LENGTH = 16000;

type ToolArgsValidation =
  | { kind: 'accepted'; payload: ToolArgsDeltaPayload }
  | { kind: 'unknown-version' }
  | { kind: 'invalid'; message: string };

function sanitizeToolArgsDelta(payload: Partial<ToolArgsDeltaPayload> | undefined): ToolArgsValidation {
  if (!payload) return { kind: 'invalid', message: '工具参数增量缺少 payload。' };
  // 后端当前不带版本；一旦带版本则只接受 v1，未知版本记录后丢弃。
  if (payload.schemaVersion !== undefined && payload.schemaVersion !== TOOL_ARGS_SCHEMA_VERSION) {
    return { kind: 'unknown-version' };
  }
  const llmInvocationId = typeof payload.llmInvocationId === 'string' ? payload.llmInvocationId.trim() : '';
  const toolCallId = typeof payload.toolCallId === 'string' ? payload.toolCallId.trim() : '';
  const toolName = typeof payload.toolName === 'string' ? payload.toolName.trim() : '';
  if (!llmInvocationId || !toolCallId || !toolName) {
    return { kind: 'invalid', message: '工具参数增量缺少稳定的工具调用身份。' };
  }
  if (!Number.isInteger(payload.chunkIndex) || Number(payload.chunkIndex) < 1) {
    return { kind: 'invalid', message: '工具参数增量的 chunkIndex 无效。' };
  }
  if (typeof payload.argumentsDelta !== 'string' || payload.argumentsDelta.length < 1
    || payload.argumentsDelta.length > MAX_TOOL_ARGS_CHUNK_LENGTH) {
    return { kind: 'invalid', message: '工具参数增量的文本为空或超过单条上限。' };
  }
  const sanitized: ToolArgsDeltaPayload = {
    schemaVersion: TOOL_ARGS_SCHEMA_VERSION,
    llmInvocationId,
    toolCallId,
    toolName,
    argumentsDelta: payload.argumentsDelta,
    chunkIndex: Number(payload.chunkIndex),
  };
  if (typeof payload.stepNo === 'number' && Number.isInteger(payload.stepNo) && payload.stepNo >= 0) {
    sanitized.stepNo = payload.stepNo;
  }
  return { kind: 'accepted', payload: sanitized };
}

/**
 * 累计重复文本静默去重：网关可能重复发送全文或已发送的尾段。
 * - 新文本以已有全文为前缀 → 用新全文替换（累计快照）；
 * - 新文本是已有文本的后缀 → 丢弃（重复尾段）；
 * - 否则按新增文本追加。
 */
function appendToolArgsText(existing: string, delta: string): string {
  if (!existing) return delta;
  if (delta === existing) return existing;
  if (delta.startsWith(existing)) return delta;
  // 累计全文的下一个快照会把末尾闭括号后移（`{"a":1}` → `{"a":1,"b":2}`），
  // 去掉已有末尾闭括号后再做前缀判断，避免误拼成两份全文。
  const withoutClosers = existing.replace(/[}\]]+$/u, '');
  if (withoutClosers && delta.startsWith(withoutClosers)) return delta;
  if (existing.endsWith(delta)) return existing;
  return existing + delta;
}

/**
 * 流式 JSON 无法用 JSON.parse 区分“尚未生成完”与“语法错误”：
 * - 解析成功 → ready；
 * - 字符串/括号未闭合、末尾是 `:`/`,` → partial（继续等参数）；
 * - 结构已闭合但解析失败 → invalid（显示“参数不完整或格式错误”）。
 */
function parseToolArgsText(text: string): ToolArgsDraft['parse'] {
  const trimmed = text.trim();
  if (!trimmed) return 'partial';
  if (/^(?:t|tr|tru|f|fa|fal|fals|n|nu|nul)$/i.test(trimmed)) return 'partial';
  try {
    JSON.parse(trimmed);
    return 'ready';
  } catch {
    // 继续做结构完整性判断。
  }
  let inString = false;
  let escaped = false;
  let depth = 0;
  for (const char of text) {
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{' || char === '[') depth += 1;
    else if (char === '}' || char === ']') {
      depth -= 1;
      if (depth < 0) return 'invalid';
    }
  }
  if (inString || escaped || depth > 0) return 'partial';
  if (/[:,]\s*$/.test(trimmed)) return 'partial';
  return 'invalid';
}

function withToolArgsText(draft: ToolArgsDraft, text: string, lastChunkIndex: number): ToolArgsDraft {
  const truncated = draft.truncated || text.length > MAX_TOOL_ARGS_TEXT_LENGTH;
  const argsText = text.length > MAX_TOOL_ARGS_TEXT_LENGTH ? text.slice(0, MAX_TOOL_ARGS_TEXT_LENGTH) : text;
  return {
    ...draft,
    argsText,
    lastChunkIndex,
    truncated,
    parse: parseToolArgsText(argsText),
  };
}

/** 当前 index 补齐后，把后续连续缓冲分片按序并入。 */
function flushToolArgsPending(
  draft: ToolArgsDraft,
  pending: ToolArgsPendingChunks,
): { draft: ToolArgsDraft; pending: ToolArgsPendingChunks } {
  let next = draft;
  let index = next.lastChunkIndex + 1;
  while (pending[index] !== undefined) {
    next = withToolArgsText(next, appendToolArgsText(next.argsText, pending[index]), index);
    index += 1;
  }
  const remaining: ToolArgsPendingChunks = {};
  Object.entries(pending).forEach(([key, value]) => {
    const chunkIndex = Number(key);
    if (chunkIndex > next.lastChunkIndex) remaining[chunkIndex] = value;
  });
  return { draft: next, pending: remaining };
}

function applyToolArgsDelta(
  state: RuntimeConsoleState,
  event: RuntimeEvent,
  payload: ToolArgsDeltaPayload,
): RuntimeConsoleState {
  const toolCallId = payload.toolCallId;
  // TOOL_STARTED/TOOL_RESULT 已收敛的调用：迟到分片不得重建幽灵草稿。
  const started = (state.eventsByRunId[event.runId] ?? []).some((item) => {
    if (item.eventType !== 'TOOL_STARTED' && item.eventType !== 'TOOL_RESULT') return false;
    return (item.payload as { toolCallId?: unknown }).toolCallId === toolCallId;
  });
  if (started) return state;
  const existing = state.toolArgsDraftsByToolCallId[toolCallId];
  if (existing && existing.runId !== event.runId) {
    return appendIssue(state, {
      id: `tool-args-${Date.now()}-${state.issues.length}`,
      runId: event.runId,
      sessionId: event.sessionId,
      message: '工具参数增量归属的 Run 与已有草稿冲突，已丢弃。',
    });
  }
  const pending: ToolArgsPendingChunks = { ...(state.toolArgsPendingChunksByToolCallId[toolCallId] ?? {}) };
  // 重复或回退：静默丢弃，不报错。
  if (payload.chunkIndex <= (existing?.lastChunkIndex ?? 0) || pending[payload.chunkIndex] !== undefined) {
    return state;
  }

  let draft: ToolArgsDraft = existing ?? {
    runId: event.runId,
    llmInvocationId: payload.llmInvocationId,
    toolCallId,
    toolName: payload.toolName,
    argsText: '',
    lastChunkIndex: 0,
    truncated: false,
    parse: 'partial',
    sequence: event.sequence,
    occurredAt: event.occurredAt,
  };
  if (payload.stepNo !== undefined) draft = { ...draft, stepNo: payload.stepNo };
  // 首帧（或重连后的首帧）可能不是 chunkIndex=1：直接建立基线，不补假前缀。
  if (!existing || payload.chunkIndex === draft.lastChunkIndex + 1) {
    draft = withToolArgsText(draft, appendToolArgsText(draft.argsText, payload.argumentsDelta), payload.chunkIndex);
  } else {
    pending[payload.chunkIndex] = payload.argumentsDelta;
  }
  const flushed = flushToolArgsPending(draft, pending);

  const pendingByTool = { ...state.toolArgsPendingChunksByToolCallId };
  if (Object.keys(flushed.pending).length > 0) pendingByTool[toolCallId] = flushed.pending;
  else delete pendingByTool[toolCallId];
  return {
    ...state,
    toolArgsDraftsByToolCallId: { ...state.toolArgsDraftsByToolCallId, [toolCallId]: flushed.draft },
    toolArgsPendingChunksByToolCallId: pendingByTool,
  };
}

/** 移除某 Run（或指定 toolCallId）的工具参数草稿与缓冲；用于 STARTED/终态/重连收敛。 */
function clearToolArgsForRun(
  state: RuntimeConsoleState,
  runId: string,
  toolCallId?: string,
): RuntimeConsoleState {
  const draftEntries = Object.entries(state.toolArgsDraftsByToolCallId)
    .filter(([id, draft]) => draft.runId === runId && (!toolCallId || id === toolCallId));
  if (draftEntries.length === 0) return state;
  const removedIds = new Set(draftEntries.map(([id]) => id));
  const drafts = Object.fromEntries(Object.entries(state.toolArgsDraftsByToolCallId)
    .filter(([id]) => !removedIds.has(id)));
  const pending = Object.fromEntries(Object.entries(state.toolArgsPendingChunksByToolCallId)
    .filter(([id]) => !removedIds.has(id)));
  return { ...state, toolArgsDraftsByToolCallId: drafts, toolArgsPendingChunksByToolCallId: pending };
}

/** TOOL_STARTED 用 argumentsSummary 收敛草稿；缺 toolCallId 时按 Run+工具名+父 invocation 兜底匹配。 */
function clearToolArgsForStarted(
  state: RuntimeConsoleState,
  event: RuntimeEvent,
  payload: Partial<ToolStartedPayload>,
): RuntimeConsoleState {
  const toolCallId = typeof payload.toolCallId === 'string' ? payload.toolCallId.trim() : '';
  if (toolCallId) return clearToolArgsForRun(state, event.runId, toolCallId);
  const match = Object.entries(state.toolArgsDraftsByToolCallId).find(([, draft]) => draft.runId === event.runId
    && draft.toolName === payload.toolName
    && (!payload.parentLlmInvocationId || draft.llmInvocationId === payload.parentLlmInvocationId));
  return match ? clearToolArgsForRun(state, event.runId, match[0]) : state;
}

/**
 * 终态事件是权威全文：对应 channel 草稿立即清空并标记 final。
 * 最终文本仍从事件投影渲染，不使用草稿二次清洗结果生成终态（D-041）。
 */
function applyLlmFinalChannel(
  state: RuntimeConsoleState,
  event: RuntimeEvent,
  channel: LlmStreamChannel,
  invocationId: string,
): RuntimeConsoleState {
  const previousFinal = state.llmFinalChannelsByInvocationId[invocationId];
  const finalChannels: LlmFinalChannels = {
    ...previousFinal,
    runId: event.runId,
    [channel]: true,
  };
  const drafts = { ...state.llmDraftsByInvocationId };
  const draft = drafts[invocationId];
  if (draft) {
    const cleared: LlmStreamDraft = channel === 'content'
      ? { ...draft, content: '' }
      : { ...draft, reasoning: '' };
    if (!cleared.reasoning && !cleared.content) delete drafts[invocationId];
    else drafts[invocationId] = cleared;
  }
  const pendingByInvocation = { ...state.llmPendingChunksByInvocationId };
  const pending = pendingByInvocation[invocationId];
  if (pending) {
    const clearedPending: LlmPendingChunks = { ...pending, [channel]: {} };
    if (hasLlmPending(clearedPending)) pendingByInvocation[invocationId] = clearedPending;
    else delete pendingByInvocation[invocationId];
  }
  return {
    ...state,
    llmDraftsByInvocationId: drafts,
    llmFinalChannelsByInvocationId: { ...state.llmFinalChannelsByInvocationId, [invocationId]: finalChannels },
    llmPendingChunksByInvocationId: pendingByInvocation,
  };
}

function applyLlmFinalEvent(state: RuntimeConsoleState, event: RuntimeEvent): RuntimeConsoleState {
  const payload = event.payload as Partial<LlmResponsePayload>;
  const invocationId = typeof payload.llmInvocationId === 'string' ? payload.llmInvocationId.trim() : '';
  if (!invocationId) return state;
  return applyLlmFinalChannel(
    state,
    event,
    event.eventType === 'LLM_REASONING' ? 'reasoning' : 'content',
    invocationId,
  );
}

type LlmArchiveMode = 'drop' | 'archive' | 'keep';

/**
 * 终态/断线清理该 Run 的草稿。
 * - drop：完成或 replay，丢弃草稿；
 * - archive：失败/取消，保留已收文本供展示但不再增长；
 * - keep：断线重连，清过期草稿但保留此前归档的终态部分。
 */
function clearLlmStreamForRun(
  state: RuntimeConsoleState,
  runId: string,
  archiveMode: LlmArchiveMode,
): RuntimeConsoleState {
  const runDrafts = Object.values(state.llmDraftsByInvocationId).filter((draft) => draft.runId === runId);
  const invocationIds = new Set(runDrafts.map((draft) => draft.llmInvocationId));
  const hasFinalMarkers = Object.values(state.llmFinalChannelsByInvocationId).some((marker) => marker.runId === runId);
  const hasPending = [...invocationIds].some((id) => state.llmPendingChunksByInvocationId[id]);
  const hasArchived = Boolean(state.llmArchivedDraftsByRunId[runId]);
  if (runDrafts.length === 0 && !hasFinalMarkers && !hasPending
    && !(archiveMode === 'drop' && hasArchived)) return state;

  const drafts = Object.fromEntries(Object.entries(state.llmDraftsByInvocationId)
    .filter(([, draft]) => draft.runId !== runId));
  const finalChannels = Object.fromEntries(Object.entries(state.llmFinalChannelsByInvocationId)
    .filter(([, marker]) => marker.runId !== runId));
  const pendingChunks = Object.fromEntries(Object.entries(state.llmPendingChunksByInvocationId)
    .filter(([invocationId]) => !invocationIds.has(invocationId)));

  let archivedDrafts = state.llmArchivedDraftsByRunId;
  if (archiveMode === 'archive') {
    const kept = runDrafts.filter((draft) => draft.content || draft.reasoning);
    if (kept.length > 0) archivedDrafts = { ...archivedDrafts, [runId]: kept };
    else if (archivedDrafts[runId]) {
      const rest = { ...archivedDrafts };
      delete rest[runId];
      archivedDrafts = rest;
    }
  } else if (archiveMode === 'drop' && archivedDrafts[runId]) {
    const rest = { ...archivedDrafts };
    delete rest[runId];
    archivedDrafts = rest;
  }
  return {
    ...state,
    llmDraftsByInvocationId: drafts,
    llmFinalChannelsByInvocationId: finalChannels,
    llmPendingChunksByInvocationId: pendingChunks,
    llmArchivedDraftsByRunId: archivedDrafts,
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

const supersedeModes = new Set<SupersedeMode>(['EDIT', 'REGENERATE', 'REVERT']);

function readRunId(value: unknown): string | undefined {
  const id = typeof value === 'string' ? value.trim() : '';
  return id || undefined;
}

function readSupersedeMode(value: unknown): SupersedeMode | undefined {
  return typeof value === 'string' && supersedeModes.has(value as SupersedeMode)
    ? value as SupersedeMode
    : undefined;
}

function readSupersededAt(value: unknown): string | undefined {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : undefined;
}

/**
 * T-20261212-137：标记 Run 为已替代。只改可见性事实，不改终态、不删事件/产物。
 * 已隐藏 Run 的旧 ID 保留在 runIdsBySession，深链/回放仍可读取。
 */
function applySupersededRuns(
  state: RuntimeConsoleState,
  runIds: readonly string[],
  patch: { mode?: SupersedeMode; supersededByRunId?: string; supersededAt?: string },
): RuntimeConsoleState {
  const targets = runIds.flatMap((value): string[] => {
    const id = readRunId(value);
    return id && state.runsById[id] ? [id] : [];
  });
  if (targets.length === 0) return state;
  const runsById = { ...state.runsById };
  targets.forEach((runId) => {
    const run = runsById[runId];
    runsById[runId] = {
      ...run,
      isSuperseded: true,
      ...(patch.mode ? { supersedeMode: patch.mode } : {}),
      ...(patch.supersededByRunId ? { supersededByRunId: patch.supersededByRunId } : {}),
      ...(patch.supersededAt ? { supersededAt: patch.supersededAt } : {}),
    };
  });
  let next: RuntimeConsoleState = { ...state, runsById };
  // 被隐藏轮次不再需要 live 草稿；归档产物/事件仍保留。
  targets.forEach((runId) => {
    next = clearReportDraftsForRun(next, runId);
    next = clearLlmStreamForRun(next, runId, 'drop');
  });
  return next;
}

function addRun(state: RuntimeConsoleState, run: RunSummary): RuntimeConsoleState {
  const currentIds = state.runIdsBySession[run.sessionId] ?? [];
  const runIds = currentIds.includes(run.runId) ? currentIds : [run.runId, ...currentIds];
  // 迟到的 replay/刷新不得把已确认隐藏的 Run 复活；只有服务端明确新事实才更新。
  const previous = state.runsById[run.runId];
  const acceptedRun = previous?.isSuperseded && run.isSuperseded !== true
    ? {
      ...run,
      isSuperseded: true,
      ...(previous.supersededByRunId ? { supersededByRunId: previous.supersededByRunId } : {}),
      ...(previous.supersedeMode ? { supersedeMode: previous.supersedeMode } : {}),
      ...(previous.supersededAt ? { supersededAt: previous.supersededAt } : {}),
    }
    : run;
  return {
    ...state,
    activeSessionId: run.sessionId,
    selectedRunId: run.runId,
    runsById: { ...state.runsById, [run.runId]: acceptedRun },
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
    const payload = event.payload as { status: RunSummary['status']; task?: unknown };
    // REGENERATE 的前端请求 message 为空，服务端在 RUN_STARTED 回填旧 queryText；
    // 用真实事件补齐用户气泡，不把空任务写进时间线。
    const task = typeof payload.task === 'string' && payload.task.trim() ? payload.task.trim() : run.task;
    return { ...run, status: payload.status, task, startedAt: run.startedAt ?? event.occurredAt };
  }
  return run;
}

/**
 * S2b：把可观测性事件投影到 Run 快照。
 * - CONTEXT_USAGE 取最后一次实测（按 sequence），刷新后由回放 DTO 恢复；
 * - LLM_RETRY 只是瞬态，遇到模型结果/终态立即清除；
 * - LLM_FAILED 本身不改 Run 终态，失败步骤由过程列表消费。
 */
function applyObservabilityEvent(run: RunSummary, event: RuntimeEvent, events: RuntimeEvent[]): RunSummary {
  let updated = run;
  if (event.eventType === 'CONTEXT_USAGE') {
    const usage = latestContextUsage(events);
    if (usage) updated = { ...updated, contextUsage: usage };
  }
  if (event.eventType === 'LLM_RETRY') {
    // 乱序迟到：已有更晚的模型结果时不得把界面改回“重试中”。
    const latestOutcome = events.reduce((max, item) => (
      item.eventType === 'LLM_RESPONSE' || item.eventType === 'LLM_FAILED' ? Math.max(max, item.sequence) : max
    ), 0);
    if (event.sequence > latestOutcome) updated = { ...updated, llmRetry: event.payload as LlmRetryPayload };
  }
  if (event.eventType === 'LLM_RESPONSE' || event.eventType === 'LLM_FAILED'
    || event.eventType === 'RUN_COMPLETED' || event.eventType === 'RUN_FAILED'
    || event.eventType === 'RUN_CANCELLED' || event.eventType === 'RUN_WAITING_USER_INPUT') {
    if (updated.llmRetry !== undefined && updated.llmRetry !== null) updated = { ...updated, llmRetry: null };
  }
  return updated;
}

/**
 * T-20261212-137：RUN_SUPERSEDED 是 durable non-terminal 事实。
 * - 隐藏 `payload.runId` 指向的旧 Run，而不是事件信封的 runId；
 * - 信封 runId 在 EDIT/REGENERATE 中是**新 Run**，REVERT 回放中是旧 Run 自身；
 * - 不改终态/streamState，不关闭 SSE；未知字段/未知 mode 只降级为“隐藏”。
 */
function ingestSupersededEvent(state: RuntimeConsoleState, event: RuntimeEvent): RuntimeConsoleState {
  const payload = event.payload && typeof event.payload === 'object'
    ? event.payload as Partial<RunSupersededPayload>
    : undefined;
  const targetRunId = readRunId(payload?.runId);
  const mode = readSupersedeMode(payload?.mode);
  const supersededByRunId = readRunId(payload?.supersededByRunId);
  const supersededAt = readSupersededAt(payload?.supersededAt);
  const hidden = targetRunId
    ? applySupersededRuns(state, [targetRunId], { mode, supersededByRunId, supersededAt })
    : state;
  // 信封 Run 可能已经终态（REVERT 回放），此处仍只记录事件，不改状态机。
  if (!hidden.runsById[event.runId]) return hidden;
  const existing = hidden.eventsByRunId[event.runId] ?? [];
  if (existing.some((item) => item.eventId === event.eventId)) return hidden;
  if (existing.some((item) => item.sequence === event.sequence)) {
    return reportEventIssue(hidden, event, `Run ${event.runId} 收到重复 sequence ${event.sequence} 的不同事件。`);
  }
  const events = [...existing, event].sort((left, right) => left.sequence - right.sequence);
  return { ...hidden, eventsByRunId: { ...hidden.eventsByRunId, [event.runId]: events } };
}

function ingestEvent(state: RuntimeConsoleState, event: RuntimeEvent, allowLlmBaseline = false): RuntimeConsoleState {
  if (event.schemaVersion !== 'v1' || !event.eventId || !event.runId || !event.sessionId || !event.requestId || !event.agentId || event.sequence < 1) {
    return reportEventIssue(state, event, '收到缺少稳定关联字段、未知版本或无效 sequence 的运行事件。');
  }
  if (event.eventType === 'RUN_SUPERSEDED') return ingestSupersededEvent(state, event);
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
  if (event.eventType === 'CONTEXT_USAGE') {
    const payload = sanitizeContextUsage(event.payload);
    // 旧/半截事件缺字段时保留事件本身但不更新占用视图，不伪造 0%。
    if (payload) acceptedEvent = { ...event, payload };
  }
  if (event.eventType === 'LLM_RETRY') {
    const payload = sanitizeLlmRetry(event.payload);
    if (payload) acceptedEvent = { ...event, payload };
  }
  if (event.eventType === 'LLM_FAILED') {
    const payload = sanitizeLlmFailed(event.payload);
    if (payload) acceptedEvent = { ...event, payload };
  }
  if (event.eventType === 'TOOL_ARGS_DELTA') {
    const validation = sanitizeToolArgsDelta(event.payload as Partial<ToolArgsDeltaPayload> | undefined);
    if (validation.kind === 'unknown-version') {
      return appendIssue(state, {
        id: `tool-args-version-${Date.now()}-${state.issues.length}`,
        runId: event.runId,
        sessionId: event.sessionId,
        message: '收到未知版本的工具参数增量事件，已忽略。',
      });
    }
    if (validation.kind === 'invalid') {
      return appendIssue(state, {
        id: `tool-args-invalid-${Date.now()}-${state.issues.length}`,
        runId: event.runId,
        sessionId: event.sessionId,
        message: validation.message,
      });
    }
    // live-only：只并入参数草稿，不进入 eventsByRunId/replay。
    return applyToolArgsDelta(state, event, validation.payload);
  }
  if (event.eventType === 'LLM_STREAM_DELTA') {
    const validation = sanitizeLlmStreamDelta(event.payload as Partial<LlmStreamDeltaPayload> | undefined);
    if (validation.kind === 'unknown-version') {
      // 未知 payload 版本：拒绝并记录，不进入 reducer，也不把事件当成协议损坏。
      return appendIssue(state, {
        id: `llm-stream-version-${Date.now()}-${state.issues.length}`,
        runId: event.runId,
        sessionId: event.sessionId,
        message: '收到未知版本的 LLM 流式增量事件，已忽略。',
      });
    }
    if (validation.kind === 'invalid') return reportEventIssue(state, event, validation.message);
    // live-only：只并入草稿，不进入 eventsByRunId，因此不会出现在 run-timeline / replay。
    return applyLlmStreamDelta(state, event, validation.payload, allowLlmBaseline);
  }

  const existing = state.eventsByRunId[event.runId] ?? [];
  if (existing.some((item) => item.eventId === event.eventId)) return state;
  if (existing.some((item) => item.sequence === event.sequence)) {
    return reportEventIssue(state, event, `Run ${event.runId} 收到重复 sequence ${event.sequence} 的不同事件。`);
  }

  const events = [...existing, acceptedEvent].sort((left, right) => left.sequence - right.sequence);
  const updatedRun = applyObservabilityEvent(applyTerminalEvent(run, acceptedEvent), acceptedEvent, events);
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
  if (acceptedEvent.eventType === 'LLM_RESPONSE' || acceptedEvent.eventType === 'LLM_REASONING') {
    nextWithDraft = applyLlmFinalEvent(nextWithDraft, acceptedEvent);
  }
  if (acceptedEvent.eventType === 'TOOL_STARTED') {
    nextWithDraft = clearToolArgsForStarted(nextWithDraft, acceptedEvent, acceptedEvent.payload as Partial<ToolStartedPayload>);
  }
  if (acceptedEvent.eventType === 'TOOL_RESULT') {
    const payload = acceptedEvent.payload as { toolCallId?: string; toolName?: string; parentLlmInvocationId?: string };
    const toolCallId = typeof payload.toolCallId === 'string' ? payload.toolCallId.trim() : '';
    nextWithDraft = toolCallId
      ? clearToolArgsForRun(nextWithDraft, event.runId, toolCallId)
      : clearToolArgsForStarted(nextWithDraft, acceptedEvent, { toolName: payload.toolName, parentLlmInvocationId: payload.parentLlmInvocationId });
  }
  if (acceptedEvent.eventType === 'RUN_COMPLETED' || acceptedEvent.eventType === 'RUN_FAILED'
    || acceptedEvent.eventType === 'RUN_CANCELLED') {
    nextWithDraft = clearReportDraftsForRun(nextWithDraft, event.runId);
    nextWithDraft = clearLlmStreamForRun(nextWithDraft, event.runId,
      acceptedEvent.eventType === 'RUN_COMPLETED' ? 'drop' : 'archive');
    // 参数草稿是 live-only；终态后不应残留，refresh/replay 也不重放。
    nextWithDraft = clearToolArgsForRun(nextWithDraft, event.runId);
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
    // 本页面创建的 Run 属于当前 live 会话；后续 replay 快照不得把它标成“回放 · 只读”。
    case 'RUN_CREATED': return addRun(state, { ...action.run, isHistorical: false });
    case 'RUN_DISCOVERED': {
      if (state.runsById[action.run.runId]) return state;
      const currentIds = state.runIdsBySession[action.run.sessionId] ?? [];
      const runIds = currentIds.includes(action.run.runId) ? currentIds : [action.run.runId, ...currentIds];
      return {
        ...state,
        runsById: { ...state.runsById, [action.run.runId]: action.run },
        runIdsBySession: { ...state.runIdsBySession, [action.run.sessionId]: runIds },
        eventsByRunId: state.eventsByRunId[action.run.runId]
          ? state.eventsByRunId : { ...state.eventsByRunId, [action.run.runId]: [] },
      };
    }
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
        // 本页面创建的 Run 保持 live 身份；列表/回放快照不能把它改回历史回放。
        if (existing?.isHistorical === false) merged = { ...merged, isHistorical: false };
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
    // 服务端 2xx 已确认替代/回退：先隐藏旧轮，随后仍以会话重拉/回放为权威收敛。
    case 'RUNS_SUPERSEDED': return applySupersededRuns(state, action.runIds, {
      mode: action.mode,
      supersededByRunId: action.supersededByRunId,
      supersededAt: action.supersededAt,
    });
    case 'EVENT_RECEIVED': return ingestEvent(state, action.event, action.allowLlmBaseline === true);
    case 'SESSION_SELECTED': return { ...state, activeSessionId: action.sessionId, selectedRunId: undefined };
    case 'RUN_SELECTED': return state.runsById[action.runId] ? { ...state, selectedRunId: action.runId } : state;
    case 'STREAM_STATE_CHANGED': {
      const next = action.message
        ? appendIssue({ ...state, streamState: action.state }, { id: `stream-${Date.now()}`, message: action.message })
        : { ...state, streamState: action.state };
      if (action.state !== 'ERROR' && action.state !== 'RECONNECTING'
        && action.state !== 'REPLAY_FALLBACK') return next;
      const activeRunIds = Object.values(next.runsById)
        .filter((run) => !isTerminalStatus(run.status))
        .map((run) => run.runId);
      // 断线/重连：清掉可能过期的 live 草稿；当前轮由最终事件补齐，不展示旧草稿拼接。
      return activeRunIds.reduce((current, runId) => {
        // 参数草稿是 live-only 的临时拼接：重连/回退后不得继续展示旧草稿。
        const cleared = clearToolArgsForRun(clearLlmStreamForRun(current, runId, 'keep'), runId);
        return action.state === 'ERROR' ? clearReportDraftsForRun(cleared, runId) : cleared;
      }, next);
    }
    case 'ISSUE_REPORTED': return appendIssue(state, action.issue);
    case 'REPLAY_LOADED': {
      const previous = state.runsById[action.run.runId];
      // 本页面创建并跟踪的 Run 即使走 replay 对齐也仍是 live 结果，不能显示“回放 · 只读”。
      const liveOrigin = previous?.isHistorical === false;
      const replayingRun = { ...action.run, status: 'RUNNING' as const, finishedAt: undefined, summary: undefined, error: undefined, isHistorical: !liveOrigin };
      // live-only 参数草稿不重放：replay 开始即清除，随后只由 TOOL_STARTED 收敛。
      let next = clearToolArgsForRun(
        clearLlmStreamForRun(
          clearReportDraftsForRun(
            addRun({ ...state, eventsByRunId: { ...state.eventsByRunId, [action.run.runId]: [] } }, replayingRun),
            action.run.runId,
          ),
          action.run.runId,
          'drop',
        ),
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
