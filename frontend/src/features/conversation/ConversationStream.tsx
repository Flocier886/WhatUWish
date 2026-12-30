import { isStoppedStep, questionPresentation, resolveRunQuestionPhase } from './process-status';
import {
  Bot, Check, ChevronDown, ChevronRight, CircleAlert, CircleCheck, CircleDashed, CircleX, Copy, FileText,
  HelpCircle, LoaderCircle, PanelRight, Pencil, Plug, RefreshCw, RotateCcw, Search, Square, Terminal, Wrench,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { formatLatencyMs } from '@/domain/runtime/observability';
import type { ArtifactReference, DesktopControlPayload, InputFilePayload, LlmFailedPayload, LlmResponsePayload, LlmStreamDraft, RunSummary, RuntimeConsoleState, RuntimeEvent, ToolArgsDraft } from '@/domain/runtime/types';
import {
  deriveRunTimeline, groupConsecutiveToolEntries, sanitizeAssistantText, sanitizeLiveAssistantText,
  toolActionLabels, toolFailureReason, toolFamily, toolGroupTitle, toolRowSummary,
  isModelAuthError, userFacingRunError, userFacingErrorCodeLabel, type RunProcessToolGroupBlock, type RunTimelineAssistantItem, type RunTimelineItem,
  type RunTimelineToolItem, type ToolFamily, type ToolGroupSummary,
} from '@/domain/runtime/run-timeline';
import {
  buildProcessFlow, buildProcessSummaryParts, failureReasonTitle, formatProcessDuration,
  truncateFailureReason, type ProcessFailureAffected, type ProcessFailureCategory,
  type ProcessFlowEntry, type ProcessFlowTextEntry, type ProcessFlowThinkEntry, type ProcessToolBatch,
} from '@/domain/runtime/run-process-flow';
import type { RuntimeOperation } from '@/domain/runtime/runtime-operation';
import { selectSessionRuns } from '@/domain/runtime/selectors';
import { Button, Dialog, InlineNotice } from '@/components/ui';
import { SafeMarkdown } from '@/components/shared/SafeMarkdown';
import { conversationFileApi, type ConversationFile } from '@/gateways/ConversationFileApi';
import { ConversationFilePreviewDialog } from '@/features/agents/ConversationFilePreviewDialog';
import type { ConversationSelectionAddResult, ConversationSelectionInput } from '@/features/prompt-contexts/conversationSelectionContext';
import { parsePromptContexts } from '@/features/prompt-contexts/codeCommentContext';
import { LazyGenUiCanvasView } from '@/features/genui/LazyGenUiCanvasView';
import { projectGenUiCanvases } from '@/features/genui/projectGenUiCanvases';
import type { RuntimeWorkspaceTarget } from '@/features/runtime-workspace/runtime-workspace-target';
import { LlmRetryNotice } from '@/features/runtime-workspace/inspector/LlmRetryNotice';
import { buildToolArgsDraftModel } from '@/features/runtime-workspace/tool-detail/tool-args-draft-model';
import { DesktopControlCard } from './DesktopControlCard';
import { LlmLiveTurn, type LlmLiveTurnModel } from './LlmLiveTurn';
import { ToolInlineDetail } from './ToolInlineDetail';
import { isToolInlineExpanded, setToolInlineExpanded, subscribeToolInlineStore } from './toolInlineStore';
import {
  clearConversationExpansionScope, readRunProcessOpen, readToolGroupOpen, subscribeConversationExpansion,
  writeRunProcessOpen, writeToolGroupOpen,
} from './conversationExpansionStore';
import { readReasoningFold, writeReasoningFold } from './reasoningFoldStore';
import { usePrefersReducedMotion } from './usePrefersReducedMotion';
import { PendingRunMessage, type PendingRunState } from './PendingRunMessage';
import { TerminalAttachments } from './TerminalAttachments';
import { UserInputMarker } from './UserInputMarker';
import type { UserInputSnapshot } from './user-input';
import {
  buildConversationTurns, PENDING_TURN_ID, turnDurationMs, turnStatusLabel,
  type ConversationTurn, type TurnHydration,
} from './conversation-turns';
import { TurnActionBar, type TurnAction } from './TurnActionBar';
import { VirtualizedTurnList, type TurnJumpRequest } from './VirtualizedTurnList';
import styles from './RunTimeline.module.css';
import surface from './ConversationSurface.module.css';

/** T-20261212-148：回合替代操作由页面编排，组件只消费状态与回调。 */
export interface TurnSupersedeActions {
  sessionArchived?: boolean;
  /** 任一替代/回退请求在途；用于防重复。 */
  busy?: boolean;
  /** 正在重新生成的 Run；用于按钮 loading。 */
  regeneratingRunId?: string;
  onEditTurn?(runId: string, task: string): void;
  onRegenerateTurn?(runId: string): void;
  onRevertTurn?(runId: string, queryText: string): Promise<{ ok: boolean; message?: string }>;
}

export type RevertTurnOutcome = { ok: boolean; message?: string };

const welcomeSuggestions = [
  '帮我分析这次运行输出是否合理',
  '根据当前需求生成实现计划',
  '检查最近会话中的失败原因',
  '整理一份可交付的测试报告',
  '解释 Agent 调用了哪些工具',
];

/** 输入图片只在后端 metadata 明确给出 image/v1 时直显，其他类型仍走 Reader/下载。 */
function InputFileImage({ sessionId, file }: { sessionId: string; file: InputFilePayload }) {
  const [imageUrl, setImageUrl] = useState<string>();
  useEffect(() => {
    if (file.status !== 'AVAILABLE') { setImageUrl(undefined); return; }
    let active = true;
    let url: string | undefined;
    void conversationFileApi.metadata(sessionId, file.fileId).then(async (metadata) => {
      if (metadata.preview?.kind !== 'image' || metadata.preview.schemaVersion !== 'v1') return;
      const blob = await conversationFileApi.content(sessionId, file.fileId, 'preview');
      if (!active) return;
      url = URL.createObjectURL(blob);
      setImageUrl(url);
    }).catch(() => { if (active) setImageUrl(undefined); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [file.fileId, file.status, sessionId]);
  return imageUrl ? <img className={surface.inputImage} src={imageUrl} alt={file.name} /> : null;
}

function formatDuration(durationMs: number | null): string | undefined {
  if (durationMs === null || !Number.isFinite(durationMs)) return undefined;
  if (durationMs < 1000) return `${Math.round(durationMs)} ms`;
  return `${(durationMs / 1000).toFixed(durationMs < 10_000 ? 1 : 0)} s`;
}

function formatStepDuration(durationMs: number | null): string | undefined {
  if (durationMs === null || !Number.isFinite(durationMs)) return undefined;
  return durationMs < 1000 ? `${Math.round(durationMs)} ms` : `${(durationMs / 1000).toFixed(1)} s`;
}

/**
 * T-177 / P3-2：已回答/已停止的“查看问题与回答”只读到 snapshot.question（旧单题字段）。
 * 这里把多题题干投影成同一段只读文本，不改 UserInputMarker 的组件契约。
 */
function userInputMarkerSnapshot(snapshot: UserInputSnapshot): UserInputSnapshot {
  if (!snapshot.questions || snapshot.questions.length <= 1) return snapshot;
  if (snapshot.status !== 'ANSWERED' && snapshot.status !== 'CANCELLED') return snapshot;
  return {
    ...snapshot,
    question: snapshot.questions
      .map((question, index) => `${index + 1}. ${question.question}`)
      .join('；'),
  };
}

function operationStateLabel(state: RuntimeOperation['state'], stopped = false): string {
  if (stopped) return '已停止';
  if (state === 'RUNNING') return '进行中';
  if (state === 'FAILED') return '失败';
  if (state === 'PARTIAL_SUCCESS') return '部分完成';
  return '成功';
}

/** T-20261229-515：运行态耗时每秒刷新；终态不启动计时器。 */
function useNowMs(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

function StateIcon({ state }: { state: RuntimeOperation['state'] }) {
  if (state === 'RUNNING') return <CircleDashed className={styles.spin} size={15} aria-hidden="true" />;
  if (state === 'FAILED') return <CircleX size={15} aria-hidden="true" />;
  if (state === 'PARTIAL_SUCCESS') return <CircleAlert size={15} aria-hidden="true" />;
  return <CircleCheck size={15} aria-hidden="true" />;
}

const TOOL_FAMILY_ICONS = {
  'web-search': Search,
  'file-read': FileText,
  'file-write': Pencil,
  command: Terminal,
  mcp: Plug,
  subagent: Bot,
  'ask-user': HelpCircle,
  other: Wrench,
} satisfies Record<ToolFamily, typeof FileText>;

function FamilyIcon({ family }: { family: ToolFamily }) {
  const Icon = TOOL_FAMILY_ICONS[family];
  return <Icon size={15} aria-hidden="true" />;
}

const RAW_FAILURE_UNSAFE = /[?&](?:token|access[_-]?token|refresh[_-]?token|id[_-]?token|key|secret|password|api[_-]?key)=|Bearer\s|Authorization\s*[:=]|sk-[A-Za-z0-9_-]{8,}|storageKey|Traceback|(?:^|\n)\s*(?:at\s+[\w$.<>]+\(|Caused by:|File\s+".*",\s*line\s+\d+)/i;

/**
 * T-202510：失败行直接展示 T-510 原始 errorMessage；若原文含凭据/栈等敏感形态，
 * 则回退现有 toolFailureReason 脱敏文本，保证不泄漏 URL token/内部路径。
 */
function failureLineFor(operation: RuntimeOperation): string | undefined {
  if (operation.state !== 'FAILED') return undefined;
  const sanitized = toolFailureReason(operation);
  if (sanitized === '已停止') return undefined;
  const raw = operation.errorMessage?.trim();
  if (raw && !RAW_FAILURE_UNSAFE.test(raw)) return raw;
  return sanitized;
}

/**
 * T-20261215-236 方向 A：工具行主点击内联展开专用详情；行尾独立次级按钮打开唯一检查器。
 * 行摘要来自 toolRowSummary 纯投影（只读 toolResult/presentation/argumentsSummary/resultSummary），
 * 不读取 observation，不伪造 diff 或计数。
 */
function ToolStep({ item, runId, reportChars, onSelect, runStatus, questionState, historical = false, reconnecting = false, located = false }: {
  item: RunTimelineToolItem; runId: string;
  reportChars?: number; onSelect: (target: RuntimeWorkspaceTarget) => void;
  historical?: boolean; reconnecting?: boolean; runStatus: RunSummary['status']; questionState?: UserInputSnapshot['status'];
  located?: boolean;
}) {
  const duration = formatStepDuration(item.durationMs);
  const state = item.operation.state;
  const stopped = runStatus === 'CANCELLED' && state === 'RUNNING';
  const summary = toolRowSummary(item.operation);
  const family = summary.family;
  const question = questionPresentation(item.operation, runStatus, questionState);
  const actionLabel = question?.label ?? summary.actionLabel;
  const statusLabel = operationStateLabel(state, stopped);
  const operationId = item.operation.operationId;
  const failureLine = failureLineFor(item.operation);
  const failureLineId = `tool-error-${operationId}`;
  const displayDuration = duration ?? (state === 'RUNNING' ? '—' : undefined);
  // 报告生成中只保留一行“生成中 · N 字”，不铺草稿正文。
  // T-177：ask_user 只显示人话题目/选项数量/已选项；解析不到时宁可不显示，也不回显原始 JSON。
  const detail = family === 'ask-user'
    ? summary.detail ?? ''
    : state === 'RUNNING' && reportChars !== undefined
      ? `生成中 · ${reportChars.toLocaleString()} 字`
      : summary.detail ?? '';
  const [inlineOpen, setInlineOpenState] = useState(() => isToolInlineExpanded(operationId));
  useEffect(() => subscribeToolInlineStore(() => {
    setInlineOpenState(isToolInlineExpanded(operationId));
  }), [operationId]);
  const detailId = `tool-inline-detail-${operationId}`;
  const rowRef = useRef<HTMLButtonElement>(null);
  const toggleInline = () => {
    const next = !isToolInlineExpanded(operationId);
    setToolInlineExpanded(operationId, next);
    setInlineOpenState(next);
  };
  const closeInline = () => {
    setToolInlineExpanded(operationId, false);
    setInlineOpenState(false);
    rowRef.current?.focus({ preventScroll: true });
  };
  return <li className={`${styles.toolRow} ${state === 'RUNNING' ? styles.toolRunning : ''}`}
    data-located={located ? 'true' : undefined}
    data-op-state={stopped ? 'STOPPED' : state}
    onKeyDown={(event) => {
      if (event.key !== 'Escape' || !inlineOpen || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      closeInline();
    }}>
    <div className={styles.toolRowWrap}>
      <button ref={rowRef} type="button" className={`${styles.toolCard} ${inlineOpen ? styles.toolSelected : ''}`}
        data-testid={`tool-step-${operationId}`} data-tool-operation-id={operationId}
        data-tool-family={family}
        aria-expanded={inlineOpen} aria-controls={inlineOpen ? detailId : undefined}
        aria-describedby={failureLine ? failureLineId : undefined}
        onClick={toggleInline}>
        <span className={styles.toolIcon} data-family={family}><FamilyIcon family={family} /></span>
        <strong className={styles.toolAction}>{actionLabel}</strong>
        <span className={styles.toolDetail} title={detail}>{detail}</span>
        <span className={styles.toolState} data-state={stopped ? 'STOPPED' : (question?.status ?? state)}>
          {question?.status === 'CANCELLED' ? <><Square size={12} aria-hidden="true" />
            <span className={styles.toolStateText}>已停止</span></>
            : question?.status === 'PENDING' || question?.status === 'EXPIRED' ? <HelpCircle size={14} aria-hidden="true" />
              : stopped ? <><Square size={12} aria-hidden="true" />
                <span className={styles.toolStateText}>已停止</span></>
                : <><StateIcon state={state} /><span className={styles.toolStateText}>{statusLabel}</span></>}
        </span>
        {displayDuration && <span className={styles.duration}>{displayDuration}</span>}
        <ChevronRight className={`${styles.toolOpen} ${inlineOpen ? styles.toolChevronOpen : ''}`} size={14} aria-hidden="true" />
      </button>
      <button type="button" className={styles.toolSideButton}
        data-testid={`tool-inspect-${operationId}`}
        aria-label={`在检查器中查看${actionLabel}详情`} title="在检查器中查看"
        onClick={() => onSelect({ kind: 'operation', runId, operationId })}>
        <PanelRight size={15} aria-hidden="true" />
      </button>
    </div>
    {failureLine && <div className={styles.opError} id={failureLineId}>
      <span className={styles.opErrorLabel}>失败</span>
      <span className={styles.opErrorMsg}>{failureLine}</span>
    </div>}
    {inlineOpen && <ToolInlineDetail id={detailId} operation={item.operation} actionLabel={actionLabel}
      runId={runId} questionStopped={question?.status === 'CANCELLED'} historical={historical} reconnecting={reconnecting}
      onOpenInspector={onSelect} onRequestClose={closeInline} />}
  </li>;
}

/**
 * T-156：工具参数草稿行。live-only，不进入事件流/replay；
 * `TOOL_STARTED` 到达后由 reducer 移除本行，改由正式工具行展示 argumentsSummary。
 */
function ToolArgsDraftRow({ draft, onWorkspaceSelect }: {
  draft: ToolArgsDraft; onWorkspaceSelect: (target: RuntimeWorkspaceTarget) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const previewId = useId();
  const model = useMemo(() => buildToolArgsDraftModel(draft), [draft]);
  const family = toolFamily(draft.toolName);
  const detail = model.invalid
    ? model.statusLabel
    : [model.statusLabel, model.preview].filter(Boolean).join(' · ');
  return <li className={`${styles.toolRow} ${model.invalid ? '' : styles.toolRunning}`}>
    <div className={styles.draftRow}>
      <button type="button" className={styles.toolCard} data-testid={`tool-args-draft-${draft.toolCallId}`}
        data-tool-call-id={draft.toolCallId} data-state={model.invalid ? 'INVALID' : 'PREPARING'}
        aria-expanded={expanded} aria-controls={expanded ? previewId : undefined}
        onClick={() => setExpanded((current) => !current)}>
        {/* T-20261213-161：不再用 aria-label 覆盖可见文本；可访问名称直接来自
            “准备调用 … / 状态 · 参数预览 / 展开参数”，满足 label-in-name（WCAG 2.5.3）。 */}
        <span className={styles.toolIcon} data-family={family}><FamilyIcon family={family} /></span>
        <strong className={styles.toolAction}>{model.title}</strong>
        <span className={styles.toolDetail} title={detail}>{detail}</span>
        <span className={styles.toolState} data-state={model.invalid ? 'FAILED' : 'RUNNING'}>
          {model.invalid ? <CircleAlert size={14} aria-hidden="true" /> : <LoaderCircle className={styles.spin} size={14} aria-hidden="true" />}
        </span>
        <span className={styles.draftToggleLabel}>{expanded ? '收起参数' : '展开参数'}</span>
        <ChevronDown className={`${styles.chevron} ${expanded ? styles.chevronOpen : ''}`} size={14} aria-hidden="true" />
      </button>
      {/* R1：独立操作，不与展开按钮嵌套；平铺在行尾，键盘 Tab 可达。 */}
      <button type="button" className={styles.draftInspect}
        data-testid={`tool-args-inspect-${draft.toolCallId}`}
        aria-label={`在检查器中查看 ${model.title} 的参数`}
        title="在检查器中查看"
        onClick={() => onWorkspaceSelect({ kind: 'args-draft', runId: draft.runId, toolCallId: draft.toolCallId })}>
        <PanelRight size={14} aria-hidden="true" />
        <span className={styles.draftInspectLabel}>在检查器中查看</span>
      </button>
    </div>
    {expanded && <div id={previewId} className={styles.draftArgsPanel} data-testid={`tool-args-preview-${draft.toolCallId}`}>
      {model.invalid && <p className={styles.draftArgsError} role="alert">参数不完整或格式错误，执行尚未开始。</p>}
      {/* T-20261213-167：可滚动参数区必须可 Tab 聚焦并有可访问名称（axe scrollable-region-focusable）。 */}
      <pre className={styles.draftArgsPre} tabIndex={0} role="region" aria-label="工具参数预览">{model.displayText || (model.invalid ? '参数不完整或格式错误' : '等待参数…')}</pre>
      {model.truncated && <small className={styles.draftArgsNotice}>参数已截断，仅显示已收到的部分。</small>}
    </div>}
  </li>;
}

function GroupStateIcon({ state }: { state: ToolGroupSummary['state'] }) {
  if (state === 'running') return <CircleDashed className={styles.spin} size={15} aria-hidden="true" />;
  if (state === 'failed') return <CircleX size={15} aria-hidden="true" />;
  if (state === 'partial-failure' || state === 'partial') return <CircleAlert size={15} aria-hidden="true" />;
  return <CircleCheck size={15} aria-hidden="true" />;
}

type ProcessEntry =
  | { kind: 'item'; sequence: number; item: RunTimelineItem }
  | { kind: 'turn'; sequence: number; turn: LlmLiveTurnModel }
  | { kind: 'llm-failed'; sequence: number; event: RuntimeEvent; payload: LlmFailedPayload }
  | { kind: 'args-draft'; sequence: number; draft: ToolArgsDraft };

/** S2b：失败模型步骤只占一行，复用现有 FAILED 语义；模型标识留在检查器。 */
function LlmFailedStep({ payload, terminalReason }: { payload: LlmFailedPayload; terminalReason?: string }) {
  const message = userFacingRunError(payload.errorCode ?? undefined, payload.errorMessage ?? undefined)
    ?? '模型调用未完成。';
  const latency = payload.latencyMs !== null ? formatLatencyMs(payload.latencyMs) : undefined;
  if (isStoppedStep(payload)) return <li className={styles.failedStep}>
    <Square size={13} aria-hidden="true" />
    <span className={styles.failedStepCopy}>
      <strong>{payload.stepNo == null ? '模型步骤' : `模型步骤 ${payload.stepNo}`} 已停止</strong>
      {latency && <small>{latency}</small>}
    </span>
  </li>;
  const title = payload.stepNo !== null ? `模型步骤 ${payload.stepNo} 未完成` : '模型步骤未完成';
  const repeated = terminalReason?.includes(message) === true;
  const codeLabel = repeated ? undefined : userFacingErrorCodeLabel(payload.errorCode);
  const meta = [codeLabel, latency].filter(Boolean).join(' · ');
  return <li className={styles.failedStep} data-llm-failed data-step-no={payload.stepNo ?? undefined}>
    <span className={styles.failedStepIcon}><CircleX size={15} aria-hidden="true" /></span>
    <span className={styles.failedStepCopy}>
      <strong>{title}</strong>
      {meta && <small>{meta}</small>}
      {!repeated && <span>{message}</span>}
    </span>
  </li>;
}

/**
 * T-20261210-77：两个及以上连续工具项收进可折叠组。
 * 运行中默认展开；全部终态默认折叠。开合状态挂在组件实例上，后续事件不重置。
 * 组内复用 W7 工具行，不另起一套；失败计数保留在组头，折叠也可见。
 */
function ToolGroup({ block, expansionScope, sessionId, runId, reportCharsByOperation, onSelect, runStatus, questionState, historical = false, reconnecting = false }: {
  block: RunProcessToolGroupBlock<ProcessEntry>; expansionScope: string; sessionId: string; runId: string;
  reportCharsByOperation: Map<string, number>; onSelect: (target: RuntimeWorkspaceTarget) => void;
  historical?: boolean; reconnecting?: boolean; runStatus: RunSummary['status']; questionState?: UserInputSnapshot['status'];
}) {
  // T-20261216-249：用户显式开合写入内存 keyed store，虚拟化卸载重挂后保持；未手动操作按默认。
  const [manualOpen, setManualOpen] = useState<boolean | undefined>(
    () => readToolGroupOpen(expansionScope, sessionId, runId, block.groupKey),
  );
  const bodyId = useId();
  const summary = block.summary;
  const open = manualOpen ?? summary.state === 'running';
  const toggleGroup = () => {
    const next = !open;
    setManualOpen(next);
    writeToolGroupOpen(expansionScope, sessionId, runId, block.groupKey, next);
  };
  return <li className={styles.toolGroup}>
    <button type="button" className={styles.toolGroupHead} data-testid="tool-group" data-state={summary.state}
      aria-expanded={open} aria-controls={bodyId} onClick={toggleGroup}>
      <span className={styles.toolGroupStateIcon}><GroupStateIcon state={summary.state} /></span>
      <span className={styles.toolGroupTitle}>{toolGroupTitle(summary)}</span>
      <ChevronDown className={`${styles.toolGroupChevron} ${open ? styles.toolGroupChevronOpen : ''}`}
        size={15} aria-hidden="true" />
      <span className={styles.visuallyHidden}>{open ? '收起这个操作组' : '展开这个操作组'}</span>
    </button>
    <ol id={bodyId} className={styles.toolGroupBody} hidden={!open} aria-label={`${summary.count} 个操作`}>
      {block.items.map((item) => <ToolStep key={item.operation.operationId} item={item} runId={runId}
        reportChars={reportCharsByOperation.get(item.operation.operationId)}
        onSelect={onSelect} runStatus={runStatus} questionState={questionState} historical={historical} reconnecting={reconnecting} />)}
    </ol>
  </li>;
}

function ProcessItem({ item, runId, reportCharsByOperation, onSelect, runStatus, questionState, historical = false, reconnecting = false }: {
  item: RunTimelineItem; runId: string;
  reportCharsByOperation: Map<string, number>; onSelect: (target: RuntimeWorkspaceTarget) => void;
  historical?: boolean; reconnecting?: boolean; runStatus: RunSummary['status']; questionState?: UserInputSnapshot['status'];
}) {
  if (item.kind === 'assistant') {
    return <li className={styles.narrative}><SafeMarkdown content={item.text} /></li>;
  }
  if (item.kind === 'tool') return <ToolStep item={item} runId={runId}
    reportChars={reportCharsByOperation.get(item.operation.operationId)} onSelect={onSelect}
    runStatus={runStatus} questionState={questionState} historical={historical} reconnecting={reconnecting} />;
  return <li className={styles.unknownPresentation}>这部分内容暂不可展示。</li>;
}

export interface LocatedBatchTarget {
  groupKey: string;
  operationId?: string;
  stepNo: number | null;
}

/** 方向 C：LLM_REASONING 独立折叠行“深度思考 · X s”，默认折叠，不与正文合并。 */
function DeepThinkRow({ entry }: { entry: ProcessFlowThinkEntry }) {
  const foldKey = entry.llmInvocationId ?? `t515-think-${entry.stepNo ?? 'unknown'}-${entry.sequence}`;
  const panelId = useId();
  const [manualOpen, setManualOpen] = useState<boolean | undefined>(() => {
    const stored = readReasoningFold(foldKey);
    return stored === 'open' ? true : stored === 'closed' ? false : undefined;
  });
  useEffect(() => {
    const stored = readReasoningFold(foldKey);
    setManualOpen(stored === 'open' ? true : stored === 'closed' ? false : undefined);
  }, [foldKey]);
  const open = manualOpen === true;
  const duration = entry.durationMs !== undefined && entry.durationMs > 0
    ? formatProcessDuration(entry.durationMs)
    : undefined;
  const toggle = () => {
    const next = !open;
    setManualOpen(next);
    writeReasoningFold(foldKey, next ? 'open' : 'closed');
  };
  return <li className={styles.deepThink} data-testid="deep-think" data-step={entry.stepNo ?? undefined}>
    <button type="button" className={styles.deepThinkToggle} data-testid="deep-think-toggle"
      aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={toggle}>
      <ChevronRight className={`${styles.deepThinkChevron} ${open ? styles.deepThinkChevronOpen : ''}`}
        size={13} aria-hidden="true" />
      <span className={styles.deepThinkTitle}>深度思考{duration ? ` · ${duration}` : ''}</span>
    </button>
    {open && <div id={panelId} className={styles.deepThinkBody} role="region" aria-label="深度思考内容" tabIndex={0}>
      {entry.text}
    </div>}
  </li>;
}

function BatchStatusIcon({ status }: { status: ProcessToolBatch['status'] }) {
  if (status === 'executing') return <LoaderCircle className={styles.spin} size={14} aria-hidden="true" />;
  if (status === 'failed') return <CircleX size={14} aria-hidden="true" />;
  if (status === 'partial') return <CircleAlert size={14} aria-hidden="true" />;
  if (status === 'stopped') return <Square size={12} aria-hidden="true" />;
  return null;
}

/** 方向 C：一个 stepNo（或无 stepNo 的末尾未标注组）对应一个可伸缩工具链组。 */
function ToolBatchGroup({ batch, expansionScope, sessionId, runId, reportCharsByOperation, onSelect, runStatus, questionState, historical = false, reconnecting = false, located, onManualToggle }: {
  batch: ProcessToolBatch; expansionScope: string; sessionId: string; runId: string;
  reportCharsByOperation: Map<string, number>; onSelect: (target: RuntimeWorkspaceTarget) => void;
  historical?: boolean; reconnecting?: boolean; runStatus: RunSummary['status']; questionState?: UserInputSnapshot['status'];
  located?: LocatedBatchTarget; onManualToggle?: () => void;
}) {
  const [manualOpen, setManualOpen] = useState<boolean | undefined>(
    () => readToolGroupOpen(expansionScope, sessionId, runId, batch.groupKey),
  );
  useEffect(() => subscribeConversationExpansion(() => {
    setManualOpen(readToolGroupOpen(expansionScope, sessionId, runId, batch.groupKey));
  }), [expansionScope, sessionId, runId, batch.groupKey]);
  // 运行中当前组默认展开；历史/终态组默认折叠；用户手动开合写入内存 keyed store。
  const open = manualOpen ?? batch.status === 'executing';
  const bodyId = useId();
  const duration = formatProcessDuration(batch.durationMs);
  const isLocated = located?.groupKey === batch.groupKey;
  const toggleBatch = () => {
    const next = !open;
    onManualToggle?.();
    setManualOpen(next);
    writeToolGroupOpen(expansionScope, sessionId, runId, batch.groupKey, next);
  };
  const keepSingleRowMounted = !open && batch.items.length === 1;
  return <li className={styles.batch} data-batch-key={batch.groupKey}
    data-step={batch.stepNo ?? undefined} data-status={batch.status}
    data-located={isLocated ? 'true' : undefined}>
    <button type="button" className={styles.batchHead} data-testid="batch-head"
      data-batch-key={batch.groupKey} data-step={batch.stepNo ?? undefined} data-status={batch.status}
      aria-expanded={open} aria-controls={bodyId}
      aria-current={batch.isCurrent ? 'step' : undefined} onClick={toggleBatch}>
      <span className={styles.batchChevron} aria-hidden="true">
        <ChevronRight className={`${styles.batchChevronIcon} ${open ? styles.batchChevronOpen : ''}`} size={14} />
      </span>
      {batch.status !== 'complete' && <span className={styles.batchIcon} aria-hidden="true">
        <BatchStatusIcon status={batch.status} />
      </span>}
      <span className={styles.batchFacts}>{batch.facts}</span>
      {duration && <span className={styles.batchDuration}>{duration}</span>}
      <span className={styles.visuallyHidden}>{open ? '收起这个批次' : '展开这个批次'}</span>
    </button>
    <div id={bodyId} className={styles.batchBody} hidden={!open}>
      {(open || keepSingleRowMounted) && <ol className={styles.batchOps} aria-label="本批工具操作">
        {batch.items.map((item) => <ToolStep key={item.operation.operationId} item={item} runId={runId}
          reportChars={reportCharsByOperation.get(item.operation.operationId)}
          onSelect={onSelect} runStatus={runStatus} questionState={questionState}
          historical={historical} reconnecting={reconnecting}
          located={isLocated && located?.operationId === item.operation.operationId} />)}
      </ol>}
    </div>
  </li>;
}

function FlowTextRow({ entry }: { entry: ProcessFlowTextEntry }) {
  return <li className={styles.midText} data-testid="mid-text" data-step={entry.stepNo ?? undefined}>
    <SafeMarkdown content={entry.text} />
  </li>;
}

const EMPTY_LLM_DRAFTS: LlmStreamDraft[] = [];

/**
 * T-20261213-161（R2-2，冻结）：单帧完整参数的可交互阈值。
 * 真实链路常把完整参数放在一帧里；若 TOOL_STARTED 在该阈值内到达，草稿只存在几十毫秒，
 * 渲染出来只会造成 70–121ms 闪现与不可点击的假入口。低于该阈值时不渲染草稿，直接等正式工具行。
 */
export const DRAFT_INTERACTIVE_DELAY_MS = 250;

/**
 * 草稿可见性派生（不改事件契约与 reducer 语义）：
 * - `parse !== 'ready'`（参数中）或 `parse === 'invalid'`：立即显示；
 * - 已收到第二帧（`lastChunkIndex > 1`，即使累计内容已 ready）：立即显示，保证随帧增长；
 * - 单帧 ready：等待 {@link DRAFT_INTERACTIVE_DELAY_MS}；期间被 TOOL_STARTED 收敛则不显示。
 */
function useInteractiveToolArgsDrafts(drafts: ToolArgsDraft[]): ToolArgsDraft[] {
  const [visibleIds, setVisibleIds] = useState<ReadonlySet<string>>(() => new Set());
  const timersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const alive = new Set(drafts.map((draft) => draft.toolCallId));
    // 草稿被 STARTED/终态移除：清掉待定计时器，并同步移除可见标记。
    timersRef.current.forEach((timer, toolCallId) => {
      if (alive.has(toolCallId)) return;
      clearTimeout(timer);
      timersRef.current.delete(toolCallId);
    });
    setVisibleIds((current) => {
      let next: Set<string> | undefined;
      current.forEach((toolCallId) => {
        if (alive.has(toolCallId)) return;
        next ??= new Set(current);
        next.delete(toolCallId);
      });
      return next ?? current;
    });

    drafts.forEach((draft) => {
      const toolCallId = draft.toolCallId;
      const immediatelyVisible = draft.parse !== 'ready' || draft.lastChunkIndex > 1;
      if (immediatelyVisible) {
        const pending = timersRef.current.get(toolCallId);
        if (pending !== undefined) {
          clearTimeout(pending);
          timersRef.current.delete(toolCallId);
        }
        setVisibleIds((current) => (current.has(toolCallId) ? current : new Set(current).add(toolCallId)));
        return;
      }
      if (visibleIds.has(toolCallId) || timersRef.current.has(toolCallId)) return;
      const timer = setTimeout(() => {
        timersRef.current.delete(toolCallId);
        setVisibleIds((current) => (current.has(toolCallId) ? current : new Set(current).add(toolCallId)));
      }, DRAFT_INTERACTIVE_DELAY_MS);
      timersRef.current.set(toolCallId, timer);
    });
  }, [drafts, visibleIds]);

  // 组件卸载（含虚拟化回收）时清理计时器，避免卸载后 setState。
  useEffect(() => () => {
    timersRef.current.forEach((timer) => clearTimeout(timer));
    timersRef.current.clear();
  }, []);

  // partial/invalid/第二帧同步可见，不依赖 effect 的一次提交；单帧 ready 才由计时器解锁。
  return useMemo(
    () => drafts.filter((draft) => draft.parse !== 'ready' || draft.lastChunkIndex > 1
      || visibleIds.has(draft.toolCallId)),
    [drafts, visibleIds],
  );
}

function llmInvocationIdOf(event: RuntimeEvent): string | undefined {
  const value = (event.payload as { llmInvocationId?: unknown }).llmInvocationId;
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/**
 * T-11：把 live 草稿与同 invocation 的最终事件投影成同一块。
 * - 运行中：LLM_RESPONSE / LLM_REASONING 到达后在同一 llmInvocationId 的块内替换草稿；
 * - 终态：只额外展示 reasoning（timeline 不渲染）与失败/取消归档的已收部分；
 * - 正文终态仍由 timeline / answer 区块投影，不在这里重复。
 */
function buildLlmLiveTurns(
  run: RunSummary,
  events: RuntimeEvent[],
  drafts: LlmStreamDraft[],
  archivedDrafts: LlmStreamDraft[],
  artifactsById: Record<string, ArtifactReference>,
  includeFinalReasonings: boolean,
): LlmLiveTurnModel[] {
  const isActive = run.status === 'CONNECTING' || run.status === 'RUNNING';
  const draftById = new Map<string, LlmStreamDraft>();
  drafts.forEach((draft) => draftById.set(draft.llmInvocationId, draft));
  archivedDrafts.forEach((draft) => {
    if (!draftById.has(draft.llmInvocationId)) draftById.set(draft.llmInvocationId, draft);
  });
  const responses = new Map<string, { event: RuntimeEvent; text: string; stepNo?: number }>();
  const reasonings = new Map<string, {
    event: RuntimeEvent; text: string; durationMs?: number; stepNo?: number;
  }>();
  const closedByTool = new Set<string>();
  events.forEach((event) => {
    // 工具出现即收口：去掉光标，避免同 invocation 的文本在工具执行期间继续“增长”。
    if (event.eventType === 'TOOL_STARTED') {
      const parentId = (event.payload as { parentLlmInvocationId?: string }).parentLlmInvocationId;
      if (parentId) closedByTool.add(parentId);
    }
    const invocationId = llmInvocationIdOf(event);
    if (!invocationId) return;
    if (event.eventType === 'LLM_RESPONSE') {
      const responsePayload = event.payload as LlmResponsePayload;
      // toolCallCount=0 是终答轮：交给下方普通 assistant 消息，不再作为过程 live 块。
      if (responsePayload.toolCallCount !== 0) {
        responses.set(invocationId, {
          event,
          text: responsePayload.text ?? '',
          ...(typeof responsePayload.stepNo === 'number' ? { stepNo: responsePayload.stepNo } : {}),
        });
      }
    }
    if (event.eventType === 'LLM_REASONING') {
      const reasoningPayload = event.payload as LlmResponsePayload;
      // T-158：只消费事件 durationMs；缺失/负值不传递，避免 UI 显示 0 或假时长。
      const durationMs = typeof reasoningPayload.durationMs === 'number'
        && Number.isFinite(reasoningPayload.durationMs) && reasoningPayload.durationMs >= 0
        ? reasoningPayload.durationMs
        : undefined;
      reasonings.set(invocationId, {
        event,
        text: reasoningPayload.text ?? '',
        ...(durationMs !== undefined ? { durationMs } : {}),
        ...(typeof reasoningPayload.stepNo === 'number' ? { stepNo: reasoningPayload.stepNo } : {}),
      });
    }
  });

  const ids = new Set<string>(draftById.keys());
  if (isActive) responses.forEach((_value, invocationId) => ids.add(invocationId));
  // 方向 C：终态 LLM_REASONING 由过程流 DeepThink 渲染；旧回放降级仍沿用 LlmLiveTurn 思考块。
  if (isActive || includeFinalReasonings) reasonings.forEach((_value, invocationId) => ids.add(invocationId));

  const lastSequence = events.at(-1)?.sequence ?? 0;
  let syntheticOffset = 0;
  const turns: LlmLiveTurnModel[] = [];
  ids.forEach((invocationId) => {
    const draft = draftById.get(invocationId);
    const response = isActive ? responses.get(invocationId) : undefined;
    const reasoningFinal = reasonings.get(invocationId);
    const contentRaw = response ? response.text : draft?.content ?? '';
    const reasoningRaw = reasoningFinal ? reasoningFinal.text : draft?.reasoning ?? '';
    const content = response
      ? sanitizeAssistantText(response.text, artifactsById)
      : sanitizeLiveAssistantText(contentRaw, artifactsById);
    const reasoning = reasoningFinal
      ? sanitizeAssistantText(reasoningRaw, artifactsById)
      : sanitizeLiveAssistantText(reasoningRaw, artifactsById);
    const closed = closedByTool.has(invocationId);
    const contentStreaming = isActive && !closed && !response && Boolean(draft
      && (draft.content.length > 0 || draft.lastChunkIndex.content > 0));
    const reasoningStreaming = isActive && !closed && !reasoningFinal && Boolean(draft
      && (draft.reasoning.length > 0 || draft.lastChunkIndex.reasoning > 0));
    if (!content && !reasoning && !contentStreaming && !reasoningStreaming) return;
    const eventSequence = Math.min(
      response?.event.sequence ?? Number.POSITIVE_INFINITY,
      reasoningFinal?.event.sequence ?? Number.POSITIVE_INFINITY,
    );
    const sequence = Number.isFinite(eventSequence) ? eventSequence : lastSequence + 0.5 + syntheticOffset * 0.001;
    syntheticOffset += 1;
    // T-158：stepNo 只做展示；时长只来自 LLM_REASONING.durationMs。
    const stepNo = reasoningFinal?.stepNo ?? draft?.stepNo ?? response?.stepNo;
    turns.push({
      llmInvocationId: invocationId,
      sequence,
      reasoning,
      content,
      reasoningStreaming,
      contentStreaming,
      status: run.status === 'FAILED' ? 'failed'
        : run.status === 'CANCELLED' ? 'stopped'
          : contentStreaming || reasoningStreaming ? 'streaming' : 'final',
      ...(typeof stepNo === 'number' ? { stepNo } : {}),
      ...(reasoningFinal?.durationMs !== undefined ? { durationMs: reasoningFinal.durationMs } : {}),
    });
  });
  return turns.sort((left, right) => left.sequence - right.sequence);
}

/** T-154：回合披露头部的状态/耗时/事件数；未装事件时不显示 0。 */
function TurnDisclosureMeta({ status, reconnecting, duration, eventCount }: {
  status?: string; reconnecting: boolean; duration?: string; eventCount?: number;
}) {
  return <span className={styles.turnMeta} data-testid="run-disclosure-meta" data-status={status}>
    {status && !reconnecting && <span>{status}</span>}
    {reconnecting && <span className={styles.reconnecting} data-testid="turn-reconnecting">
      <LoaderCircle className={styles.spin} size={12} aria-hidden="true" />重连中
    </span>}
    {duration && <span>{duration}</span>}
    {eventCount !== undefined && <span className={styles.eventCount}>{eventCount} 条事件</span>}
  </span>;
}

function RunConversation({
  run, expansionScope, state, desktopControls = [], onCompleteDesktopControl, onWorkspaceSelect,
  workspaceTarget, workspaceHostOpen, userInput, lastAnsweredRequestId, onFocusUserInput, onResumeUserInput, onContinue,
  isLastTurn = false, supersede, hydration = 'ready', reconnecting = false, onHydrate,
  turnNumber, onQuoteConversationSelection,
}: {
  run: RunSummary; expansionScope: string; state: RuntimeConsoleState; desktopControls?: DesktopControlPayload[];
  onCompleteDesktopControl?: (controlId: string) => Promise<boolean>; workspaceTarget?: RuntimeWorkspaceTarget;
  onWorkspaceSelect: (target: RuntimeWorkspaceTarget) => void; onOpenArtifacts?: () => void; userInput?: UserInputSnapshot;
  /** T-20261214-181：当前回合序号，用于引用来源“第 N 轮 · 助手回答”。 */
  turnNumber?: number;
  onQuoteConversationSelection?: (input: ConversationSelectionInput) => ConversationSelectionAddResult;
  /** T-20261213-167：检查器 host 是否挂载；默认 true，仅控制 aria-controls 输出。 */
  workspaceHostOpen?: boolean;
  lastAnsweredRequestId?: string; onFocusUserInput?: () => void; onResumeUserInput?: (runId: string, requestId: string) => void;
  /** P2-6：失败/步数上限后发送“继续”并聚焦输入框。 */
  onContinue?: (runId: string) => void;
  isLastTurn?: boolean;
  supersede?: TurnSupersedeActions;
  /** T-154：正文装配状态；summary/loading/error 时不渲染未装内容。 */
  hydration?: TurnHydration;
  /** T-154：该 Run 正在重连；只在对应回合显示。 */
  reconnecting?: boolean;
  /** T-154：按需水合；error 时同一入口即“重试”。 */
  onHydrate?: (runId: string) => void;
}) {
  const [previewFile, setPreviewFile] = useState<ConversationFile>();
  const [revertOpen, setRevertOpen] = useState(false);
  const [revertBusy, setRevertBusy] = useState(false);
  const [revertError, setRevertError] = useState<string>();
  const [fileError, setFileError] = useState<string>();
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [promptCopy, setPromptCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  // T-20261216-249：用户显式开合写入内存 keyed store；卸载重挂后恢复，未显式操作不落记录。
  const [manualProcessOpen, setManualProcessOpen] = useState<boolean | undefined>(
    () => readRunProcessOpen(expansionScope, run.sessionId, run.runId),
  );
  // T-20261229-515：方向 C 辅助交互（只看失败 / 失败聚合定位 / 跳到终答）。
  const [onlyFailed, setOnlyFailed] = useState(false);
  const [openAgg, setOpenAgg] = useState<ProcessFailureCategory | null>(null);
  const [located, setLocated] = useState<LocatedBatchTarget | undefined>(undefined);
  const [announcement, setAnnouncement] = useState<{ key: number; text: string } | undefined>(undefined);
  const announcementKeyRef = useRef(0);
  const aggButtonRefs = useRef(new Map<ProcessFailureCategory, HTMLButtonElement>());
  const runRef = useRef<HTMLDivElement | null>(null);
  const finalAnswerRef = useRef<HTMLElement | null>(null);
  const pendingLocateFocusRef = useRef<LocatedBatchTarget | undefined>(undefined);
  const manualInteractionAtRef = useRef(0);
  const locatorBaseId = useId();
  const reducedMotion = usePrefersReducedMotion();
  // T-08b §12.2：运行中转完成时不得因自动折叠造成大块 CLS；一旦自动展开就保持到用户手动切换。
  const [autoProcessOpen, setAutoProcessOpen] = useState<boolean>(() => run.status === 'CONNECTING'
    || run.status === 'RUNNING' || run.status === 'WAITING_USER_INPUT');
  const events = useMemo(() => state.eventsByRunId[run.runId] ?? [], [run.runId, state.eventsByRunId]);
  // T-20261214-181/185：回显只展示用户正文与上下文数量，不把两类序列化尾块带进气泡。
  const userPrompt = useMemo(() => parsePromptContexts(run.task), [run.task]);
  const inputFiles = useMemo(() => events.filter((event) => event.eventType === 'INPUT_FILE')
    .map((event) => event.payload as InputFilePayload).sort((a, b) => a.order - b.order), [events]);
  const genUiCanvases = useMemo(() => projectGenUiCanvases(events), [events]);
  const reportDrafts = useMemo(() => Object.values(state.reportDraftsByToolInvocationId)
    .filter((draft) => draft.runId === run.runId)
    .sort((left, right) => left.toolInvocationId.localeCompare(right.toolInvocationId)), [run.runId, state.reportDraftsByToolInvocationId]);
  // 报告草稿只用于工具行“生成中 · N 字”，正文不再进主对话。
  const reportCharsByOperation = useMemo(() => new Map(
    reportDrafts.map((draft) => [draft.toolInvocationId, draft.content.length] as const),
  ), [reportDrafts]);
  const timeline = useMemo(() => deriveRunTimeline(events, run, state.artifactsById), [events, run, state.artifactsById]);
  const openInput = async (file: InputFilePayload) => {
    try {
      setFileError(undefined);
      setPreviewFile(await conversationFileApi.metadata(run.sessionId, file.fileId));
    } catch (cause) {
      setFileError(cause instanceof Error ? cause.message : '文件当前不可访问。');
    }
  };


  const isActive = run.status === 'CONNECTING' || run.status === 'RUNNING';
  // 后端 HITL 源 Run 回答后仍可能保持 WAITING_USER_INPUT；以问题快照终态覆盖等待展示。
  const questionPhase = resolveRunQuestionPhase(run.status, userInput?.status);
  const settledQuestionPhase = run.status === 'WAITING_USER_INPUT'
    && (questionPhase === 'ANSWERED' || questionPhase === 'CANCELLED' || questionPhase === 'EXPIRED')
    ? questionPhase : undefined;
  const isWaiting = questionPhase === 'PENDING';
  const isFailed = run.status === 'FAILED';
  const isCancelled = run.status === 'CANCELLED';
  const isCompleted = run.status === 'COMPLETED';
  const llmDrafts = useMemo(() => Object.values(state.llmDraftsByInvocationId ?? {})
    .filter((draft) => draft.runId === run.runId), [run.runId, state.llmDraftsByInvocationId]);
  const archivedLlmDrafts = state.llmArchivedDraftsByRunId?.[run.runId] ?? EMPTY_LLM_DRAFTS;
  const nowMs = useNowMs(isActive);
  useEffect(() => {
    if (isActive || isWaiting || archivedLlmDrafts.length > 0) setAutoProcessOpen(true);
  }, [archivedLlmDrafts.length, isActive, isWaiting]);
  // S2b：失败模型步骤进入过程列表；刷新后由回放事件恢复，不靠前端临时拼凑。
  const failedLlmSteps = useMemo(() => events
    .filter((event) => event.eventType === 'LLM_FAILED')
    .map((event) => ({ event, payload: event.payload as LlmFailedPayload })), [events]);
  // T-156：参数草稿 live-only；只按 runId 取当前回合，排序用首帧 sequence。
  const toolArgsDrafts = useMemo(() => Object.values(state.toolArgsDraftsByToolCallId ?? {})
    .filter((draft) => draft.runId === run.runId)
    .sort((left, right) => (left.sequence ?? Number.MAX_SAFE_INTEGER) - (right.sequence ?? Number.MAX_SAFE_INTEGER)
      || left.toolCallId.localeCompare(right.toolCallId)), [run.runId, state.toolArgsDraftsByToolCallId]);
  // T-20261213-161：单帧 ready 先观察 250ms；partial/第二帧立即显示，STARTED 不延迟。
  const visibleToolArgsDrafts = useInteractiveToolArgsDrafts(toolArgsDrafts);
  // 提升为部分结果的那条消息不再进入过程；其他同文消息仍按事件保留。
  const partialResult = isFailed || isCancelled ? [...timeline.items].reverse()
    .find((item): item is RunTimelineAssistantItem => item.kind === 'assistant') : undefined;
  // 失败分支只看结构化 errorCode；回放缺终态事件时回退到 Run 快照上的 error。
  // P1-1：主对话错误块不直接渲染原始异常/内部 URL；原始值仍在 run.error / events 中供检查器查看。
  const failureErrorCode = isFailed ? timeline.terminal?.errorCode ?? run.error?.code : undefined;
  const lastModelFailure = failedLlmSteps.at(-1);
  const authBlocked = isFailed && (isModelAuthError(failureErrorCode)
    || (isModelAuthError(lastModelFailure?.payload.errorCode)
      && !events.some((event) => event.sequence > (lastModelFailure?.event.sequence ?? 0) && event.eventType === 'LLM_RESPONSE')));
  const failureMessage = authBlocked ? userFacingRunError('LLM_AUTH_FAILED') : timeline.terminal?.summary
    ?? userFacingRunError(run.error?.code, run.error?.message);
  const isMaxStepsFailure = isFailed && failureErrorCode === 'MAX_STEPS_REACHED';
  // T-20261229-515 方向 C：纯视图模型按 stepNo 投影正文/思考/工具链批次与失败聚合；
  // 无有效 stepNo 的旧回放由 legacy 降级到既有操作列表。
  const processFlow = useMemo(() => buildProcessFlow({
    events,
    toolItems: timeline.items.filter((item): item is RunTimelineToolItem => item.kind === 'tool'),
    assistantItems: timeline.items.filter((item): item is RunTimelineAssistantItem =>
      item.kind === 'assistant' && item !== partialResult),
    unknownItems: timeline.items.filter((item): item is Extract<RunTimelineItem, { kind: 'unknown-presentation' }> =>
      item.kind === 'unknown-presentation'),
    artifactsById: state.artifactsById,
    runStatus: run.status,
    historical: run.isHistorical === true,
    ...(isActive ? { nowMs } : {}),
  }), [events, timeline.items, partialResult, state.artifactsById, run.status, run.isHistorical, isActive, nowMs]);
  const liveTurns = useMemo(
    () => buildLlmLiveTurns(run, events, llmDrafts, archivedLlmDrafts, state.artifactsById, processFlow.legacy),
    [run, events, llmDrafts, archivedLlmDrafts, state.artifactsById, processFlow.legacy],
  );
  const liveTurnIds = useMemo(() => new Set(liveTurns.map((turn) => turn.llmInvocationId)), [liveTurns]);
  // 旧回放/无 stepNo 降级仍走既有条目列表；有 stepNo 时由 processFlow + stepEntries 渲染。
  const processEntries: ProcessEntry[] = [
    ...timeline.items
      .filter((item) => item.kind === 'assistant' || item.kind === 'tool' || item.kind === 'unknown-presentation')
      .filter((item) => item !== partialResult && !(isActive && item.kind === 'assistant' && item.llmInvocationId
        && liveTurnIds.has(item.llmInvocationId)))
      .map((item) => ({ kind: 'item' as const, sequence: item.sequence, item })),
    ...liveTurns.map((turn) => ({ kind: 'turn' as const, sequence: turn.sequence, turn })),
    ...failedLlmSteps.map(({ event, payload }) => ({
      kind: 'llm-failed' as const, sequence: event.sequence, event, payload,
    })),
    ...visibleToolArgsDrafts.map((draft) => ({
      kind: 'args-draft' as const, sequence: draft.sequence ?? Number.MAX_SAFE_INTEGER, draft,
    })),
  ].sort((left, right) => left.sequence - right.sequence);
  // 连续工具项合组；叙述、未知降级与 live turn 都会打断分组。
  const processBlocks = groupConsecutiveToolEntries(processEntries,
    (entry) => entry.kind === 'item' && entry.item.kind === 'tool' ? entry.item : undefined);

  type StepDisplayEntry =
    | { kind: 'flow'; sequence: number; entry: ProcessFlowEntry }
    | { kind: 'turn'; sequence: number; turn: LlmLiveTurnModel }
    | { kind: 'llm-failed'; sequence: number; eventId: string; payload: LlmFailedPayload; terminalReason?: string }
    | { kind: 'args-draft'; sequence: number; draft: ToolArgsDraft };
  // 方向 C：按 sequence 穿插思考/正文/工具链组/模型失败/live 草稿；只看失败只过滤无失败的工具批次。
  const stepEntries = useMemo<StepDisplayEntry[]>(() => {
    if (processFlow.legacy) return [];
    const entries: StepDisplayEntry[] = [];
    processFlow.entries.forEach((entry) => {
      if (onlyFailed && entry.kind === 'toolBatch' && entry.batch.failedCount === 0) return;
      if (isActive && (entry.kind === 'think' || entry.kind === 'text')
        && entry.llmInvocationId && liveTurnIds.has(entry.llmInvocationId)) return;
      entries.push({ kind: 'flow', sequence: entry.sequence, entry });
    });
    liveTurns.forEach((turn) => entries.push({ kind: 'turn', sequence: turn.sequence, turn }));
    failedLlmSteps.forEach(({ event, payload }) => entries.push({
      kind: 'llm-failed', sequence: event.sequence, eventId: event.eventId, payload,
      ...(isFailed && !isMaxStepsFailure && event === failedLlmSteps.at(-1)?.event ? { terminalReason: failureMessage } : {}),
    }));
    visibleToolArgsDrafts.forEach((draft) => entries.push({
      kind: 'args-draft', sequence: draft.sequence ?? Number.MAX_SAFE_INTEGER, draft,
    }));
    const rank = (item: StepDisplayEntry) => (item.kind === 'flow' ? 0
      : item.kind === 'turn' ? 1 : item.kind === 'llm-failed' ? 2 : 3);
    return entries.sort((left, right) => left.sequence - right.sequence || rank(left) - rank(right));
  }, [processFlow, onlyFailed, isActive, liveTurnIds, liveTurns, failedLlmSteps, isFailed, isMaxStepsFailure, failureMessage, visibleToolArgsDrafts]);

  const hasProcess = processFlow.legacy
    ? processEntries.length > 0
    : processFlow.entries.length > 0 || liveTurns.length > 0 || failedLlmSteps.length > 0 || visibleToolArgsDrafts.length > 0;
  const longProcessDefaultOpen = processFlow.legacy || processFlow.batches.length > 1;
  // 运行中/等待/长任务终态/旧回放默认展开过程区；单批次新流程终态保持既有折叠策略（兼容既有入口）。
  const processOpen = manualProcessOpen ?? (!authBlocked && (autoProcessOpen || longProcessDefaultOpen));
  const stepDuration = formatDuration(timeline.durationMs);
  const notReady = hydration !== 'ready';
  const startedAtMs = run.startedAt ? Date.parse(run.startedAt)
    : events[0]?.occurredAt ? Date.parse(events[0].occurredAt) : NaN;
  const activeElapsedMs = isActive && Number.isFinite(startedAtMs) ? Math.max(0, nowMs - startedAtMs) : undefined;
  const activeDurationLabel = activeElapsedMs !== undefined && activeElapsedMs > 0
    ? formatDuration(activeElapsedMs) : undefined;
  const summaryDurationLabel = isActive ? activeDurationLabel : stepDuration;
  const settledQuestionLabel = settledQuestionPhase === 'ANSWERED' ? '已回答'
    : settledQuestionPhase === 'EXPIRED' ? '问题已过期'
      : settledQuestionPhase === 'CANCELLED' ? '问题已停止' : undefined;
  // P2-1：摘要按不可断行的片段渲染（如“446 s”“已完成 65 步”），390 窄屏只在片段之间换行。
  const summaryParts: string[] = notReady
    ? [hydration === 'loading' ? '正在加载该回合'
      : hydration === 'error' ? '该回合加载失败'
        : '尚未加载']
    : buildProcessSummaryParts({
      flow: processFlow,
      runStatus: run.status,
      durationLabel: summaryDurationLabel,
      waiting: isWaiting,
      settledQuestionLabel,
      authBlocked,
    });
  const summary = summaryParts.join(' · ');
  const renderSummaryParts = (parts: string[] = summaryParts) => parts.map((part, index) =>
    <span key={`${index}-${part}`} className={styles.summaryPart}>{index > 0 ? ` · ${part}` : part}</span>);
  const activeDurationPart = isActive && summaryDurationLabel && summaryParts.includes(summaryDurationLabel)
    ? summaryDurationLabel : undefined;
  const activeLiveParts = activeDurationPart
    ? summaryParts.filter((part) => part !== activeDurationPart) : summaryParts;
  const summaryState = notReady ? hydration
    : authBlocked || isFailed ? 'failed'
      : isCancelled ? 'cancelled'
        : isWaiting ? 'waiting'
          : settledQuestionPhase ? 'completed'
            : isActive ? 'running' : 'completed';
  const SummaryIcon = notReady
    ? hydration === 'loading' ? LoaderCircle : hydration === 'error' ? CircleAlert : CircleDashed
    : isFailed ? CircleAlert : isCancelled ? Square
      : settledQuestionPhase ? settledQuestionPhase === 'ANSWERED' ? CircleCheck : Square
        : isActive || isWaiting ? LoaderCircle : CircleCheck;
  const summarySpinning = notReady ? hydration === 'loading' : isActive || isWaiting;
  // 披露层只展示已经装载的事实；未水合不显示 0 事件/假耗时。
  const disclosureDuration = notReady ? turnDurationMs(run.startedAt, run.finishedAt) : timeline.durationMs;
  const disclosureDurationLabel = formatDuration(disclosureDuration ?? null);
  // T-20261216-249：终态/运行中摘要已携带时长时，披露元信息不再重复同一时长（保留状态/事件数）。
  const summaryIncludesDuration = !notReady && Boolean(summaryDurationLabel)
    && summaryParts.includes(summaryDurationLabel as string);
  const disclosureMetaDuration = summaryIncludesDuration ? undefined : disclosureDurationLabel;
  const settledQuestionStatus = settledQuestionPhase === 'ANSWERED' ? '已回答'
    : settledQuestionPhase === 'EXPIRED' ? '问题已过期'
      : settledQuestionPhase === 'CANCELLED' ? '已停止' : undefined;
  const disclosureStatus = authBlocked ? '' : reconnecting ? '重连中'
    : settledQuestionStatus ?? turnStatusLabel(run.statusRaw ?? run.status);
  const hasFailures = processFlow.failedCount > 0 || failedLlmSteps.length > 0;
  const openCategory = openAgg
    ? processFlow.failureCategories.find((summary) => summary.category === openAgg) : undefined;
  const processRegionId = `${locatorBaseId}-process`;
  const locatorId = `${locatorBaseId}-locator`;

  const toggleProcess = () => {
    const next = !processOpen;
    manualInteractionAtRef.current = Date.now();
    setManualProcessOpen(next);
    writeRunProcessOpen(expansionScope, run.sessionId, run.runId, next);
  };
  const toggleOnlyFailed = () => {
    manualInteractionAtRef.current = Date.now();
    setOnlyFailed((current) => !current);
  };
  const toggleAgg = (category: ProcessFailureCategory) => {
    manualInteractionAtRef.current = Date.now();
    setOpenAgg((current) => (current === category ? null : category));
  };
  const closeLocator = (category: ProcessFailureCategory) => {
    setOpenAgg(null);
    aggButtonRefs.current.get(category)?.focus();
  };
  const locateFailure = (affected: ProcessFailureAffected) => {
    const target: LocatedBatchTarget = {
      groupKey: affected.groupKey, operationId: affected.operationId, stepNo: affected.stepNo,
    };
    manualInteractionAtRef.current = Date.now();
    setLocated(target);
    pendingLocateFocusRef.current = target;
    setOpenAgg(null);
    if (!processOpen) {
      setManualProcessOpen(true);
      writeRunProcessOpen(expansionScope, run.sessionId, run.runId, true);
    }
    if (readToolGroupOpen(expansionScope, run.sessionId, run.runId, target.groupKey) !== true) {
      writeToolGroupOpen(expansionScope, run.sessionId, run.runId, target.groupKey, true);
    }
    announcementKeyRef.current += 1;
    setAnnouncement({
      key: announcementKeyRef.current,
      text: target.stepNo === null ? '已定位到未标注步骤' : `已定位到步骤 ${target.stepNo}`,
    });
  };
  const jumpToAnswer = () => {
    const target = finalAnswerRef.current;
    if (!target) return;
    manualInteractionAtRef.current = Date.now();
    if (typeof target.focus === 'function') target.focus({ preventScroll: true });
    if (typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ block: 'start', behavior: reducedMotion ? 'auto' : 'smooth' });
    }
  };

  // 定位到失败批次：确保过程区/批次已展开后，滚动到组头并聚焦（不闪烁）。
  useEffect(() => {
    const target = pendingLocateFocusRef.current;
    if (!target || !processOpen) return;
    const root = runRef.current;
    if (!root) return;
    const head = Array.from(root.querySelectorAll<HTMLElement>('[data-testid="batch-head"]'))
      .find((element) => element.dataset.batchKey === target.groupKey);
    if (!head) return;
    pendingLocateFocusRef.current = undefined;
    if (typeof head.focus === 'function') head.focus({ preventScroll: true });
    if (typeof head.scrollIntoView === 'function') {
      head.scrollIntoView({ block: 'center', behavior: reducedMotion ? 'auto' : 'smooth' });
    }
  }, [located, onlyFailed, processOpen, reducedMotion]);

  // Esc 关闭失败定位列表并把焦点还给触发聚合项。
  useEffect(() => {
    if (!openAgg) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      const category = openAgg;
      setOpenAgg(null);
      aggButtonRefs.current.get(category)?.focus();
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [openAgg]);

  // 运行中当前批次变化时滚动到当前组，不抢键盘焦点；用户刚手动操作过 5s 内不抢滚动。
  const currentBatchKey = processFlow.currentBatchKey;
  useEffect(() => {
    if (!processOpen || processFlow.legacy || !isActive || !currentBatchKey) return;
    if (Date.now() - manualInteractionAtRef.current < 5000) return;
    const root = runRef.current;
    if (!root) return;
    const head = Array.from(root.querySelectorAll<HTMLElement>('[data-testid="batch-head"]'))
      .find((element) => element.dataset.batchKey === currentBatchKey);
    if (!head || typeof head.scrollIntoView !== 'function') return;
    const scroll = () => head.scrollIntoView({ block: 'center', behavior: 'auto' });
    if (typeof requestAnimationFrame === 'function') {
      const frame = requestAnimationFrame(scroll);
      return () => cancelAnimationFrame(frame);
    }
    scroll();
  }, [currentBatchKey, isActive, processFlow.legacy, processOpen]);

  const finalText = timeline.finalAnswer?.text ?? '';
  // 运行中终答轮可能先于 RUN_COMPLETED 到达（toolCallCount=0）；把它作为同一条普通 assistant 消息展示，
  // 避免完成瞬间再从过程区换一块 DOM。
  const activeFinalText = useMemo(() => {
    if (!isActive) return '';
    const event = [...events].reverse().find((item) => item.eventType === 'LLM_RESPONSE'
      && (item.payload as LlmResponsePayload).toolCallCount === 0);
    return event ? sanitizeAssistantText((event.payload as LlmResponsePayload).text, state.artifactsById) : '';
  }, [events, isActive, state.artifactsById]);
  const replayReadOnly = run.isHistorical && !isActive && !isWaiting;
  const answerText = isCompleted ? finalText
    : isActive ? activeFinalText || finalText
      : isFailed || isCancelled ? partialResult?.text ?? '' : finalText;
  // §12.1.7：终答是最后一条普通 assistant 消息，不再有“最终回答”卡片/标签/对勾。
  // 每轮答案需有唯一可访问名称，避免多轮 final-answer 触发 landmark-unique。
  const answerLabel = turnNumber ? `第 ${turnNumber} 轮回答` : '回答';
  // 运行中已有 live 正文块时不再显示“正在生成回答”占位，避免同一轮出现两块。
  const hasLiveContent = liveTurns.some((turn) => Boolean(turn.content) || turn.contentStreaming);
  const showAnswer = isActive && hasLiveContent && !activeFinalText
    ? false
    : isCompleted ? true : isFailed || isCancelled ? Boolean(answerText) : isActive ? true : Boolean(answerText);
  const showJumpToAnswer = (isCompleted || isFailed || isCancelled) && Boolean(answerText) && !notReady;
  const showAuxLine = !processFlow.legacy && hasProcess && !notReady
    && (processFlow.failureCategories.length > 0 || hasFailures || showJumpToAnswer);

  const deliverables = useMemo(() => {
    const byId = new Map<string, ArtifactReference>();
    const add = (artifact: ArtifactReference | undefined) => {
      if (!artifact?.artifactId || byId.has(artifact.artifactId)) return;
      // 文件入口只显示人话来源；未知 stage 不猜测，也不把工具名带进主对话。
      const sourceStage = artifact.sourceStage ? toolActionLabels[artifact.sourceStage] : undefined;
      const summary = artifact.summary ? sanitizeAssistantText(artifact.summary) || undefined : undefined;
      byId.set(artifact.artifactId, { ...artifact, sourceStage, summary, runId: artifact.runId ?? run.runId });
    };
    timeline.items.forEach((item) => {
      if (item.kind === 'tool') item.artifacts.forEach(add);
      if (item.kind === 'artifact') add(item.artifact);
    });
    // 终态 artifactIds 是回答后文件入口的兜底；不把最后一个产物默认成主产物。
    (timeline.terminal?.artifactIds ?? []).forEach((artifactId) => add(state.artifactsById[artifactId]));
    return [...byId.values()];
  }, [run.runId, state.artifactsById, timeline.items, timeline.terminal?.artifactIds]);
  // T-20261214-180：终答后列出本轮全部文件，不替用户挑“主产物/交付物”。

  const copyText = async (text: string, setResult = setCopyState) => {
    try {
      await navigator.clipboard.writeText(text);
      setResult('copied');
    } catch { setResult('failed'); }
  };

  // T-20261212-148：最后一轮提供编辑/重生成；其余可见轮提供回退。
  // 运行中/等待回答/归档仍显示真实按钮，但禁用并说明原因。
  const terminal = isCompleted || isFailed || isCancelled;
  const archived = supersede?.sessionArchived === true;
  const busyReason = supersede?.busy ? '正在处理替代请求…' : undefined;
  const editDisabledReason = busyReason ?? (archived
    ? '会话已归档，无法修改这一轮'
    : isActive ? '运行结束后可用'
      : isWaiting ? '等待回答结束后可用'
        : undefined);
  const revertDisabledReason = busyReason ?? (archived
    ? '会话已归档，无法回退'
    : !terminal
      ? isWaiting ? '等待回答结束后可用' : '运行结束后可用'
      : undefined);
  const turnActions: TurnAction[] = [];
  // T-20261216-253（D-086）：被回放 Run 只读（与 Run 头“此运行回放 · 只读”同一判定），
  // 隐藏 supersede 操作（桌面行内与窄屏更多菜单）；composer 仍可发起新 Run。
  if (!replayReadOnly) {
    // R1：任意可见轮（含尾轮）都可回退；编辑/重新生成仍只在最后一轮。
    if (isLastTurn) {
      if (supersede?.onEditTurn) {
        turnActions.push({
          key: 'edit',
          label: '编辑并重跑',
          icon: <Pencil size={15} aria-hidden="true" />,
          disabled: Boolean(editDisabledReason),
          disabledReason: editDisabledReason,
          onClick: () => supersede.onEditTurn?.(run.runId, run.task),
        });
      }
      if (!authBlocked && supersede?.onRegenerateTurn) {
        turnActions.push({
          key: 'regenerate',
          label: '重新生成',
          icon: <RefreshCw size={15} aria-hidden="true" />,
          disabled: Boolean(editDisabledReason) || supersede.regeneratingRunId === run.runId,
          disabledReason: editDisabledReason,
          loading: supersede.regeneratingRunId === run.runId,
          onClick: () => supersede.onRegenerateTurn?.(run.runId),
        });
      }
    }
    if (supersede?.onRevertTurn) {
      turnActions.push({
        key: 'revert',
        label: '回退到此',
        icon: <RotateCcw size={15} aria-hidden="true" />,
        disabled: Boolean(revertDisabledReason),
        disabledReason: revertDisabledReason,
        onClick: () => { setRevertError(undefined); setRevertOpen(true); },
      });
    }
  }

  const confirmRevert = async () => {
    if (!supersede?.onRevertTurn || revertBusy) return;
    setRevertBusy(true);
    setRevertError(undefined);
    try {
      const outcome = await supersede.onRevertTurn(run.runId, run.task);
      if (outcome.ok) setRevertOpen(false);
      else setRevertError(outcome.message ?? '回退失败，请重试。');
    } catch (cause) {
      setRevertError(cause instanceof Error && cause.message ? cause.message : '回退失败，请重试。');
    } finally {
      setRevertBusy(false);
    }
  };

  return <article ref={runRef} className={`${surface.run} conversation-run`} data-run-id={run.runId}>
    {run.task && <div className={`${surface.message} ${surface.messageUser}`}><span className={`${surface.avatar} ${surface.userAvatar}`}>你</span><div className={surface.bubble}>
      {userPrompt.visibleContent && <p>{userPrompt.visibleContent}</p>}
      {userPrompt.conversationSelections.length > 0 && <p className={styles.promptContextMarker} data-testid="quoted-conversation-count">
        引用 {userPrompt.conversationSelections.length} 段对话
      </p>}
      {userPrompt.codeCommentAttachments.length > 0 && <p className={styles.promptContextMarker} data-testid="code-comment-count">
        {userPrompt.codeCommentAttachments.length} 条代码评论
      </p>}
      {userPrompt.webElementAttachments.length > 0 && <p className={styles.promptContextMarker} data-testid="web-element-count">
        {userPrompt.webElementAttachments.length} 个网页元素
      </p>}
      {inputFiles.length > 0 && <div className={surface.inputFiles} aria-label="本轮输入文件">{inputFiles.map((file) =>
        <button type="button" key={file.fileId} disabled={file.status !== 'AVAILABLE'}
          title={file.status === 'AVAILABLE' ? `查看 ${file.name}` : '文件已移除或不可用'}
          onClick={() => { void openInput(file); }}><FileText size={15} /><span>{file.name}</span><small>{file.size.toLocaleString()} B</small></button>)}</div>}
      {inputFiles.map((file) => <InputFileImage key={file.fileId} sessionId={run.sessionId} file={file} />)}
      {fileError && <small role="alert">{fileError}</small>}
    </div></div>}
    <div className={surface.message}><span className={`${surface.avatar} ${surface.agentAvatar}`}><Bot size={15} /></span><div className={`${surface.agentContent} agent-message-content`}>
      <div className={styles.runHead}>
        {hasProcess && !notReady ? <button type="button" className={styles.runSummary} data-testid="run-summary"
          data-run-state={summaryState} data-run-summary
          aria-expanded={processOpen} aria-controls={processRegionId}
          onClick={toggleProcess}>
          <SummaryIcon className={summarySpinning ? styles.spin : undefined} size={16} aria-hidden="true" />
          <span className={styles.runSummaryText}>
            {isActive && activeDurationPart ? <>
              <span role="status" aria-live="polite">{renderSummaryParts(activeLiveParts)}</span>
              <span className={styles.summaryPart}> · {activeDurationPart}</span>
            </> : <span role={isActive ? 'status' : undefined} aria-live={isActive ? 'polite' : undefined}>
              {renderSummaryParts()}
            </span>}
          </span>
          <TurnDisclosureMeta status={summary.includes(disclosureStatus) ? undefined : disclosureStatus}
            reconnecting={reconnecting} duration={disclosureMetaDuration}
            eventCount={notReady ? undefined : events.length} />
          {replayReadOnly && <span className={styles.replayFlag}>此运行回放 · 只读</span>}
          <ChevronDown className={`${styles.chevron} ${processOpen ? styles.chevronOpen : ''}`} size={15} aria-hidden="true" />
          <span className={styles.visuallyHidden}>{processOpen ? '收起运行过程' : '展开运行过程'}</span>
        </button> : <div className={styles.runSummary} data-testid="run-summary" data-run-state={summaryState}>
          <SummaryIcon className={summarySpinning ? styles.spin : undefined} size={16} aria-hidden="true" />
          <span className={styles.runSummaryText}>
            {isActive && activeDurationPart ? <>
              <span role="status" aria-live="polite">{renderSummaryParts(activeLiveParts)}</span>
              <span className={styles.summaryPart}> · {activeDurationPart}</span>
            </> : <span role={isActive || hydration === 'loading' ? 'status' : undefined}
              aria-live={isActive || hydration === 'loading' ? 'polite' : undefined}>
              {renderSummaryParts()}
            </span>}
          </span>
          <TurnDisclosureMeta status={summary.includes(disclosureStatus) ? undefined : disclosureStatus}
            reconnecting={reconnecting} duration={disclosureMetaDuration}
            eventCount={notReady ? undefined : events.length} />
          {replayReadOnly && !notReady && <span className={styles.replayFlag}>此运行回放 · 只读</span>}
        </div>}
      </div>

      {hydration === 'loading' && <p className={styles.hydrationRow} role="status" data-testid="turn-hydration-loading">
        <LoaderCircle className={styles.spin} size={14} aria-hidden="true" />正在加载该回合
      </p>}
      {hydration === 'summary' && <div className={styles.hydrationRow} data-testid="turn-hydration-summary">
        <CircleDashed size={14} aria-hidden="true" />
        <span>尚未加载</span>
        <button type="button" className={styles.continueButton} onClick={() => onHydrate?.(run.runId)}>加载该回合内容</button>
      </div>}
      {hydration === 'error' && <div className={styles.hydrationError} role="alert" data-testid="turn-hydration-error">
        <CircleAlert size={14} aria-hidden="true" />
        <span>该回合加载失败</span>
        <button type="button" className={styles.continueButton} onClick={() => onHydrate?.(run.runId)}>重试</button>
      </div>}

      {run.llmRetry && <LlmRetryNotice retry={run.llmRetry} />}

      {hasProcess && processOpen && <section id={processRegionId} className={styles.processRegion}
        aria-label="运行过程" data-testid="process-region">
        {!processFlow.legacy ? <>
          {showAuxLine && <div className={styles.auxLine}>
            {processFlow.failureCategories.length > 0 && <div className={styles.failureAgg} data-testid="failure-agg"
              aria-label="失败原因聚合">
              <span className={styles.aggLabel}>失败原因</span>
              {processFlow.failureCategories.map((summary) => (
                <button type="button" key={summary.category}
                  ref={(node) => {
                    if (node) aggButtonRefs.current.set(summary.category, node);
                    else aggButtonRefs.current.delete(summary.category);
                  }}
                  className={styles.aggButton} data-testid="failure-agg-item" data-agg={summary.category}
                  aria-expanded={openAgg === summary.category}
                  aria-controls={openAgg === summary.category ? locatorId : undefined}
                  aria-label={`${summary.category} ×${summary.count}，查看受影响的批次`}
                  onClick={() => toggleAgg(summary.category)}>
                  <span>{summary.category}</span><span className={styles.aggCount}>×{summary.count}</span>
                </button>
              ))}
            </div>}
            <div className={styles.auxActions}>
              {hasFailures && <button type="button" className={styles.auxButton} data-testid="only-failed"
                aria-pressed={onlyFailed} onClick={toggleOnlyFailed}>{onlyFailed ? '显示全部' : '只看失败'}</button>}
              {onlyFailed && <span className={styles.processHint}>仅显示含失败的批次</span>}
              {showJumpToAnswer && <button type="button" className={styles.auxButton} data-testid="jump-to-answer"
                onClick={jumpToAnswer}>跳到终答</button>}
            </div>
          </div>}
          {openCategory && <div id={locatorId} className={styles.locator} role="region"
            aria-label={`${openCategory.category}受影响的批次`} data-testid="failure-locator">
            <div className={styles.locatorHead}>
              <span>{openCategory.category} · {openCategory.count} 处</span>
              <button type="button" className={styles.locatorClose} data-testid="locator-close"
                onClick={() => closeLocator(openCategory.category)}>收起</button>
            </div>
            <div className={styles.locatorList}>
              {openCategory.affected.slice(0, 8).map((affected) => (
                <button type="button" key={`${affected.groupKey}-${affected.operationId}`}
                  className={styles.locatorItem} data-testid="locator-item"
                  data-locate-step={affected.stepNo ?? undefined}
                  data-locate-op={affected.operationId}
                  title={failureReasonTitle(affected)}
                  onClick={() => locateFailure(affected)}>
                  <span className={styles.locatorStep}>
                    {affected.stepNo === null ? '未标注步骤' : `步骤 ${affected.stepNo}`}
                  </span>
                  <span className={styles.locatorTitle}>{affected.toolSummary}</span>
                  <span className={styles.locatorReason}>{truncateFailureReason(affected.reason)}</span>
                </button>
              ))}
            </div>
            {openCategory.count > 8 && <div className={styles.locatorMore}>
              仅显示前 8 处，共 {openCategory.count} 处
            </div>}
          </div>}
          {announcement && <span key={announcement.key} role="status" aria-live="polite"
            className={styles.visuallyHidden} data-testid="loc-status">{announcement.text}</span>}
          {stepEntries.length > 0 ? <ol className={styles.processFlow} aria-label="过程内容">
            {stepEntries.map((entry) => {
              if (entry.kind === 'flow') {
                const flowEntry = entry.entry;
                if (flowEntry.kind === 'think') {
                  return <DeepThinkRow key={`think-${flowEntry.sequence}-${flowEntry.stepNo ?? 'u'}`} entry={flowEntry} />;
                }
                if (flowEntry.kind === 'text') {
                  return <FlowTextRow key={`text-${flowEntry.sequence}`} entry={flowEntry} />;
                }
                if (flowEntry.kind === 'toolBatch') {
                  return <ToolBatchGroup key={`batch-${flowEntry.batch.groupKey}`} batch={flowEntry.batch}
                    expansionScope={expansionScope} sessionId={run.sessionId} runId={run.runId}
                    reportCharsByOperation={reportCharsByOperation} onSelect={onWorkspaceSelect}
                    runStatus={run.status} questionState={userInput?.status} historical={run.isHistorical}
                    reconnecting={reconnecting} located={located}
                    onManualToggle={() => { manualInteractionAtRef.current = Date.now(); }} />;
                }
                return <li key={`unknown-${flowEntry.sequence}`} className={styles.unknownPresentation}>
                  这部分内容暂不可展示。
                </li>;
              }
              if (entry.kind === 'turn') {
                return <LlmLiveTurn key={`llm-turn-${entry.turn.llmInvocationId}`} turn={entry.turn} />;
              }
              if (entry.kind === 'llm-failed') {
                return <LlmFailedStep key={`llm-failed-${entry.eventId}`} payload={entry.payload}
                  terminalReason={entry.terminalReason} />;
              }
              return <ToolArgsDraftRow key={`args-draft-${entry.draft.toolCallId}`} draft={entry.draft}
                onWorkspaceSelect={onWorkspaceSelect} />;
            })}
          </ol> : onlyFailed ? <p className={styles.legacyNote} role="note">没有含失败的批次</p> : null}
        </> : <>
          <p className={styles.legacyNote} role="note">这段回放没有轮次信息，按操作列表显示</p>
          <ol className={styles.steps} aria-label="执行步骤">
            {processBlocks.map((block) => block.kind === 'group'
              ? <ToolGroup key={`tool-group-${block.groupKey}`} block={block} expansionScope={expansionScope}
                sessionId={run.sessionId} runId={run.runId}
                reportCharsByOperation={reportCharsByOperation} onSelect={onWorkspaceSelect}
                runStatus={run.status} questionState={userInput?.status} historical={run.isHistorical} reconnecting={reconnecting} />
              : block.entry.kind === 'turn'
                ? <LlmLiveTurn key={`llm-turn-${block.entry.turn.llmInvocationId}`} turn={block.entry.turn} />
                : block.entry.kind === 'llm-failed'
                  ? <LlmFailedStep key={`llm-failed-${block.entry.event.eventId}`} payload={block.entry.payload}
                      terminalReason={isFailed && !isMaxStepsFailure && block.entry.event === failedLlmSteps.at(-1)?.event
                        ? failureMessage : undefined} />
                  : block.entry.kind === 'args-draft'
                    ? <ToolArgsDraftRow key={`args-draft-${block.entry.draft.toolCallId}`} draft={block.entry.draft}
                      onWorkspaceSelect={onWorkspaceSelect} />
                    : <ProcessItem key={`${block.entry.item.kind}-${block.entry.sequence}`} item={block.entry.item}
                    runId={run.runId}
                    reportCharsByOperation={reportCharsByOperation} onSelect={onWorkspaceSelect}
                    runStatus={run.status} questionState={userInput?.status} historical={run.isHistorical} reconnecting={reconnecting} />)}
          </ol>
        </>}
      </section>}

      {desktopControls.map((control) => <DesktopControlCard key={control.controlId} control={control}
        onOpen={() => onWorkspaceSelect({ kind: 'desktop', runId: run.runId, controlId: control.controlId })}
        onComplete={() => onCompleteDesktopControl?.(control.controlId) ?? Promise.resolve(false)} />)}

      {genUiCanvases.map((canvas) => <LazyGenUiCanvasView key={canvas.id} canvas={canvas} compactEntry
        onOpenWorkspace={() => onWorkspaceSelect({ kind: 'genui', runId: run.runId, canvasId: canvas.id })} />)}

      {userInput && <UserInputMarker snapshot={userInputMarkerSnapshot(userInput)} runStatus={run.status}
        lastAnsweredRequestId={lastAnsweredRequestId}
        resumedRunStatus={userInput.resumeRunId ? state.runsById[userInput.resumeRunId]?.status : undefined}
        onFocusDock={onFocusUserInput ?? (() => undefined)}
        onResume={() => onResumeUserInput?.(run.runId, userInput.requestId)} />}

      {isFailed && <InlineNotice className={styles.failureNotice} tone="error"
        title={authBlocked ? <strong>模型服务暂不可用</strong> : isMaxStepsFailure
          ? <strong>已达到本次运行步数上限<span className="sr-only">。</span></strong>
          : <strong>运行没有完成</strong>}
        actions={authBlocked ? <Button size="sm" variant="secondary" onClick={() => { void copyText(userPrompt.visibleContent, setPromptCopy); }}
          disabled={!userPrompt.visibleContent}>复制原问题</Button> : <Button size="sm" variant="secondary"
          aria-label="继续这次运行，发送“继续”" onClick={() => onContinue?.(run.runId)}>继续</Button>}>
        {isMaxStepsFailure
          ? <p>已完成的结果已保留；发送“继续”可接着做。</p>
          : failureMessage && <p>{failureMessage}</p>}
        {authBlocked && promptCopy !== 'idle' && <span role="status">{promptCopy === 'copied' ? '原问题已复制' : '无法复制，请手动选择上方问题文本。'}</span>}
      </InlineNotice>}

      {showAnswer && !notReady && <section ref={finalAnswerRef} tabIndex={-1}
        id={`final-answer-${run.runId}`} className={styles.finalAnswer}
        data-testid={isCompleted ? 'final-answer' : 'partial-result'} aria-label={answerLabel}>
        {answerText
          ? <div className={styles.answerBody}><SafeMarkdown content={answerText} variant="answerFinal"
            onQuoteSelection={onQuoteConversationSelection
              ? (text) => onQuoteConversationSelection({
                text, sourceLabel: turnNumber ? `第 ${turnNumber} 轮 · 助手回答` : '助手回答',
              })
              : undefined} /></div>
          : isCompleted
            ? <p className={styles.answerEmpty}>运行已完成，但没有可展示的结论。</p>
            : <p className={styles.answerPending}>正在生成回答</p>}
      </section>}

      {!notReady && (isCompleted || isFailed || isCancelled) && deliverables.length > 0 && <div className={styles.terminalArtifact}>
        <TerminalAttachments artifacts={deliverables} runId={run.runId} onOpen={onWorkspaceSelect}
          activeArtifactId={workspaceHostOpen && workspaceTarget?.kind === 'artifact' && workspaceTarget.runId === run.runId
            ? workspaceTarget.artifactId : undefined} />
      </div>}

      {isCancelled && <p className={styles.stoppedHint}>已保留已完成的过程与产物，可以继续处理。</p>}
      {(turnActions.length > 0 || isCancelled || (terminal && answerText && !notReady)) && <div className={styles.answerActions}>
        {terminal && answerText && !notReady && <button type="button" onClick={() => { void copyText(answerText); }}
          aria-label={isCancelled ? '复制目前结果' : '复制回答原文'} title={isCancelled ? '复制目前结果' : '复制回答原文'}>
          {copyState === 'copied' ? <Check size={16} /> : <Copy size={16} />}<span>复制</span>
        </button>}
        {isCancelled && <button type="button" className={styles.continueButton}
          aria-label="继续这次运行，发送“继续”" onClick={() => onContinue?.(run.runId)}>继续</button>}
        {turnActions.length > 0 && <TurnActionBar label={isLastTurn ? '最后一轮操作' : '回合操作'} actions={turnActions} />}
        {copyState !== 'idle' && <span role="status">{copyState === 'copied' ? '已复制' : '复制失败，请检查浏览器权限'}</span>}
      </div>}
    </div></div>
    <ConversationFilePreviewDialog file={previewFile} onClose={() => setPreviewFile(undefined)} />
    <Dialog open={revertOpen} onClose={() => {
      if (revertBusy) return;
      setRevertOpen(false);
      setRevertError(undefined);
    }} title="回退到此轮？" description="会隐藏此轮及之后的对话，内容不会删除。"
      dismissible={!revertBusy}
      footer={<>
        <Button size="sm" variant="secondary" disabled={revertBusy}
          onClick={() => { setRevertOpen(false); setRevertError(undefined); }}>取消</Button>
        <Button size="sm" variant="primary" loading={revertBusy} loadingLabel="正在回退…"
          onClick={() => { void confirmRevert(); }}>回退</Button>
      </>}>
      <p className={styles.revertBody}>
        回退后，这轮及之后的对话将不再显示；这一轮的原输入会填回输入框，可修改后重新发送。
      </p>
      {revertError && <InlineNotice tone="error">{revertError}</InlineNotice>}
    </Dialog>
  </article>;
}

export function ConversationStream({ state, desktopControls = [], onCompleteDesktopControl, workspaceTarget, onWorkspaceSelect = () => undefined, onOpenArtifacts, onSuggestionSelect, hasEarlierRuns = false, loadingEarlierRuns = false, onLoadEarlier = () => undefined, userInputsByRunId = {}, lastAnsweredRequestId, onFocusUserInput, onResumeUserInput, onContinue, pendingRun, scrollElement, turnJump, supersede, turnHydration = {}, reconnectingRunIds, onHydrateTurn, onTurnVisible, workspaceHostOpen = true, onQuoteConversationSelection }: { state: RuntimeConsoleState; operationsByRunId?: Record<string, RuntimeOperation[]>; desktopControls?: DesktopControlPayload[]; onCompleteDesktopControl?: (controlId: string) => Promise<boolean>; workspaceTarget?: RuntimeWorkspaceTarget; onWorkspaceSelect?: (target: RuntimeWorkspaceTarget) => void; onOpenArtifacts?: () => void; onSuggestionSelect?(suggestion: string): void; hasEarlierRuns?: boolean; loadingEarlierRuns?: boolean; onLoadEarlier?(): void; userInputsByRunId?: Record<string, UserInputSnapshot>; lastAnsweredRequestId?: string; onFocusUserInput?(): void; onResumeUserInput?(runId: string, requestId: string): void; /** P2-6：失败/步数上限后发送“继续”并聚焦输入框。 */ onContinue?(runId: string): void; /** 已发送但首个 Run 尚未创建时展示的本地待启动反馈。 */ pendingRun?: PendingRunState; /** 真实滚动容器；用于长会话窗口化，空值时降级为全量渲染。 */ scrollElement?: HTMLElement | null; /** 逐轮导航点选请求。 */ turnJump?: TurnJumpRequest | null; /** T-20261212-148：编辑重跑/重新生成/回退的页面回调。 */ supersede?: TurnSupersedeActions; /** T-154：逐 Run 正文装配状态；缺省视为已装配。 */ turnHydration?: Readonly<Record<string, TurnHydration>>; /** T-154：逐 Run 重连标记。 */ reconnectingRunIds?: ReadonlySet<string>; /** T-154：按需水合入口。 */ onHydrateTurn?(runId: string): void; /** T-154：回合进入窗口时按需水合。 */ onTurnVisible?(key: string): void; /** T-20261213-167：检查器 host 是否挂载；缺省 true，只影响工具行 aria-controls。 */ workspaceHostOpen?: boolean; /** T-20261214-181：助手回答选段引用回调。 */ onQuoteConversationSelection?(input: ConversationSelectionInput): ConversationSelectionAddResult }) {
  // 与 ChatPage 的轮模型共用同一有序选择器；渲染顺序不得由导航组件二次排序。
  const expansionScope = useId();
  useEffect(() => () => clearConversationExpansionScope(expansionScope), [expansionScope]);
  const runs = useMemo(
    () => selectSessionRuns({
      activeSessionId: state.activeSessionId,
      runIdsBySession: state.runIdsBySession,
      runsById: state.runsById,
    }),
    [state.activeSessionId, state.runIdsBySession, state.runsById],
  );
  // T-154：仅对已水合的 Run 报真实事件数；未水合保持 undefined，不显示 0。
  const eventCountByRunId = useMemo(() => Object.fromEntries(runs.map((run) => [
    run.runId, (state.eventsByRunId[run.runId] ?? []).length,
  ])), [runs, state.eventsByRunId]);
  // 轮模型只按 Run 快照派生：一个 Run 即一轮“用户输入 + 过程/回答”。
  // LLM delta 只改草稿、不动 runsById，因此流式期间 turns 身份稳定。
  const turns = useMemo(
    () => buildConversationTurns(runs, pendingRun?.task, new Date(), {
      hydrationByRunId: turnHydration,
      reconnectingRunIds,
      eventCountByRunId,
    }),
    [eventCountByRunId, pendingRun?.task, reconnectingRunIds, runs, turnHydration],
  );
  const liveTailKey = turns.at(-1)?.key;
  const lastRunId = [...turns].reverse().find((turn) => turn.runId)?.runId;
  const loadIssue = [...state.issues].reverse().find((issue) => issue.sessionId === state.activeSessionId && issue.id.startsWith('conversation-'));
  if (runs.length === 0 && loadIssue) return <section className="wb-conversation-welcome" role="alert">
    <CircleAlert size={24} /><h1>无法打开此会话</h1><p>{loadIssue.message}</p>
  </section>;
  if (runs.length === 0 && !pendingRun) return <section className="wb-conversation-welcome">
    <img className={surface.welcomeMark} src="/whatuwish-logo.png" alt="" />
    <h1>有什么可以一起推进的吗？</h1>
    <p>把需求、问题或要测试的 Agent 任务交给我。过程、工具调用和最终结果都会留在当前会话里。</p>
    <div className={surface.suggestionGrid} role="group" aria-label="建议提示">
      {welcomeSuggestions.map((suggestion) => <button key={suggestion} type="button" onClick={() => onSuggestionSelect?.(suggestion)}>{suggestion}</button>)}
    </div>
  </section>;
  const renderTurn = (turn: ConversationTurn) => {
    if (turn.key === PENDING_TURN_ID) {
      return pendingRun ? <div className={surface.reading}><PendingRunMessage {...pendingRun} /></div> : null;
    }
    const run = state.runsById[turn.key];
    if (!run) return null;
    const turnNumber = runs.findIndex((item) => item.runId === run.runId) + 1;
    return <div className={surface.reading}><RunConversation run={run} expansionScope={expansionScope} state={state} desktopControls={desktopControls.filter((control) => control.sourceRunId === run.runId)} onCompleteDesktopControl={onCompleteDesktopControl} workspaceTarget={workspaceTarget} onWorkspaceSelect={onWorkspaceSelect} onOpenArtifacts={onOpenArtifacts} workspaceHostOpen={workspaceHostOpen} userInput={userInputsByRunId[run.runId]} lastAnsweredRequestId={lastAnsweredRequestId} onFocusUserInput={onFocusUserInput} onResumeUserInput={onResumeUserInput} onContinue={onContinue} isLastTurn={run.runId === lastRunId} supersede={supersede} hydration={turn.hydration ?? 'ready'} reconnecting={turn.reconnecting === true} onHydrate={onHydrateTurn} turnNumber={turnNumber > 0 ? turnNumber : undefined} onQuoteConversationSelection={onQuoteConversationSelection} /></div>;
  };

  return <section className="conversation-stream" aria-label="当前会话消息">
    {(hasEarlierRuns || loadingEarlierRuns) && <div className={surface.earlier}>
      <button type="button" disabled={loadingEarlierRuns} onClick={onLoadEarlier}>
        {loadingEarlierRuns ? '正在加载更早记录…' : '加载更早记录'}
      </button>
    </div>}
    <VirtualizedTurnList turns={turns} liveTailKey={liveTailKey} sessionKey={state.activeSessionId}
      scrollElement={scrollElement} jump={turnJump} onTurnVisible={onTurnVisible} renderTurn={renderTurn} />
  </section>;
}
