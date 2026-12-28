import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowDown, PanelRight, X } from 'lucide-react';
import { useRuntimeConsole } from '@/app/useRuntimeConsole';
import type { RunResolution, StartRunResult } from '@/app/RuntimeProvider';
import { ErrorNotice } from '@/gateways/ErrorNotice';
import { AppError, toAppError } from '@/gateways/app-error';
import { mapErrorPresentation, type ErrorPresentation } from '@/gateways/error-presentation';
import { SessionRouteSync } from '@/app/SessionRouteSync';
import { panelForView } from '@/app/useInspectorRoute';
import { useComposerContext, chatDraftKey } from '@/app/providers/ComposerProvider';
import { useRunStreamContext } from '@/app/providers/RunStreamProvider';
import { useWorkspaceContext } from '@/app/providers/WorkspaceProvider';
import { WorkbenchLayout } from '@/components/layout/WorkbenchLayout';
import { ResizeHandle } from '@/components/layout/ResizeHandle';
import { INSPECTOR_MIN_WIDTH } from '@/components/layout/panelResize';
import { RouteLoading, RouteMessage } from '@/components/layout/RouteState';
import { Button, Dialog, EmptyState, ErrorState, IconButton, InlineNotice, Skeleton } from '@/components/ui';
import { TaskComposer } from '@/features/agents/TaskComposer';
import type { PendingRunState } from '@/features/conversation/PendingRunMessage';
import { buildConversationTurns } from '@/features/conversation/conversation-turns';
import { ConversationTurnNavigator } from '@/features/conversation/ConversationTurnNavigator';
import { useActiveTurnKey } from '@/features/conversation/useActiveTurnKey';
import { CONVERSATION_SCROLL_INTENT_EVENT, type TurnJumpRequest } from '@/features/conversation/VirtualizedTurnList';
import {
  deriveSessionUserInputs, dispatchComposerFocusEvent, requestComposerFocus, requestUserInputDockFocus,
  selectActiveUserInput,
} from '@/features/conversation/user-input';
import { clearContinuationEntry, peekContinuationEntry } from '@/features/home/resumeFocus';
import { isPptxSelectionActive } from '@/features/artifacts/viewer/pptxEscapeLayers';
import { useFollowLatestOutput } from '@/features/conversation/useFollowLatestOutput';
import { projectRuntimeOperations } from '@/domain/runtime/runtime-operation';
import { selectSessionRuns } from '@/domain/runtime/selectors';
import { isTerminalStatus, type RuntimeConsoleState, type SupersedeFailureInfo, type UserInputStatus } from '@/domain/runtime/types';
import { RECONNECTING_COPY, REPLAY_FALLBACK_COPY } from '@/domain/runtime/stream-copy';
import type { UserInputAnswerItem } from '@/gateways/RuntimeDataSource';
import {
  latestOperationTarget, resolveWorkspaceView, runtimeWorkspaceTargetKey, targetIsFailedDetail,
  type RuntimeWorkspaceTarget,
} from '@/features/runtime-workspace/runtime-workspace-target';
import { useRuntimeWorkspaceSelection } from '@/features/runtime-workspace/useRuntimeWorkspaceSelection';
import { GenUiActionBridge } from '@/features/genui/GenUiActionBridge';
import { projectGenUiCanvases } from '@/features/genui/projectGenUiCanvases';
import {
  addConversationSelection, removeConversationSelection,
  type ConversationSelectionAddResult, type ConversationSelectionAttachment, type ConversationSelectionInput,
} from '@/features/prompt-contexts/conversationSelectionContext';
import {
  addCodeComment, clearCodeCommentsFromComposer, codeCommentKey, mergeRestoredCodeComments, parsePromptContexts,
  removeCodeComment, serializePromptContexts, setCodeCommentInComposer, updateCodeComment,
  type CodeCommentAttachment, type CodeCommentDraftInput, type CodeCommentMutationResult,
} from '@/features/prompt-contexts/codeCommentContext';
import { CodeCommentWorkspaceContext } from '@/features/prompt-contexts/codeCommentBridge';
import {
  addWebElementContext, removeWebElementContext, webElementKey, type WebElementAttachment,
} from '@/features/prompt-contexts/webElementContext';
import {
  WebElementPickerBridgeContext, type WebElementPickerBridgeValue,
} from '@/features/web-element-picker/pickerComposerBridge';

const EMPTY_CONVERSATION_SELECTIONS: ConversationSelectionAttachment[] = [];
const EMPTY_CODE_COMMENTS: CodeCommentAttachment[] = [];
const EMPTY_WEB_ELEMENTS: WebElementAttachment[] = [];

function isPromptContextBudgetMessage(message?: string): boolean {
  return Boolean(message && (message.startsWith('代码评论和对话引用')
    || message.startsWith('对话引用、代码评论和网页元素')));
}

/**
 * T-20261211-109：检查器不是首屏阅读消息的必需内容，打开时才开始下载；
 * 关闭不会触发 import，再次打开复用浏览器缓存。待回答 dock 体积小且可能在
 * 首屏直接需要，保持同步，避免为首屏增加额外异步等待。
 */
const RuntimeWorkspace = lazy(() => import('@/features/runtime-workspace/RuntimeWorkspace')
  .then((module) => ({ default: module.RuntimeWorkspace })));

/**
 * T-20261216-257：对话流与 HITL 回答面板按需装载，聊天路由静态闭包不携带
 * 会话渲染树（工具内联详情/虚拟列表）与 HITL 面板；壳、输入框与检查器入口保持立即渲染。
 * Suspense 占位只展示可读状态，不改变发送/停止/回放/虚拟化行为。
 */
const ConversationStream = lazy(() => import('@/features/conversation/ConversationStream')
  .then((module) => ({ default: module.ConversationStream })));
const UserInputDock = lazy(() => import('@/features/conversation/UserInputDock')
  .then((module) => ({ default: module.UserInputDock })));

function runStatusLabel(status?: string): string {
  if (status === 'CONNECTING' || status === 'RUNNING') return '运行中';
  if (status === 'COMPLETED') return '已完成';
  if (status === 'FAILED') return '已失败';
  if (status === 'CANCELLED') return '已取消';
  if (status === 'WAITING_USER_INPUT') return '等待你回答';
  return '状态未知';
}

/**
 * T-20261214-181/185 R1：待启动气泡只展示用户可见正文与上下文数量。
 * `run.task` 可能带 `# userselect:` / `# Code comments:` 协议尾块；解析后正文为空但仍有上下文时，
 * 用数量占位，既不让气泡空白数秒，也不把协议原文渲染到主对话。
 */
function pendingRunDisplayTask(task: string): string {
  const { visibleContent, conversationSelections, codeCommentAttachments, webElementAttachments } = parsePromptContexts(task);
  const visible = visibleContent.trim();
  if (visible) return visible;
  const counts: string[] = [];
  if (conversationSelections.length > 0) counts.push(`引用 ${conversationSelections.length} 段对话`);
  if (codeCommentAttachments.length > 0) counts.push(`${codeCommentAttachments.length} 条代码评论`);
  if (webElementAttachments.length > 0) counts.push(`${webElementAttachments.length} 个网页元素`);
  return counts.join(' · ');
}

/**
 * T-20261215-221 D6：编辑恢复由“编辑并重跑”按钮触发，TaskComposer 的 composer focus
 * 守卫会把仍聚焦的触发按钮视为用户已移焦而拒绝抢焦点；恢复后明确把焦点放回 #task-input。
 */
function focusComposerAfterRestore(): void {
  const input = document.getElementById('task-input');
  if (input instanceof HTMLTextAreaElement && !input.disabled) {
    input.focus({ preventScroll: true });
    return;
  }
  requestComposerFocus();
}

/** 桌面 ≥901 停靠列；≤900 继续全屏 sheet。 */
function useDockedHost(): boolean {
  const [docked, setDocked] = useState(() => typeof window !== 'undefined'
    && Boolean(window.matchMedia?.('(min-width: 901px)').matches));
  useEffect(() => {
    if (!window.matchMedia) return;
    const query = window.matchMedia('(min-width: 901px)');
    const update = () => setDocked(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return docked;
}

/** P2-2：URL 会话未对齐 reducer 时先按 LOADING 处理，避免旧会话快照闪入新 URL。 */
export function alignedSessionViewState(
  activeSessionId: string,
  routeSessionId: string,
  state: 'IDLE' | 'LOADING' | 'READY' | 'NOT_FOUND' | 'ERROR',
) {
  return activeSessionId === routeSessionId ? state : 'LOADING' as const;
}

function isCancelUnrecoverable(error: unknown): boolean {
  const base = toAppError(error);
  return base.status === 409 || base.status === 404
    || base.code === 'RUN_NOT_CANCELLABLE' || base.code === 'NOT_FOUND';
}

/**
 * T-20261212-137/148：替代/回退失败不能只弹通用错误。
 * 409 已替代/非尾部/未终态需要刷新；422 缺内容留在编辑态；网络失败保留输入与模式。
 */
export function describeSupersedeFailure(error: unknown): SupersedeFailureInfo {
  const base = toAppError(error);
  if (base.code === 'RUN_ALREADY_SUPERSEDED') {
    return { message: '这一轮已被替代，已刷新会话。', refetch: true, keepEditMode: false };
  }
  if (base.code === 'SUPERSEDE_NOT_TAIL') {
    return { message: '只能编辑或重新生成最后一轮，已刷新会话；输入已保留。', refetch: true, keepEditMode: false };
  }
  if (base.code === 'SUPERSEDE_RUN_NOT_TERMINAL') {
    return { message: '这一轮还在运行，请等待结束后再操作。', refetch: true, keepEditMode: false };
  }
  if (base.code === 'SUPERSEDE_MESSAGE_REQUIRED' || base.status === 422) {
    return { message: '请补充要发送的内容后再重试。', refetch: false, keepEditMode: true };
  }
  if (base.status === 409) {
    return { message: '这一轮状态已变化，已刷新会话；输入已保留。', refetch: true, keepEditMode: false };
  }
  if (base.status === 404) {
    return { message: '轮次或会话不存在，已刷新会话。', refetch: true, keepEditMode: false };
  }
  if (base.status === 403) {
    return { message: '当前会话只读，无法修改这一轮。', refetch: false, keepEditMode: false };
  }
  if (base.status === 0 || base.code === 'NETWORK_ERROR') {
    return { message: '网络不可用，输入与模式已保留，请重试。', refetch: false, keepEditMode: true };
  }
  return { message: base.message || '操作失败，请稍后重试。', refetch: false, keepEditMode: true };
}

/**
 * T-08b §12.1.5：停止失败必须区分“网络失败/请求已发送未确认/Run 已结束/409”，
 * 给出可执行下一步；不得在请求未发出时显示“已停止”。
 */
function presentCancelError(error: unknown, runStatus?: string): ErrorPresentation {
  const base = toAppError(error);
  const mapped = mapErrorPresentation(new AppError({
    status: base.status, code: base.code, message: base.message,
    retryable: base.retryable, action: base.action, traceId: base.traceId,
  }));
  const statusText = `本地状态：${runStatusLabel(runStatus)}。`;
  let title = '停止请求失败';
  let message = base.message || '停止请求没有完成，请稍后重试。';
  let actionLabel = '重试停止';
  if (base.status === 409 || base.code === 'RUN_NOT_CANCELLABLE') {
    title = '运行已经结束';
    message = '该运行已经结束，无需停止。服务端已不接受停止请求；请刷新状态查看结果。';
    actionLabel = '刷新状态';
  } else if (base.status === 404 || base.code === 'NOT_FOUND') {
    title = '运行不存在';
    message = '运行不存在或已被删除。';
    actionLabel = '刷新状态';
  } else if (base.status === 0 || base.code === 'NETWORK_ERROR') {
    title = '停止请求未确认';
    message = '网络不可用或连接中断，无法确认停止请求是否送达；运行可能仍在继续。';
  } else if (base.status >= 500) {
    title = '停止请求失败';
    message = '服务端暂时不可用，停止请求没有完成；运行可能仍在继续。';
  }
  return {
    ...mapped,
    kind: 'inline',
    title,
    message: `${message}${statusText}`,
    actionLabel,
    actionHref: undefined,
    details: mapped.details,
  };
}

/** T-18 §4.4：重连/回退文案必须进入主界面可见状态区，终态/HITL/IDLE 不残留。 */
export function ConnectionStatusNotice({ streamState }: { streamState: RuntimeConsoleState['streamState'] }) {
  if (streamState !== 'RECONNECTING' && streamState !== 'REPLAY_FALLBACK') return null;
  return <div className="wb-connection-notice" role="status" aria-live="polite" data-testid="connection-notice">
    {streamState === 'RECONNECTING' ? RECONNECTING_COPY : REPLAY_FALLBACK_COPY}
  </div>;
}

/** 非正常 Run 的浮层状态：共用关闭按钮，避免空白页或假控件。 */
function InspectorStateShell({ children, onClose }: { children: ReactNode; onClose(): void }) {
  return <div className="wb-inspector-state">
    <IconButton className="wb-inspector-close" size="sm" label="关闭运行详情" onClick={onClose}><X size={18} aria-hidden="true" /></IconButton>
    {children}
  </div>;
}

/**
 * T-20261216-250：检查器冷加载时先渲染 Suspense fallback（关闭按钮获焦），
 * 懒加载 RuntimeWorkspace 解析后 fallback 被替换卸载，浏览器会把焦点落回 body。
 * RuntimeWorkspace 挂载提交后若焦点已丢失（body/null/已断开节点），在检查器面板内
 * 接管到关闭按钮（无则首个可聚焦控件/面板）；不抢 composer、HITL dock 或已聚焦目标。
 */
function InspectorColdFocusHandoff({ panelRef, autoFocusSuppressedRef }: {
  panelRef: { current: HTMLElement | null };
  autoFocusSuppressedRef: { current: boolean };
}) {
  useLayoutEffect(() => {
    if (autoFocusSuppressedRef.current) return;
    const active = document.activeElement;
    const focusLost = !(active instanceof HTMLElement)
      || active === document.body
      || active === document.documentElement
      || !active.isConnected;
    if (!focusLost) return;
    const panel = panelRef.current;
    if (!panel || !panel.isConnected) return;
    const target = panel.querySelector<HTMLElement>('button[aria-label="关闭运行详情"]')
      ?? panel.querySelector<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), '
        + 'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )
      ?? panel;
    target.focus({ preventScroll: true });
  }, [autoFocusSuppressedRef, panelRef]);
  return null;
}

/** 会话页：对话、输入框与按需检查器；URL 决定会话、Run 与面板。 */
export function ChatPage() {
  const { sessionId = '', runId: runIdPath } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { state, sessions, sessionSummaries, activeEvents, startRun, selectSession, selectRun, resolveRun,
    loadReplay, desktopControls, completeDesktopControl, runsHasMore, runsLoadingEarlier, loadEarlierRuns,
    sessionViewState: providerSessionViewState,
    cancelRun, cancellingRunIds, unstoppableRunIds, cancelErrors,
    userInputsByRequestId, userInputQueryByRunId, answeringRequestIds, answerErrorsByRequestId, lastAnsweredRequestId,
    refreshUserInputs, answerUserInput, resumeAnsweredUserInput } = useRuntimeConsole();
  // P2-2：URL 已切到新会话但 reducer 仍指向旧会话时，先显示加载态，不渲染旧 Run 的“进行中”快照。
  const sessionViewState = alignedSessionViewState(state.activeSessionId, sessionId, providerSessionViewState);
  const inspector = useWorkspaceContext();
  const composer = useComposerContext();
  // T-20261210-86：运行中指导只走 RunStream 现有注入代理，不新增运行状态。
  // T-20261212-148：回退也只走 RunStream 代理，成功后由本页重拉历史并回填草稿。
  const { injectRun, revertRun, reconnectingRunIds, turnHydration, sessionTurnSummaryState, sessionSummaryTitle,
    hydrateTurn } = useRunStreamContext();
  const dockedHost = useDockedHost();
  // T-20261214-203：首页续接进入的一次性意图。用 ref 保留到 READY 再消费，
  // StrictMode 的挂载→清理→再挂载不会让意图丢失；module 标志在首次挂载后清除。
  const continuationEntry = useRef(peekContinuationEntry());
  const continuationFocusApplied = useRef(false);
  const continuationSessionRef = useRef(sessionId);
  useEffect(() => {
    clearContinuationEntry();
  }, []);
  // 同一 ChatPage 实例切到其它会话时，上一会话的续接进入意图不再生效。
  useEffect(() => {
    if (continuationSessionRef.current === sessionId) return;
    continuationSessionRef.current = sessionId;
    continuationEntry.current = null;
    continuationFocusApplied.current = true;
  }, [sessionId]);
  const bindComposerSession = composer.bindSession;
  // 每会话草稿键：A/B 切换互不串稿；删除/归档后由下面 effect 清理。
  const draftKey = chatDraftKey(sessionId);
  const forgetComposerDraft = composer.forgetSessionDraft;
  // T-20261214-181：对话引用按会话隔离；发送成功后清空，切会话不串。
  const [selectionsBySession, setSelectionsBySession] = useState<Record<string, ConversationSelectionAttachment[]>>({});
  const selectionsBySessionRef = useRef(selectionsBySession);
  const conversationSelections = selectionsBySession[sessionId] ?? EMPTY_CONVERSATION_SELECTIONS;
  const setSessionConversationSelections = useCallback((targetSessionId: string, next: ConversationSelectionAttachment[]) => {
    selectionsBySessionRef.current = { ...selectionsBySessionRef.current, [targetSessionId]: next };
    setSelectionsBySession(selectionsBySessionRef.current);
  }, []);
  // T-20261214-185：代码评论/注释按会话隔离；发送成功后 chips 清空（inComposer=false），注释保留。
  const [codeCommentsBySession, setCodeCommentsBySession] = useState<Record<string, CodeCommentAttachment[]>>({});
  const codeCommentsBySessionRef = useRef(codeCommentsBySession);
  const codeComments = codeCommentsBySession[sessionId] ?? EMPTY_CODE_COMMENTS;
  const composerCodeComments = useMemo(
    () => codeComments.filter((comment) => comment.inComposer !== false),
    [codeComments],
  );
  const [contextBudgetNotice, setContextBudgetNotice] = useState<string>();
  // T-20261214-198：网页元素 chips 与发送前上下文；只在内存，按会话隔离，不写 storage。
  const [webElementsBySession, setWebElementsBySession] = useState<Record<string, WebElementAttachment[]>>({});
  const webElementsBySessionRef = useRef(webElementsBySession);
  const webElements = webElementsBySession[sessionId] ?? EMPTY_WEB_ELEMENTS;
  const restoredCodeCommentTasksRef = useRef<Map<string, { task: string; attachments: CodeCommentAttachment[] }>>(new Map());
  const setSessionCodeComments = useCallback((targetSessionId: string, next: CodeCommentAttachment[]) => {
    codeCommentsBySessionRef.current = { ...codeCommentsBySessionRef.current, [targetSessionId]: next };
    setCodeCommentsBySession(codeCommentsBySessionRef.current);
  }, []);
  const setSessionWebElements = useCallback((targetSessionId: string, next: WebElementAttachment[]) => {
    webElementsBySessionRef.current = { ...webElementsBySessionRef.current, [targetSessionId]: next };
    setWebElementsBySession(webElementsBySessionRef.current);
  }, []);
  const webElementBudgetForSession = useCallback((targetSessionId: string) => {
    const currentSelections = selectionsBySessionRef.current[targetSessionId] ?? EMPTY_CONVERSATION_SELECTIONS;
    const currentComments = (codeCommentsBySessionRef.current[targetSessionId] ?? EMPTY_CODE_COMMENTS)
      .filter((comment) => comment.inComposer !== false);
    return {
      currentSelections,
      currentComments,
      budget: {
        otherContextCount: currentSelections.length + currentComments.length,
        measureSerializedLength: (next: readonly WebElementAttachment[]) =>
          serializePromptContexts('', currentSelections, currentComments, next).length,
      },
    };
  }, []);
  const handleEvaluateWebElement = useCallback((payload: unknown) => {
    const current = webElementsBySessionRef.current[sessionId] ?? EMPTY_WEB_ELEMENTS;
    return addWebElementContext(current, payload, webElementBudgetForSession(sessionId).budget);
  }, [sessionId, webElementBudgetForSession]);
  const handleAddWebElement = useCallback((payload: unknown) => {
    const current = webElementsBySessionRef.current[sessionId] ?? EMPTY_WEB_ELEMENTS;
    const result = addWebElementContext(current, payload, webElementBudgetForSession(sessionId).budget);
    if (result.ok && !result.duplicate && result.attachment) {
      setSessionWebElements(sessionId, [...current, result.attachment]);
      setContextBudgetNotice(undefined);
    }
    return result;
  }, [sessionId, setSessionWebElements, webElementBudgetForSession]);
  const handleRemoveWebElement = useCallback((id: string) => {
    const current = webElementsBySessionRef.current[sessionId] ?? EMPTY_WEB_ELEMENTS;
    setSessionWebElements(sessionId, removeWebElementContext(current, id));
    setContextBudgetNotice(undefined);
  }, [sessionId, setSessionWebElements]);
  const handleClearWebElements = useCallback(() => {
    setSessionWebElements(sessionId, EMPTY_WEB_ELEMENTS);
    setContextBudgetNotice(undefined);
  }, [sessionId, setSessionWebElements]);
  const restoreWebElementsForComposer = useCallback((targetSessionId: string, parsed: readonly WebElementAttachment[]) => {
    if (parsed.length === 0) return;
    const current = webElementsBySessionRef.current[targetSessionId] ?? EMPTY_WEB_ELEMENTS;
    const next = [...current];
    for (const attachment of parsed) {
      const key = webElementKey(attachment);
      if (next.some((item) => webElementKey(item) === key)) continue;
      next.push({
        ...attachment,
        id: `restored-web-${attachment.id}`,
        inComposer: true,
        sourceFrameLabel: attachment.sourceFrameLabel ?? '主页面',
      });
    }
    setSessionWebElements(targetSessionId, next);
  }, [setSessionWebElements]);
  useEffect(() => { setContextBudgetNotice(undefined); }, [sessionId]);
  const handleQuoteConversationSelection = useCallback((input: ConversationSelectionInput): ConversationSelectionAddResult => {
    const current = selectionsBySessionRef.current[sessionId] ?? EMPTY_CONVERSATION_SELECTIONS;
    const currentComments = codeCommentsBySessionRef.current[sessionId] ?? EMPTY_CODE_COMMENTS;
    const currentWebElements = webElementsBySessionRef.current[sessionId] ?? EMPTY_WEB_ELEMENTS;
    const inComposer = currentComments.filter((comment) => comment.inComposer !== false);
    const result = addConversationSelection(current, input, {
      otherContextCount: inComposer.length,
      webElements: currentWebElements,
      measureSerializedLength: (next) => serializePromptContexts('', next, inComposer, currentWebElements).length,
    });
    if (result.ok && !result.duplicate && result.attachment) {
      setSessionConversationSelections(sessionId, [...current, result.attachment]);
      setContextBudgetNotice(undefined);
    } else if (!result.ok && isPromptContextBudgetMessage(result.message)) {
      setContextBudgetNotice(result.message);
    }
    return result;
  }, [sessionId, setSessionConversationSelections]);
  const handleRemoveConversationSelection = useCallback((id: string) => {
    const current = selectionsBySessionRef.current[sessionId] ?? EMPTY_CONVERSATION_SELECTIONS;
    setSessionConversationSelections(sessionId, removeConversationSelection(current, id));
    setContextBudgetNotice(undefined);
  }, [sessionId, setSessionConversationSelections]);
  const handleClearConversationSelections = useCallback(() => {
    setSessionConversationSelections(sessionId, EMPTY_CONVERSATION_SELECTIONS);
  }, [sessionId, setSessionConversationSelections]);
  const handleAddCodeComment = useCallback((input: CodeCommentDraftInput): CodeCommentMutationResult => {
    const currentComments = codeCommentsBySessionRef.current[sessionId] ?? EMPTY_CODE_COMMENTS;
    const selections = selectionsBySessionRef.current[sessionId] ?? EMPTY_CONVERSATION_SELECTIONS;
    const currentWebElements = webElementsBySessionRef.current[sessionId] ?? EMPTY_WEB_ELEMENTS;
    const result = addCodeComment(currentComments, selections, input, { webElements: currentWebElements });
    if (result.ok && result.attachment) {
      setSessionCodeComments(sessionId, [...currentComments, result.attachment]);
      setContextBudgetNotice(result.message);
    } else if (result.message) {
      setContextBudgetNotice(result.message);
    }
    return result;
  }, [sessionId, setSessionCodeComments]);
  const handleUpdateCodeComment = useCallback((id: string, comment: string): CodeCommentMutationResult => {
    const currentComments = codeCommentsBySessionRef.current[sessionId] ?? EMPTY_CODE_COMMENTS;
    const selections = selectionsBySessionRef.current[sessionId] ?? EMPTY_CONVERSATION_SELECTIONS;
    const currentWebElements = webElementsBySessionRef.current[sessionId] ?? EMPTY_WEB_ELEMENTS;
    const result = updateCodeComment(currentComments, selections, id, comment, { webElements: currentWebElements });
    if (result.ok && result.attachment) {
      setSessionCodeComments(sessionId, currentComments.map((item) => item.id === id ? result.attachment! : item));
      setContextBudgetNotice(undefined);
    } else if (isPromptContextBudgetMessage(result.message)) {
      setContextBudgetNotice(result.message);
    }
    return result;
  }, [sessionId, setSessionCodeComments]);
  const handleRemoveCodeComment = useCallback((id: string) => {
    const currentComments = codeCommentsBySessionRef.current[sessionId] ?? EMPTY_CODE_COMMENTS;
    setSessionCodeComments(sessionId, removeCodeComment(currentComments, id));
    setContextBudgetNotice(undefined);
  }, [sessionId, setSessionCodeComments]);
  const handleSetCodeCommentInComposer = useCallback((id: string, inComposer: boolean): CodeCommentMutationResult => {
    const currentComments = codeCommentsBySessionRef.current[sessionId] ?? EMPTY_CODE_COMMENTS;
    const selections = selectionsBySessionRef.current[sessionId] ?? EMPTY_CONVERSATION_SELECTIONS;
    const currentWebElements = webElementsBySessionRef.current[sessionId] ?? EMPTY_WEB_ELEMENTS;
    const result = setCodeCommentInComposer(currentComments, selections, id, inComposer, {
      webElements: currentWebElements,
    });
    if (result.ok && result.attachment) {
      setSessionCodeComments(sessionId, currentComments.map((item) => item.id === id ? result.attachment! : item));
      setContextBudgetNotice(undefined);
    } else if (result.message) {
      setContextBudgetNotice(result.message);
    }
    return result;
  }, [sessionId, setSessionCodeComments]);
  /** 输入框 chip 移除：注释保留在代码区，inComposer 置 false（显示“加入输入框”）。 */
  const handleRemoveCodeCommentFromComposer = useCallback((id: string) => {
    handleSetCodeCommentInComposer(id, false);
  }, [handleSetCodeCommentInComposer]);
  const handleClearCodeCommentsFromComposer = useCallback(() => {
    const currentComments = codeCommentsBySessionRef.current[sessionId] ?? EMPTY_CODE_COMMENTS;
    setSessionCodeComments(sessionId, clearCodeCommentsFromComposer(currentComments));
    setContextBudgetNotice(undefined);
  }, [sessionId, setSessionCodeComments]);
  const restoreCodeCommentsForComposer = useCallback((targetSessionId: string, parsed: readonly CodeCommentAttachment[]) => {
    if (parsed.length === 0) return;
    const currentComments = codeCommentsBySessionRef.current[targetSessionId] ?? EMPTY_CODE_COMMENTS;
    const next = [...currentComments];
    for (const [index, attachment] of parsed.entries()) {
      const key = codeCommentKey(attachment);
      const existingIndex = next.findIndex((item) => codeCommentKey(item) === key);
      if (existingIndex >= 0) {
        next[existingIndex] = { ...next[existingIndex], inComposer: true };
      } else {
        next.push({ ...attachment, id: `restored-composer-${attachment.id}-${index}`, inComposer: true });
      }
    }
    setSessionCodeComments(targetSessionId, next);
  }, [setSessionCodeComments]);
  // 点击发送到首个 RUN_CREATED 之间的本地待启动反馈；不写入 Runtime Event。
  const [pending, setPending] = useState<PendingRunState & { runId?: string }>();
  const [suggestedTask, setSuggestedTask] = useState('');
  const [runLookup, setRunLookup] = useState<RunResolution | 'LOADING' | 'IDLE'>('IDLE');
  const [runLookupAttempt, setRunLookupAttempt] = useState(0);
  const [cancelNote, setCancelNote] = useState<string>();
  // T-20261212-148：编辑并重跑模式、重新生成 loading 与就地提示。
  const [editSupersede, setEditSupersede] = useState<{ mode: 'EDIT'; runId: string }>();
  const [regeneratingRunId, setRegeneratingRunId] = useState<string>();
  // R1：回退请求在途；并入 supersede.busy，防止另一轮同时确认回退。
  const [revertingRunId, setRevertingRunId] = useState<string>();
  const [supersedeNotice, setSupersedeNotice] = useState<{ tone: 'info' | 'warning' | 'error'; text: string }>();
  const runLookupKey = useRef('');
  const conversationRef = useRef<HTMLDivElement>(null);
  // 长会话虚拟化需要真实滚动容器；ref 回调同时更新 ref 与 state，首帧后即可窗口化。
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null);
  const bindConversationNode = useCallback((node: HTMLDivElement | null) => {
    conversationRef.current = node;
    setScrollElement(node);
  }, []);
  // 逐轮导航点选：token 递增确保重复点选同一轮也会重新滚动。
  const turnJumpToken = useRef(0);
  const [turnJump, setTurnJump] = useState<TurnJumpRequest | null>(null);
  // T-156 R1：live 参数草稿只在本地打开 process host，不写 URL（刷新后不存在草稿）。
  const [draftInspectorOpen, setDraftInspectorOpen] = useState(false);
  const inspectorTriggerRef = useRef<HTMLButtonElement>(null);
  // 唯一 host 由工具行/入口打开时，关闭后焦点回到实际触发行。
  const hostTriggerRef = useRef<HTMLElement | null>(null);
  // 回答成功后会拉起运行详情；仅这次自动打开抑制 Dialog 的初始 auto-focus，避免抢占输入框。
  const suppressInspectorAutoFocusUntil = useRef(0);
  // 本次检查器打开是否走了“自动打开、焦点留在 composer”的抑制路径；冷加载焦点移交据此让路。
  const inspectorAutoFocusSuppressed = useRef(false);
  // 检查器面板节点，供懒加载完成后的焦点移交在面板内查找目标。
  const inspectorPanelRef = useRef<HTMLDivElement>(null);
  // 停靠检查器分隔线焦点在手柄上时，关闭/退出停靠态后归还到检查器触发按钮。
  const inspectorHandleFocusedRef = useRef(false);
  // 自动打开的检查器关闭时焦点回到 composer（用户主动打开仍回到原触发处）。
  const inspectorAutoOpened = useRef(false);
  // T-20261214-176：用户显式停止后，等 Run 进入终态再把焦点还给输入框，停止中不抢。
  const pendingStopFocusRunId = useRef('');
  const cancelNoticeRef = useRef<HTMLDivElement>(null);
  // 浮层打开时记录主对话滚动位置；关闭后原样恢复，不跳回顶部。
  const inspectorScrollState = useRef<{ sessionId: string; top: number } | undefined>(undefined);
  const wasInspectorOpen = useRef(false);
  const earlierScrollAnchor = useRef<{ sessionId: string; height: number; top: number } | null>(null);
  // T-20261212-148：回退后最后可见轮会变成历史终态；跳过这一次“定位到最后结论”的自动跳转，
  // 避免它把刚交还输入框的焦点移到轮锚点。用户主动点选逐轮导航不受影响。
  const suppressAutoRunFocus = useRef(false);
  // T-11：delta 只更新草稿、不新增事件；把草稿文本长度纳入 changeKey 才能跟随增长。
  const liveDraftVersion = Object.values(state.llmDraftsByInvocationId ?? {})
    .reduce((sum, draft) => sum + draft.content.length + draft.reasoning.length, 0);
  const { onScroll, hasUnreadOutput, returnToLatest, suppressAutoFollow } = useFollowLatestOutput(
    conversationRef,
    `${state.activeSessionId}:${state.selectedRunId ?? ''}:${activeEvents.length}:${liveDraftVersion}:${state.streamState}`,
    state.activeSessionId,
  );
  const sessionRunIds = useMemo(() => state.runIdsBySession[state.activeSessionId] ?? [], [state.activeSessionId, state.runIdsBySession]);
  // 逐轮导航与虚拟化消费同一轮模型；流式 delta 只改 Run 内部，不改变轮数组身份。
  // 顺序必须与画面一致：RUN_CREATED 前插、历史快照后插，id 数组顺序不可直接展示。
  const turnRuns = useMemo(
    () => selectSessionRuns({
      activeSessionId: state.activeSessionId,
      runIdsBySession: state.runIdsBySession,
      runsById: state.runsById,
    }),
    [state.activeSessionId, state.runIdsBySession, state.runsById],
  );
  // 检查器/列表按 startedAt 升序展示：最后一项是最新 Run；不能被 live 前插/历史后插顺序误导。
  const orderedSessionRunIds = useMemo(() => {
    const order = new Map(turnRuns.map((run, index) => [run.runId, index]));
    return [...sessionRunIds].sort((left, right) => {
      const leftOrder = order.get(left);
      const rightOrder = order.get(right);
      if (leftOrder !== undefined && rightOrder !== undefined) return leftOrder - rightOrder;
      return (state.runsById[left]?.startedAt ?? '').localeCompare(state.runsById[right]?.startedAt ?? '');
    });
  }, [sessionRunIds, state.runsById, turnRuns]);
  // T-09：会话内问题投影只读消费 Runtime Event 与查询结果，不读取后端表。
  // 轮模型、导航、检查器和 Dock 共用这一份快照，避免同一问题在不同区域显示成相反状态。
  const userInputSnapshots = useMemo(() => deriveSessionUserInputs(sessionRunIds, state.runsById, state.eventsByRunId,
    userInputsByRequestId, userInputQueryByRunId, answerErrorsByRequestId, answeringRequestIds, state.activeSessionId),
  [answerErrorsByRequestId, answeringRequestIds, sessionRunIds, state.activeSessionId, state.eventsByRunId, state.runsById,
    userInputQueryByRunId, userInputsByRequestId]);
  const userInputStatusByRunId = useMemo<Record<string, UserInputStatus>>(() => {
    const statuses: Record<string, UserInputStatus> = {};
    Object.entries(userInputSnapshots).forEach(([runId, snapshot]) => { statuses[runId] = snapshot.status; });
    return statuses;
  }, [userInputSnapshots]);
  /** 当前会话最近一条仍在执行（CONNECTING/RUNNING）的 Run，用于停止入口。 */
  const activeRunId = useMemo(() => {
    for (let index = turnRuns.length - 1; index >= 0; index -= 1) {
      const run = turnRuns[index];
      // 回放中仍为 RUNNING 的 Run 可能在服务端继续执行；保留停止入口，由服务端 409/终态判定。
      // 已被服务端判定不可停止（409/404）的 Run 不再算活跃，避免把会话锁成只读。
      if (!unstoppableRunIds.has(run.runId) && (run.status === 'CONNECTING' || run.status === 'RUNNING')) return run.runId;
    }
    return undefined;
  }, [turnRuns, unstoppableRunIds]);
  // RUN_CREATED 到达后由真实 Run 接管，本地 pending 不再参与渲染，避免重复用户气泡。
  const pendingRun = pending && !(pending.runId && state.runsById[pending.runId])
    ? { task: pending.task, stage: pending.stage, attachments: pending.attachments }
    : undefined;
  useEffect(() => {
    if (pending?.runId && state.runsById[pending.runId]) setPending(undefined);
  }, [pending, state.runsById]);
  useEffect(() => { setPending(undefined); }, [sessionId]);
  // 切会话不得把 A 会话的编辑模式/提示带到 B 会话。
  useEffect(() => {
    setEditSupersede(undefined);
    setRegeneratingRunId(undefined);
    setSupersedeNotice(undefined);
  }, [sessionId]);
  /**
   * T-20261214-185 P2-1：刷新/回放/切会话后从会话内 run.task 恢复代码区注释。
   * 必须与画面同源：turnRuns 由 selectSessionRuns 生成（startedAt 升序、跳过
   * isSuperseded），保证 mergeRestoredCodeComments 的“后者最新”契约成立，
   * 也避免被 EDIT/回退替代的旧 Run 把已删除评论复活。
   */
  useEffect(() => {
    const currentComments = codeCommentsBySessionRef.current[sessionId] ?? EMPTY_CODE_COMMENTS;
    const runTasks: { runId: string; attachments: readonly CodeCommentAttachment[]; changed: boolean }[] = [];
    let hasChangedTask = false;
    for (const run of turnRuns) {
      const task = run.task;
      if (!task) continue;
      let entry = restoredCodeCommentTasksRef.current.get(run.runId);
      let changed = false;
      if (!entry || entry.task !== task) {
        entry = { task, attachments: parsePromptContexts(task).codeCommentAttachments };
        restoredCodeCommentTasksRef.current.set(run.runId, entry);
        changed = true;
        hasChangedTask = true;
      }
      runTasks.push({ runId: run.runId, attachments: entry.attachments, changed });
    }
    if (runTasks.length === 0 || !hasChangedTask) return;
    const next = mergeRestoredCodeComments(currentComments, runTasks);
    const changed = next.length !== currentComments.length || next.some((comment, index) => {
      const previous = currentComments[index];
      return !previous || previous.id !== comment.id || previous.comment !== comment.comment
        || previous.inComposer !== comment.inComposer;
    });
    if (changed) setSessionCodeComments(sessionId, next);
  }, [sessionId, setSessionCodeComments, turnRuns]);
  // T-154：导航/回合共享同一份水合状态；事件数只在 ready 时交给轮模型。
  const turnEventCountByRunId = useMemo(() => Object.fromEntries(turnRuns.map((run) => [
    run.runId, (state.eventsByRunId[run.runId] ?? []).length,
  ])), [turnRuns, state.eventsByRunId]);
  const conversationTurns = useMemo(
    () => buildConversationTurns(turnRuns, pendingRun?.task, new Date(), {
      hydrationByRunId: turnHydration,
      reconnectingRunIds,
      eventCountByRunId: turnEventCountByRunId,
      userInputStatusByRunId,
    }),
    [pendingRun?.task, reconnectingRunIds, turnEventCountByRunId, turnHydration, turnRuns, userInputStatusByRunId],
  );
  // S2b：Composer 只消费实测上下文；活跃 Run 优先，否则取会话最新 Run。
  // 旧回放缺少字段时隐藏；仍在运行的 Run 尚无实测时显示“等待用量”。
  // P3：Run 已结束且无实测时隐藏等待态，终态不再常驻“等待用量/等待汇总”。
  const contextUsageRunId = activeRunId ?? turnRuns.at(-1)?.runId;
  const contextUsageRun = contextUsageRunId ? state.runsById[contextUsageRunId] : undefined;
  const contextRunSettled = Boolean(contextUsageRun
    && contextUsageRun.status !== 'WAITING_USER_INPUT' && isTerminalStatus(contextUsageRun.status));
  const composerContextUsage = contextUsageRun?.contextUsage
    ?? (contextUsageRun && !contextUsageRun.isHistorical && !contextRunSettled ? null : undefined);
  const turnKeys = useMemo(() => conversationTurns.map((turn) => turn.key), [conversationTurns]);
  const activeTurnKey = useActiveTurnKey(conversationRef, turnKeys);
  // 逐轮导航点选：先确保目标回合已水合，再提交滚动定位；重复跳转命中缓存不重复请求。
  const jumpToTurn = useCallback((key: string) => {
    turnJumpToken.current += 1;
    const token = turnJumpToken.current;
    const isLatestTurn = conversationTurns.at(-1)?.key === key;
    if (isLatestTurn) {
      // 回到最新轮：恢复自动跟随并立即回到最新位置（不抑制后续流式输出）。
      returnToLatest();
    } else {
      // P1-3：点选旧轮时先同步声明导航意图，再等待水合；水合完成后的
      // changeKey（events/selectedRunId）不得触发自动贴底覆盖目标位置。
      suppressAutoFollow();
      conversationRef.current?.dispatchEvent(new Event(CONVERSATION_SCROLL_INTENT_EVENT));
    }
    const turn = conversationTurns.find((item) => item.key === key);
    if (!turn?.runId || (turn.hydration ?? 'ready') === 'ready') {
      setTurnJump({ key, token });
      return;
    }
    void hydrateTurn(turn.runId).then(() => {
      // 期间用户又点了别的轮：只让最后一次跳转生效。
      if (turnJumpToken.current === token) setTurnJump({ key, token });
    });
  }, [conversationTurns, hydrateTurn, returnToLatest, suppressAutoFollow]);

  // T-154：虚拟窗口内的旧回合按需水合；Provider 按 runId 去重/缓存。
  const handleTurnVisible = useCallback((key: string) => {
    const turn = conversationTurns.find((item) => item.key === key);
    if (turn?.runId && (turn.hydration ?? 'ready') !== 'ready') void hydrateTurn(turn.runId);
  }, [conversationTurns, hydrateTurn]);
  // T-154：摘要先到时先渲染骨架，不等旧详情全量响应；会话就绪后自然切换。
  const summarySkeletonReady = sessionTurnSummaryState === 'READY' && conversationTurns.length > 0
    && (sessionViewState === 'IDLE' || sessionViewState === 'LOADING');
  const displaySessionViewState = summarySkeletonReady ? 'READY' : sessionViewState;

  /**
   * T-20261214-203 P1-1 / T-20261214-207：首页终态续接进入后，焦点必须稳定回到 `#task-input`。
   * 不使用一次性 token（StrictMode 双挂载会消费后清理定时器），而是在 READY 且输入区
   * 已挂载后直接派发焦点事件；用户已主动移到其它控件时不抢。两帧 rAF 只等待提交与
   * 历史定位的同一批 effect，不是固定延时。
   * 只有回调真正执行（交付或确认用户已移焦）后才锁定 applied：StrictMode 清理或
   * `displaySessionViewState` 骨架就绪翻转取消 rAF 时，二次 setup 必须能重新调度并派发。
   */
  useEffect(() => {
    if (continuationEntry.current?.intent !== 'terminal') return;
    if (displaySessionViewState !== 'READY' || continuationFocusApplied.current) return;
    let frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(() => {
        if (continuationFocusApplied.current) return;
        if (continuationEntry.current?.intent !== 'terminal') return;
        const active = document.activeElement;
        if (active instanceof HTMLElement && active !== document.body
          && active.id !== 'task-input' && !active.closest('[data-user-input-dock]')) {
          continuationFocusApplied.current = true;
          return;
        }
        dispatchComposerFocusEvent();
        continuationFocusApplied.current = true;
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [displaySessionViewState]);

  const cancellingActiveRun = Boolean(activeRunId && cancellingRunIds.has(activeRunId));
  // 错误来源独立于停止入口：409/404 后入口消失，错误仍需可见，并保留对应 runId 供重试/刷新。
  const cancelFailure = useMemo(() => {
    if (activeRunId && cancelErrors[activeRunId]) return { runId: activeRunId, error: cancelErrors[activeRunId] };
    for (let index = sessionRunIds.length - 1; index >= 0; index -= 1) {
      const runId = sessionRunIds[index];
      if (unstoppableRunIds.has(runId) && cancelErrors[runId]) return { runId, error: cancelErrors[runId] };
    }
    return undefined;
  }, [activeRunId, cancelErrors, sessionRunIds, unstoppableRunIds]);
  const cancelErrorPresentation = cancelFailure
    ? presentCancelError(cancelFailure.error, state.runsById[cancelFailure.runId]?.status)
    : undefined;

  /**
   * T-20261214-176：停止被服务端确认、Run 进入终态后才把焦点还给输入框。
   * 停止请求在途时保持用户当前焦点（通常是停止按钮），不提前抢焦。
   */
  useEffect(() => {
    const runId = pendingStopFocusRunId.current;
    if (!runId) return;
    const status = state.runsById[runId]?.status;
    if (!status || !isTerminalStatus(status)) return;
    pendingStopFocusRunId.current = '';
    window.requestAnimationFrame(() => requestComposerFocus());
  }, [state.runsById]);

  /**
   * C2：从首页运行中续接进入后，焦点落在最新 Run 的状态节点；Run 自然完成时
   * 该节点可能因摘要键变化被卸载，焦点掉到 BODY。仅当“原状态节点已卸载且焦点
   * 确实丢在 BODY/无焦点”时把焦点还给 #task-input；用户已移到其它控件不抢焦。
   */
  const runStatusFocusRef = useRef<{ runId: string; element: HTMLElement } | null>(null);
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) {
        runStatusFocusRef.current = null;
        return;
      }
      const article = target.closest<HTMLElement>('[data-run-id]');
      const runId = article?.dataset.runId;
      if (!article || !runId) {
        runStatusFocusRef.current = null;
        return;
      }
      const isStatusNode = target === article
        || Boolean(target.closest('[data-run-summary], [role="status"]'));
      runStatusFocusRef.current = isStatusNode ? { runId, element: target } : null;
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, []);
  useEffect(() => {
    const record = runStatusFocusRef.current;
    if (!record) return;
    const status = state.runsById[record.runId]?.status;
    if (!status || !isTerminalStatus(status)) return;
    runStatusFocusRef.current = null;
    const active = document.activeElement;
    // 原状态节点仍持有焦点：没有丢焦，不动。
    if (active === record.element && record.element.isConnected) return;
    const focusLost = active === null || active === document.body || active === document.documentElement
      || !(active instanceof HTMLElement) || !active.isConnected;
    // 用户已把焦点移到其它可交互控件：不抢焦。
    if (!focusLost) return;
    // 节点仍在 DOM 且只是用户点了空白处：不是状态节点卸载导致，不抢焦。
    if (record.element.isConnected && active === document.body) return;
    window.requestAnimationFrame(() => {
      const current = document.activeElement;
      const stillLost = current === null || current === document.body || current === document.documentElement
        || !(current instanceof HTMLElement) || !current.isConnected;
      if (stillLost) requestComposerFocus();
    });
  }, [state.runsById]);

  /** 停止失败时把焦点送到可操作错误（重试/刷新按钮），避免按钮卸载后落到 BODY。 */
  useEffect(() => {
    if (!cancelFailure) return;
    const frame = window.requestAnimationFrame(() => {
      const target = cancelNoticeRef.current?.querySelector<HTMLElement>('button, a')
        ?? cancelNoticeRef.current;
      target?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [cancelFailure]);
  const operationsByRunId = useMemo(() => Object.fromEntries(sessionRunIds.map((runId) => [
    runId,
    projectRuntimeOperations(state.eventsByRunId[runId] ?? [], state.artifactsById),
  ])), [sessionRunIds, state.artifactsById, state.eventsByRunId]);
  const genUiCanvasesByRunId = useMemo(() => Object.fromEntries(sessionRunIds.map((runId) => [
    runId, projectGenUiCanvases(state.eventsByRunId[runId] ?? []),
  ])), [sessionRunIds, state.eventsByRunId]);
  const workspaceTargets = useMemo<RuntimeWorkspaceTarget[]>(() => {
    const targets: RuntimeWorkspaceTarget[] = [];
    const sessionRunIdSet = new Set(sessionRunIds);
    orderedSessionRunIds.forEach((runId) => {
      genUiCanvasesByRunId[runId]?.forEach((canvas) => targets.push({ kind: 'genui', runId, canvasId: canvas.id }));
      desktopControls.filter((control) => control.sourceRunId === runId).forEach((control) =>
        targets.push({ kind: 'desktop', runId, controlId: control.controlId }));
      operationsByRunId[runId]?.forEach((operation) => {
        targets.push({ kind: 'operation', runId, operationId: operation.operationId });
        operation.stages.forEach((stage) => targets.push({ kind: 'stage', runId, operationId: operation.operationId, stageId: stage.stageId }));
      });
      Object.values(state.artifactsById).filter((artifact) => artifact.runId === runId).forEach((artifact) => targets.push({ kind: 'artifact', runId, artifactId: artifact.artifactId }));
    });
    // T-156 R1：live-only 参数草稿只纳入当前会话；STARTED 清除后由 selection 自动回退正式工具操作。
    Object.values(state.toolArgsDraftsByToolCallId).forEach((draft) => {
      if (sessionRunIdSet.has(draft.runId)) targets.push({ kind: 'args-draft', runId: draft.runId, toolCallId: draft.toolCallId });
    });
    return targets;
  }, [operationsByRunId, genUiCanvasesByRunId, orderedSessionRunIds, sessionRunIds, state.artifactsById, desktopControls, state.toolArgsDraftsByToolCallId]);
  const latestSessionRun = turnRuns.at(-1);
  const latestSessionRunId = latestSessionRun?.runId;
  const latestSessionRunStatus = latestSessionRun?.status;
  const latestActivityTarget = useMemo<RuntimeWorkspaceTarget | undefined>(() => {
    if (!latestSessionRunId) return undefined;
    return latestOperationTarget(latestSessionRunId, operationsByRunId[latestSessionRunId] ?? [], latestSessionRunStatus);
  }, [latestSessionRunId, latestSessionRunStatus, operationsByRunId]);
  // P2-1：自动打开必须绑定当前 Run；sessionRunIds 的顺序不保证 live Run 在末尾。
  const activeRunOperationTarget = useMemo<RuntimeWorkspaceTarget | undefined>(() => {
    if (!activeRunId) return undefined;
    const operation = operationsByRunId[activeRunId]?.at(-1);
    return operation ? { kind: 'operation', runId: activeRunId, operationId: operation.operationId } : undefined;
  }, [activeRunId, operationsByRunId]);
  const latestArtifactTarget = useMemo<RuntimeWorkspaceTarget | undefined>(() => {
    if (!latestSessionRunId) return undefined;
    const events = state.eventsByRunId[latestSessionRunId] ?? [];
    for (let eventIndex = events.length - 1; eventIndex >= 0; eventIndex -= 1) {
      const event = events[eventIndex];
      if (event.eventType !== 'ARTIFACT_CREATED') continue;
      const artifactId = (event.payload as { artifactId?: string }).artifactId;
      if (artifactId && state.artifactsById[artifactId]) return { kind: 'artifact', runId: latestSessionRunId, artifactId };
    }
    return undefined;
  }, [latestSessionRunId, state.artifactsById, state.eventsByRunId]);
  const workspace = useRuntimeWorkspaceSelection(state.activeSessionId, workspaceTargets, latestActivityTarget, latestArtifactTarget);
  const lastAutoOpenedDesktop = useRef('');
  const lastAutoOpenedCanvas = useRef('');
  // A 自动打开一次：host 不可见、用户未手动关闭、同一 Run 未自动开过；关闭后保持关闭。
  const autoOpenedProcessRuns = useRef(new Set<string>());
  const manuallyClosedRun = useRef('');
  // 新 Run 自动打开时，首个操作还没入投影：等 activeRunId 对应的操作出现后再绑定 target。
  const autoOpenPendingRun = useRef<string | undefined>(undefined);
  // P1-2：记录检查器当前是否自动跟随某个 Run/目标；用户手动选择后停止跟随。
  const autoFollowRunId = useRef<string | undefined>(undefined);
  const autoFollowTargetKey = useRef<string | undefined>(undefined);
  const previousLatestSessionRunId = useRef<string | undefined>(undefined);
  // “全部产物”由用户主动清空 artifactId：URL 更新前跳过旧 artifactId 的重新选中帧。
  const clearedArtifactIntent = useRef<string | undefined>(undefined);

  const runIdForInspector = runIdPath ?? inspector.runParam;
  const panel = inspector.panel ?? (runIdForInspector ? 'process' : undefined);
  // 草稿 host 是本地 UI 状态：面板存在与否不依赖 URL，避免把 live-only 目标写进可刷新的地址。
  const inspectorOpen = Boolean(panel) || draftInspectorOpen;
  // T-20261213-167：工具行 aria-controls 只在检查器 host 挂载且停在过程面板时输出，
  // 避免 390 关闭移动检查器后仍指向已卸载的 tool-detail-*。
  const workspaceDetailMounted = inspectorOpen
    && (workspace.target?.kind === 'operation' || workspace.target?.kind === 'stage')
    && resolveWorkspaceView(workspace.target, panel, workspace.view) === 'process';
  const knownRun = runIdForInspector ? state.runsById[runIdForInspector] : undefined;
  const runInSession = Boolean(knownRun && knownRun.sessionId === sessionId);
  const runResolution: RunResolution | 'LOADING' = !runIdForInspector
    ? 'FOUND'
    : knownRun ? (runInSession ? 'FOUND' : 'MISSING')
      : runLookup === 'IDLE' ? 'LOADING' : runLookup;

  const activeSessionSummary = sessionSummaries[sessionId] ?? sessions.find((session) => session.sessionId === sessionId);
  const sessionArchived = activeSessionSummary?.archived === true;

  // 归档或会话已不存在（删除后深链/状态回传）时清掉该会话草稿，避免之后恢复出无主内容。
  useEffect(() => {
    if (!sessionId) return;
    if (sessionArchived || sessionViewState === 'NOT_FOUND') forgetComposerDraft(sessionId);
  }, [forgetComposerDraft, sessionArchived, sessionId, sessionViewState]);

  const activeUserInput = useMemo(() => selectActiveUserInput(sessionRunIds, state.runsById, userInputSnapshots, state.activeSessionId),
    [sessionRunIds, state.activeSessionId, state.runsById, userInputSnapshots]);
  const dockVisible = Boolean(activeUserInput && !sessionArchived);
  const cancellingUserInput = Boolean(activeUserInput && cancellingRunIds.has(activeUserInput.runId));
  const previousDock = useRef<{ visible: boolean; requestId?: string }>({ visible: false });

  // Dock 回答成功时焦点去“已回答”行；停止/过期/错误收束时回到普通输入框。
  useEffect(() => {
    const previous = previousDock.current;
    previousDock.current = { visible: dockVisible, requestId: activeUserInput?.requestId };
    if (!previous.visible || dockVisible || previous.requestId === lastAnsweredRequestId) return;
    window.requestAnimationFrame(() => document.getElementById('task-input')?.focus({ preventScroll: true }));
  }, [activeUserInput?.requestId, dockVisible, lastAnsweredRequestId]);

  const closeInspector = useCallback(() => {
    setDraftInspectorOpen(false);
    suppressInspectorAutoFocusUntil.current = 0;
    inspectorAutoFocusSuppressed.current = false;
    autoOpenPendingRun.current = undefined;
    autoFollowRunId.current = undefined;
    autoFollowTargetKey.current = undefined;
    manuallyClosedRun.current = workspace.target?.runId ?? runIdForInspector ?? latestSessionRunId ?? '';
    if (!runIdPath) { inspector.closePanel(); return; }
    // 关闭路径驱动的 Run 检查器时退回会话 URL，保留其它查询参数。
    const params = new URLSearchParams(location.search);
    params.delete('panel');
    params.delete('run');
    params.delete('artifactId');
    const search = params.toString();
    navigate(`/c/${sessionId}${search ? `?${search}` : ''}`, { replace: true });
  }, [inspector, latestSessionRunId, location.search, navigate, runIdForInspector, runIdPath, sessionId, workspace.target?.runId]);

  useEffect(() => {
    if (inspectorOpen && !wasInspectorOpen.current) {
      inspectorScrollState.current = { sessionId, top: conversationRef.current?.scrollTop ?? 0 };
    }
    wasInspectorOpen.current = inspectorOpen;
  }, [inspectorOpen, sessionId]);

  useEffect(() => {
    if (inspectorOpen && dockedHost) return;
    const handleFocused = inspectorHandleFocusedRef.current;
    inspectorHandleFocusedRef.current = false;
    if (!handleFocused) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    if (inspectorTriggerRef.current?.isConnected) inspectorTriggerRef.current.focus({ preventScroll: true });
  }, [inspectorOpen, dockedHost]);

  /** 关闭浮层：恢复主对话滚动位置，并把焦点还给触发处；自动打开时回 composer，绝不回落 body。 */
  const restoreInspectorContext = useCallback(() => {
    const saved = inspectorScrollState.current;
    if (saved && saved.sessionId === state.activeSessionId && conversationRef.current) {
      conversationRef.current.scrollTop = saved.top;
    }
    const triggeredByUser = hostTriggerRef.current;
    if (triggeredByUser && triggeredByUser.isConnected) {
      triggeredByUser.focus({ preventScroll: true });
      return;
    }
    // T-20261214-175：等待回答时关闭检查器，焦点必须回到 Dock 的允许目标；
    // 否则 390 会落到顶栏“打开检查器”，数字键/Enter 就会误开检查器而不是答题。
    const dockRoot = document.querySelector<HTMLElement>('[data-user-input-dock]');
    if (dockRoot) {
      const expandButton = dockRoot.querySelector<HTMLElement>('button[aria-label="展开回答面板"]');
      if (expandButton) {
        expandButton.focus({ preventScroll: true });
        return;
      }
      requestUserInputDockFocus();
      return;
    }
    const composerInput = document.getElementById('task-input') as HTMLElement | null;
    if (inspectorAutoOpened.current && composerInput) {
      composerInput.focus({ preventScroll: true });
      return;
    }
    if (inspectorTriggerRef.current?.isConnected) {
      inspectorTriggerRef.current.focus({ preventScroll: true });
      return;
    }
    composerInput?.focus({ preventScroll: true });
  }, [state.activeSessionId]);

  /**
   * T-20261214-175：检查器打开且焦点在 HITL Dock 内时，Escape 只交给 Dock 收起，
   * 不让外层 Dialog 一并关闭（否则焦点会被 Dialog 的关闭流程带到“打开检查器”）。
   * T-20261217-314 R4：PPTX 元素选择模式激活时，Esc 先由渲染器分层消费（清选择/退出选择），
   * Dialog 不得关闭检查器；普通模式 Esc 仍按原语义关闭。
   */
  const handleInspectorEscapeKeyDown = useCallback((event: KeyboardEvent) => {
    const active = document.activeElement;
    // 弹层先于宿主消费 Escape；保留焦点在排序触发器，第二次才关闭检查器。
    if (active?.matches('[role="combobox"][aria-expanded="true"]')) {
      event.preventDefault();
      return;
    }
    const dockRoot = document.querySelector<HTMLElement>('[data-user-input-dock]');
    if (dockRoot && active instanceof HTMLElement && dockRoot.contains(active)) {
      // 收起状态没有 body：Escape 仍按原语义关闭检查器。
      if (dockRoot.querySelector('#user-input-dock-body')) {
        event.preventDefault();
        return;
      }
    }
    if (isPptxSelectionActive()) event.preventDefault();
  }, []);

  /** Dialog 默认会把焦点放到第一个可聚焦控件；仅“回答后自动打开”的一次性抑制。 */
  const handleInspectorOpenAutoFocus = useCallback((event: { preventDefault(): void }) => {
    if (Date.now() > suppressInspectorAutoFocusUntil.current) {
      inspectorAutoFocusSuppressed.current = false;
      return;
    }
    // 抑制标记保留到本次检查器关闭/用户显式重开：冷加载完成后的焦点移交也必须让路给 composer。
    suppressInspectorAutoFocusUntil.current = 0;
    inspectorAutoFocusSuppressed.current = true;
    event.preventDefault();
    requestComposerFocus();
  }, []);

  // T-34：产物列表优先；终答“查看产物”与预览“全部产物”都回到同一列表。
  const openArtifactsList = useCallback(() => {
    // 用户主动打开：不继承“回答后自动打开”的焦点抑制。
    suppressInspectorAutoFocusUntil.current = 0;
    inspectorAutoFocusSuppressed.current = false;
    inspectorAutoOpened.current = false;
    // 记录用户清空的 artifactId；URL→target effect 在路由更新前跳过同一 id 的重选。
    clearedArtifactIntent.current = workspace.target?.kind === 'artifact'
      ? workspace.target.artifactId
      : inspector.artifactId;
    autoOpenPendingRun.current = undefined;
    autoFollowRunId.current = undefined;
    autoFollowTargetKey.current = undefined;
    workspace.selectView('artifacts');
    inspector.selectPanel('artifacts');
  }, [inspector, workspace]);

  const selectWorkspaceTarget = (target: RuntimeWorkspaceTarget) => {
    suppressInspectorAutoFocusUntil.current = 0;
    inspectorAutoFocusSuppressed.current = false;
    inspectorAutoOpened.current = false;
    clearedArtifactIntent.current = undefined;
    autoOpenPendingRun.current = undefined;
    // 用户手动选择后不再自动跟随最新 Run/目标，直到下一次新 Run 自动打开。
    autoFollowRunId.current = undefined;
    autoFollowTargetKey.current = undefined;
    hostTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    workspace.select(target);
    if (target.kind === 'args-draft') {
      // live-only 草稿只在本地打开 process；不写 panel/run 参数，刷新后由正式事件恢复。
      setDraftInspectorOpen(true);
      return;
    }
    setDraftInspectorOpen(false);
    if (target.kind === 'artifact') {
      // 选产物写入 URL：面板 artifacts + artifactId，刷新/后退可恢复。
      inspector.selectArtifact(target.artifactId);
      return;
    }
    // 工具行/阶段/画布/桌面都打开同一个 host 的对应 tab。
    inspector.openPanel(target.kind === 'desktop' ? 'desktop' : target.kind === 'genui' ? 'canvas' : 'process');
  };

  // 附件队列绑定当前会话；切会话时由 ComposerProvider 重置，草稿与 Agent 选择不动。
  useEffect(() => { bindComposerSession(sessionId); }, [bindComposerSession, sessionId]);

  useEffect(() => {
    setCancelNote(undefined);
    setTurnJump(null);
    autoOpenedProcessRuns.current = new Set();
    manuallyClosedRun.current = '';
    autoOpenPendingRun.current = undefined;
    autoFollowRunId.current = undefined;
    autoFollowTargetKey.current = undefined;
    previousLatestSessionRunId.current = undefined;
    clearedArtifactIntent.current = undefined;
    inspectorAutoOpened.current = false;
    suppressInspectorAutoFocusUntil.current = 0;
    inspectorAutoFocusSuppressed.current = false;
    pendingStopFocusRunId.current = '';
    setDraftInspectorOpen(false);
  }, [sessionId]);

  // 深链 Run 可能不在首屏分页内：定向取一次 replay 并校验所属会话，不无界翻页。
  useEffect(() => {
    if (!runIdForInspector || sessionViewState !== 'READY') {
      setRunLookup('IDLE');
      // 离开检查器或会话未就绪时清空去重键，保证再次进入同一深链会重新解析。
      runLookupKey.current = '';
      return;
    }
    const run = state.runsById[runIdForInspector];
    if (run) {
      setRunLookup(run.sessionId === sessionId ? 'FOUND' : 'MISSING');
      runLookupKey.current = '';
      return;
    }
    const key = `${sessionId}:${runIdForInspector}:${runLookupAttempt}`;
    if (runLookupKey.current === key) return;
    runLookupKey.current = key;
    setRunLookup('LOADING');
    void resolveRun(runIdForInspector, sessionId).then((result) => {
      if (runLookupKey.current === key) setRunLookup(result);
    });
  }, [runIdForInspector, sessionViewState, state.runsById, sessionId, resolveRun, runLookupAttempt]);

  useEffect(() => {
    if (!runIdForInspector || !runInSession || state.selectedRunId === runIdForInspector) return;
    selectRun(runIdForInspector);
  }, [runIdForInspector, runInSession, state.selectedRunId, selectRun]);

  /** 深链到 /runs/:runId 时，把检查器定位到该 Run 最近的活动或产物。 */
  const runWorkspaceTarget = useMemo<RuntimeWorkspaceTarget | undefined>(() => {
    if (!runIdForInspector) return undefined;
    const target = latestOperationTarget(runIdForInspector, operationsByRunId[runIdForInspector] ?? [],
      state.runsById[runIdForInspector]?.status);
    if (target) return target;
    const artifact = Object.values(state.artifactsById).find((item) => item.runId === runIdForInspector);
    return artifact ? { kind: 'artifact', runId: runIdForInspector, artifactId: artifact.artifactId } : undefined;
  }, [runIdForInspector, operationsByRunId, state.artifactsById, state.runsById]);

  useEffect(() => {
    if (runResolution !== 'FOUND' || !runWorkspaceTarget || panel !== 'process') return;
    if (workspace.target?.runId === runWorkspaceTarget.runId) return;
    autoOpenPendingRun.current = undefined;
    autoFollowRunId.current = undefined;
    autoFollowTargetKey.current = undefined;
    workspace.select(runWorkspaceTarget);
  }, [runResolution, runWorkspaceTarget, panel, workspace]);

  // 用户清空后 URL 不再带 artifactId；下一次真正的 URL 变化（后退/深链）再恢复预览。
  useEffect(() => {
    if (clearedArtifactIntent.current && clearedArtifactIntent.current !== inspector.artifactId) {
      clearedArtifactIntent.current = undefined;
    }
  }, [inspector.artifactId]);

  useEffect(() => {
    if (panel !== 'artifacts' || !inspector.artifactId) return;
    // P1-1：清空选择的事件帧里 URL 可能仍是旧 artifactId，不能把用户刚退回的列表再打开成预览。
    if (clearedArtifactIntent.current === inspector.artifactId) return;
    const artifact = state.artifactsById[inspector.artifactId];
    if (!artifact?.runId) return;
    if (workspace.target?.kind === 'artifact' && workspace.target.artifactId === artifact.artifactId) return;
    autoOpenPendingRun.current = undefined;
    autoFollowRunId.current = undefined;
    autoFollowTargetKey.current = undefined;
    workspace.select({ kind: 'artifact', runId: artifact.runId, artifactId: artifact.artifactId });
  }, [panel, inspector.artifactId, state.artifactsById, workspace]);

  useEffect(() => {
    const pending = desktopControls.find((control) => control.status === 'PENDING'
      && (control.holdUntil === undefined || control.holdUntil > Date.now() / 1000) && control.streamUrl);
    if (!pending) {
      lastAutoOpenedDesktop.current = '';
      return;
    }
    const key = `${state.activeSessionId}:${pending.controlId}`;
    if (lastAutoOpenedDesktop.current === key) return;
    lastAutoOpenedDesktop.current = key;
    inspectorAutoOpened.current = true;
    autoFollowRunId.current = undefined;
    autoFollowTargetKey.current = undefined;
    inspector.openPanel('desktop');
    workspace.select({ kind: 'desktop', runId: pending.sourceRunId, controlId: pending.controlId });
  }, [desktopControls, state.activeSessionId, workspace, inspector]);

  useEffect(() => {
    for (let runIndex = turnRuns.length - 1; runIndex >= 0; runIndex -= 1) {
      const runId = turnRuns[runIndex].runId;
      if (state.runsById[runId]?.isHistorical) continue;
      const publication = [...(operationsByRunId[runId] ?? [])].reverse()
        .find((operation) => operation.canvasPresentation?.data.openInPanel
          && state.artifactsById[operation.canvasPresentation.data.artifactId]);
      if (!publication?.canvasPresentation) continue;
      const artifactId = publication.canvasPresentation.data.artifactId;
      const key = state.activeSessionId + ':' + runId + ':' + publication.operationId;
      if (lastAutoOpenedCanvas.current === key) break;
      lastAutoOpenedCanvas.current = key;
      autoOpenPendingRun.current = undefined;
      autoFollowRunId.current = undefined;
      autoFollowTargetKey.current = undefined;
      inspectorAutoOpened.current = true;
      inspector.openPanel('artifacts');
      workspace.select({ kind: 'artifact', runId, artifactId });
      break;
    }
  }, [operationsByRunId, turnRuns, state.activeSessionId, state.artifactsById, state.runsById, workspace, inspector]);

  useEffect(() => {
    // T-20261214-183（D-079）：≤900 的检查器是全屏 sheet，普通 Run 自动打开会遮挡
    // composer 与“停止运行”；只在 ≥901 的右侧停靠列保持自动打开。用户仍可显式打开。
    if (!dockedHost) return;
    if (!activeRunId || inspectorOpen) return;
    // T-20261214-203 P2：从首页“查看进度”进入的运行中会话保持检查器关闭，
    // 不在进入时自动写 `?panel=process`；会话内新启动的 Run 仍沿用既有自动打开。
    if (continuationEntry.current?.intent === 'running'
      && continuationEntry.current.runId === activeRunId) return;
    if (state.runsById[activeRunId]?.isHistorical) return;
    if (manuallyClosedRun.current === activeRunId) return;
    if (autoOpenedProcessRuns.current.has(activeRunId)) return;
    autoOpenedProcessRuns.current.add(activeRunId);
    inspectorAutoOpened.current = true;
    inspector.openPanel('process');
    autoFollowRunId.current = activeRunId;
    if (activeRunOperationTarget) {
      workspace.select(activeRunOperationTarget);
      autoFollowTargetKey.current = runtimeWorkspaceTargetKey(activeRunOperationTarget);
    } else {
      // 新 Run 还没有操作；等它的首个操作进入投影后再绑定，而不是沿用上一 Run 的 latestOperationTarget。
      autoOpenPendingRun.current = activeRunId;
      autoFollowTargetKey.current = undefined;
    }
  }, [activeRunId, activeRunOperationTarget, dockedHost, inspectorOpen, state.runsById, workspace, inspector]);

  // P1-2：HITL 续跑/新开 Run 时检查器已打开也要跟随最新 Run，先清掉旧 Run 详情，
  // 等新 Run 首个操作入投影后再绑定；URL 深链或用户正在看更早历史 Run 时不抢占。
  useEffect(() => {
    const previous = previousLatestSessionRunId.current;
    previousLatestSessionRunId.current = latestSessionRunId;
    if (!latestSessionRunId || !previous || previous === latestSessionRunId) return;
    if (!inspectorOpen || runIdPath || inspector.runParam) return;
    if (resolveWorkspaceView(workspace.target, panel, workspace.view) !== 'process') return;
    const targetRunId = workspace.target?.runId;
    if (targetRunId && targetRunId !== previous && targetRunId !== latestSessionRunId) return;
    const latestRun = state.runsById[latestSessionRunId];
    if (!latestRun || latestRun.isHistorical) return;
    autoOpenedProcessRuns.current.add(latestSessionRunId);
    autoFollowRunId.current = latestSessionRunId;
    autoFollowTargetKey.current = undefined;
    const operations = operationsByRunId[latestSessionRunId] ?? [];
    const latestOperation = operations.at(-1);
    const target = latestRun.status === 'COMPLETED'
      ? latestOperationTarget(latestSessionRunId, operations, latestRun.status)
      : latestOperation
        ? { kind: 'operation' as const, runId: latestSessionRunId, operationId: latestOperation.operationId }
        : undefined;
    if (target) {
      workspace.select(target);
      autoFollowTargetKey.current = runtimeWorkspaceTargetKey(target);
    } else {
      // 新 Run 还没有操作：立即清掉旧 ask_user/旧 token 详情，回退到新 Run 概览等首个操作。
      autoOpenPendingRun.current = latestSessionRunId;
      workspace.clearTarget();
    }
  }, [latestSessionRunId, inspectorOpen, runIdPath, inspector.runParam, panel,
    workspace, state.runsById, operationsByRunId]);

  // P1-2：成功 Run 结束时，若自动选中的详情还停在失败/中止的子步骤，改选最新可用步骤；
  // 全 Run 只有失败步骤时清空 target，失败步骤保留为过程列表项，不作为当前详情标题。
  useEffect(() => {
    if (!latestSessionRunId || latestSessionRunStatus !== 'COMPLETED') return;
    const latestRun = state.runsById[latestSessionRunId];
    if (!latestRun || latestRun.isHistorical) return;
    if (!inspectorOpen || runIdPath || inspector.runParam) return;
    if (resolveWorkspaceView(workspace.target, panel, workspace.view) !== 'process') return;
    const target = workspace.target;
    if (!target || target.runId !== latestSessionRunId) return;
    if (autoFollowRunId.current !== latestSessionRunId) return;
    if (autoFollowTargetKey.current !== runtimeWorkspaceTargetKey(target)) return;
    if (!targetIsFailedDetail(target, operationsByRunId)) return;
    const next = latestOperationTarget(latestSessionRunId, operationsByRunId[latestSessionRunId] ?? [], latestRun.status);
    if (next) {
      workspace.select(next);
      autoFollowTargetKey.current = runtimeWorkspaceTargetKey(next);
    } else {
      workspace.clearTarget();
      autoFollowTargetKey.current = undefined;
    }
  }, [latestSessionRunId, latestSessionRunStatus, operationsByRunId, state.runsById,
    inspectorOpen, runIdPath, inspector.runParam, panel, workspace]);

  /**
   * T-20261214-175：≤900 的检查器是全屏 sheet，会整块盖住 HITL Dock。
   * 若它是本 Run 自动打开的，问题到达时收起，让用户第一眼看到题目；
   * 用户手动打开的检查器不强制关闭。
   */
  useEffect(() => {
    if (dockedHost || !dockVisible || !inspectorOpen) return;
    if (!inspectorAutoOpened.current) return;
    closeInspector();
  }, [closeInspector, dockVisible, dockedHost, inspectorOpen]);

  useEffect(() => {
    const pendingRunId = autoOpenPendingRun.current;
    if (!pendingRunId) return;
    const pendingOperation = operationsByRunId[pendingRunId]?.at(-1);
    if (!pendingOperation) return;
    if (manuallyClosedRun.current === pendingRunId) {
      autoOpenPendingRun.current = undefined;
      return;
    }
    autoOpenPendingRun.current = undefined;
    const pendingTarget: RuntimeWorkspaceTarget = { kind: 'operation', runId: pendingRunId, operationId: pendingOperation.operationId };
    workspace.select(pendingTarget);
    autoFollowRunId.current = pendingRunId;
    autoFollowTargetKey.current = runtimeWorkspaceTargetKey(pendingTarget);
  }, [operationsByRunId, workspace]);

  // 归档会话允许只读打开：输入区禁用并给出提示。
  const submit = async (task: string, fileIds?: string[], sessionIdOverride?: string): Promise<boolean | StartRunResult> => {
    if (!composer.selectedAgentId || sessionArchived || activeRunId) return false;
    // 只允许当前会话的编辑模式；不把 A 会话的目标带到 B 会话。
    const edit = editSupersede && (!sessionIdOverride || sessionIdOverride === sessionId) ? editSupersede : undefined;
    // T-20261214-181：run.task/待启动气泡展示用户正文，不显示序列化尾块；startRun 仍收完整 prompt。
    const pendingTask = pendingRunDisplayTask(task);
    // TaskComposer 已按真实阶段写入 pending；这里只补 GenUi 等直接调用入口，并保留附件与真实阶段。
    setPending((current) => current && current.task === pendingTask ? current : {
      task: pendingTask,
      stage: current?.stage ?? 'starting-agent',
      attachments: current?.attachments ?? [],
    });
    try {
      const result = await startRun({
        agentId: composer.selectedAgentId,
        sessionId: sessionIdOverride ?? sessionId,
        task,
        fileIds,
        ...(edit ? { supersedesRunId: edit.runId, supersedeMode: 'EDIT' as const } : {}),
      });
      if (result.ok) {
        if (result.runId) setPending((current) => current ? { ...current, runId: result.runId } : current);
        else setPending(undefined);
        if (edit) setEditSupersede(undefined);
        setSupersedeNotice(undefined);
        return true;
      }
      setPending(undefined);
      if (edit) {
        const failure = describeSupersedeFailure(result.error);
        // 422/网络：留在编辑态并保留草稿；409/404：退出编辑态并以服务端历史刷新。
        if (!failure.keepEditMode) setEditSupersede(undefined);
        if (failure.refetch) void selectSession(sessionId);
        // 失败时保留完整结果，输入区才能消费 409 RUN_IN_PROGRESS 的已有任务身份。
        return { ...result, message: failure.message };
      }
      return result;
    } catch (cause) {
      setPending(undefined);
      if (edit) {
        const failure = describeSupersedeFailure(cause);
        if (!failure.keepEditMode) setEditSupersede(undefined);
        if (failure.refetch) void selectSession(sessionId);
        return { ok: false, sessionId, error: cause, message: failure.message };
      }
      return false;
    }
  };

  /** 编辑并重跑：只对已终态可见轮；回填输入并显示一次性模式条，不自动发送。 */
  const handleEditTurn = (runId: string) => {
    const run = state.runsById[runId];
    if (!run || sessionArchived || !isTerminalStatus(run.status)) return;
    setSupersedeNotice(undefined);
    setEditSupersede({ mode: 'EDIT', runId });
    // 编辑只回填可见正文；原引用与代码评论恢复为 chips，避免把尾块当正文再拼一次。
    const parsed = parsePromptContexts(run.task);
    const turnNumber = turnRuns.findIndex((item) => item.runId === runId) + 1;
    const sourceLabel = turnNumber > 0 ? `第 ${turnNumber} 轮 · 助手回答` : '助手回答';
    composer.setDraft(draftKey, parsed.visibleContent);
    setSessionConversationSelections(sessionId, parsed.conversationSelections.map((reference) => ({ ...reference, sourceLabel })));
    restoreCodeCommentsForComposer(sessionId, parsed.codeCommentAttachments);
    restoreWebElementsForComposer(sessionId, parsed.webElementAttachments);
    setContextBudgetNotice(undefined);
    window.requestAnimationFrame(() => focusComposerAfterRestore());
  };

  /** 重新生成：空 message + REGENERATE；服务端复用旧 queryText，按钮 loading 防重复。 */
  const handleRegenerateTurn = async (runId: string) => {
    const run = state.runsById[runId];
    if (!run || !composer.selectedAgentId || sessionArchived || activeRunId
      || composer.submitting || regeneratingRunId) return;
    setSupersedeNotice(undefined);
    setRegeneratingRunId(runId);
    // T-20261214-181 R1：旧 Run 的 task 含引用尾块时只展示可见正文/引用数量。
    setPending({ task: pendingRunDisplayTask(run.task), stage: 'starting-agent', attachments: [] });
    try {
      const result = await startRun({
        agentId: composer.selectedAgentId,
        sessionId,
        task: '',
        supersedesRunId: runId,
        supersedeMode: 'REGENERATE',
      });
      if (result.ok) {
        if (result.runId) setPending((current) => current ? { ...current, runId: result.runId } : current);
        else setPending(undefined);
        return;
      }
      setPending(undefined);
      const failure = describeSupersedeFailure(result.error);
      setSupersedeNotice({ tone: 'error', text: failure.message });
      if (failure.refetch) void selectSession(sessionId);
    } catch (cause) {
      setPending(undefined);
      const failure = describeSupersedeFailure(cause);
      setSupersedeNotice({ tone: 'error', text: failure.message });
      if (failure.refetch) void selectSession(sessionId);
    } finally {
      setRegeneratingRunId(undefined);
    }
  };

  /** 回退到此：确认后以 POST 响应为准，重拉默认历史并把原输入填回草稿（不自动发送）。 */
  const handleRevertTurn = async (runId: string, queryText: string): Promise<{ ok: boolean; message?: string }> => {
    if (sessionArchived) return { ok: false, message: '会话已归档，无法回退。' };
    if (revertingRunId) return { ok: false, message: '正在处理回退请求…' };
    setRevertingRunId(runId);
    setSupersedeNotice(undefined);
    // 回退通过 POST 响应先隐藏 Run，最后可见轮随之变为历史终态；这次自动跳转不应抢焦点。
    suppressAutoRunFocus.current = true;
    try {
      const result = await revertRun(runId);
      // 会话重拉是权威收敛；即使当前已 READY，selectSession 也只后台刷新、不闪空。
      await selectSession(sessionId);
      const parsed = parsePromptContexts(queryText);
      const turnNumber = turnRuns.findIndex((item) => item.runId === runId) + 1;
      const sourceLabel = turnNumber > 0 ? `第 ${turnNumber} 轮 · 助手回答` : '助手回答';
      composer.setDraft(draftKey, parsed.visibleContent);
      setSessionConversationSelections(sessionId, parsed.conversationSelections.map((reference) => ({ ...reference, sourceLabel })));
      restoreCodeCommentsForComposer(sessionId, parsed.codeCommentAttachments);
      restoreWebElementsForComposer(sessionId, parsed.webElementAttachments);
      setContextBudgetNotice(undefined);
      setSupersedeNotice({ tone: 'info', text: `已回退 ${result.count} 轮，可修改后重新发送。` });
      window.requestAnimationFrame(() => focusComposerAfterRestore());
      return { ok: true };
    } catch (cause) {
      suppressAutoRunFocus.current = false;
      const failure = describeSupersedeFailure(cause);
      if (failure.refetch) void selectSession(sessionId);
      setSupersedeNotice({ tone: 'error', text: failure.message });
      return { ok: false, message: failure.message };
    } finally {
      setRevertingRunId(undefined);
    }
  };

  const handleUserInputAnswer = async (
    optionId: string | undefined, text: string | undefined, answers?: UserInputAnswerItem[],
  ): Promise<boolean> => {
    if (!activeUserInput) return false;
    // 回答提交即武装抑制：ANSWERED 状态会先于 resume 让 Dock 卸载，自动打开随后发生；
    // 只有这次自动打开的初始 auto-focus 被抑制，用户主动打开会清除。
    suppressInspectorAutoFocusUntil.current = Date.now() + 15_000;
    const outcome = await answerUserInput({
      sessionId: activeUserInput.sessionId || sessionId,
      runId: activeUserInput.runId,
      requestId: activeUserInput.requestId,
    }, { optionId, text, answers });
    // 回答内容都没保存时不会有续跑/自动打开，解除抑制。
    if (!outcome.ok && !outcome.answerSaved) suppressInspectorAutoFocusUntil.current = 0;
    return outcome.ok;
  };

  const handleResumeUserInput = (runId: string, requestId: string) => {
    const snapshot = userInputSnapshots[runId];
    void resumeAnsweredUserInput({
      sessionId: snapshot?.sessionId || sessionId,
      runId,
      requestId,
    });
  };

  /** T-19：Run header 进入检查器概览；过程展开由 header 内 chevron 独立控制。 */
  /** P2-6：失败/步数上限一键继续；新 Run 走正常发送链路，发送后把焦点还给输入框。 */
  const handleContinueRun = () => {
    if (activeRunId || sessionArchived) return;
    void submit('继续').finally(() => {
      window.requestAnimationFrame(() => document.getElementById('task-input')?.focus({ preventScroll: true }));
    });
  };

  const handleCancelRun = (runId: string) => {
    setCancelNote(undefined);
    // 只在服务端确认终态后聚焦：先登记，由终态事件/回放驱动焦点返回。
    pendingStopFocusRunId.current = runId;
    void cancelRun(runId).then((outcome) => {
      if (!outcome.ok) {
        pendingStopFocusRunId.current = '';
        return;
      }
      // accepted=false 表示服务端已有终态；不必等后续事件。
      if (!outcome.accepted) {
        pendingStopFocusRunId.current = '';
        setCancelNote('该运行已结束。');
        window.requestAnimationFrame(() => requestComposerFocus());
        return;
      }
      // 同步返回终态时立即交还焦点；CANCELLING 则等 RUN_CANCELLED/回放。
      if (outcome.status === 'CANCELLED' || outcome.status === 'COMPLETED' || outcome.status === 'FAILED') {
        pendingStopFocusRunId.current = '';
        window.requestAnimationFrame(() => requestComposerFocus());
      }
    });
  };

  /** 新对话回到首页输入区；发送第一条消息时才落会话，避免产生空会话。 */
  const startNewSession = () => { navigate('/'); };

  const activeSessionTitle = activeSessionSummary?.title ?? sessionSummaryTitle
    ?? (displaySessionViewState === 'READY' ? '新对话'
      : displaySessionViewState === 'NOT_FOUND' ? '会话不存在' : '正在加载会话…');

  const waitingSubtitle = activeUserInput
    ? activeUserInput.submitting ? '正在继续…'
      : activeUserInput.status === 'EXPIRED' ? '问题已过期' : '等待你的回答'
    : undefined;

  const loadEarlier = () => {
    const element = conversationRef.current;
    if (element && runsHasMore && !runsLoadingEarlier) {
      earlierScrollAnchor.current = {
        sessionId: state.activeSessionId, height: element.scrollHeight, top: element.scrollTop,
      };
    }
    void loadEarlierRuns();
  };

  useLayoutEffect(() => {
    const anchor = earlierScrollAnchor.current;
    const element = conversationRef.current;
    if (!anchor || !element) return;
    earlierScrollAnchor.current = null;
    if (anchor.sessionId !== state.activeSessionId) return;
    element.scrollTop = anchor.top + (element.scrollHeight - anchor.height);
  }, [state.activeSessionId, state.runIdsBySession]);

  // T-229：只在显式打开某个历史 Run（深链 / 检查器 ?run=）时定位其过程摘要。
  // 默认会话首屏由 VirtualizedTurnList + useFollowLatestOutput 负责贴底/最新摘要：
  // 1) sessionRunIds 来自 started_at DESC 的摘要页，末尾是最旧 Run，不能作为默认焦点；
  // 2) 后台逐轮水合的 REPLAY_LOADED 会通过 addRun 改写 selectedRunId，若依赖它做
  //    rAF 定位，多个水合响应会与首屏贴底竞争，把长会话拉到中段。
  const explicitFocusRunId = runIdForInspector && runInSession ? runIdForInspector : undefined;
  const focusRun = explicitFocusRunId ? state.runsById[explicitFocusRunId] : undefined;
  const historicalTerminal = focusRun?.isHistorical === true
    && (focusRun.status === 'COMPLETED' || focusRun.status === 'FAILED' || focusRun.status === 'CANCELLED');
  useEffect(() => {
    if (!explicitFocusRunId) suppressAutoRunFocus.current = false;
  }, [explicitFocusRunId, state.runIdsBySession]);
  useEffect(() => {
    if (!explicitFocusRunId) return;
    if (suppressAutoRunFocus.current) {
      suppressAutoRunFocus.current = false;
      return;
    }
    if (!historicalTerminal || !focusRun) return;
    const container = conversationRef.current;
    if (!container) return;
    const frame = window.requestAnimationFrame(() => {
      const node = container.querySelector(`[data-run-id="${focusRun.runId}"] [data-run-summary]`);
      // T-20261214-203 P1-1：从首页续接进入时，历史自动定位不得把焦点从输入框/空焦点
      // 抢到轮锚点（conversation-turn[tabindex=-1]）。仍然滚动，只是这次跳转不交焦点。
      const keepComposerFocus = continuationEntry.current !== null
        && (document.activeElement === document.body
          || (document.activeElement as HTMLElement | null)?.id === 'task-input');
      // 长会话虚拟化后，深链/选中的旧 Run 可能尚未挂载；交给逐轮跳转先把它纳入窗口。
      if (!(node instanceof HTMLElement)) {
        if (!keepComposerFocus) jumpToTurn(focusRun.runId);
        return;
      }
      const top = node.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - 12;
      // 显式定位到历史 Run 摘要时先广播滚动意图，避免虚拟列表首屏贴底把视图拉回底部。
      container.dispatchEvent(new Event(CONVERSATION_SCROLL_INTENT_EVENT));
      container.scrollTop = Math.max(0, top);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [explicitFocusRunId, focusRun?.runId, focusRun?.status, historicalTerminal]); // eslint-disable-line react-hooks/exhaustive-deps

  const actions = <>
    {displaySessionViewState === 'READY' && <IconButton ref={inspectorTriggerRef} size="sm" label={inspectorOpen ? '关闭检查器' : '打开检查器'}
      title={inspectorOpen ? '关闭检查器' : '打开检查器'} aria-pressed={inspectorOpen}
      onClick={() => {
        if (inspectorOpen) { closeInspector(); return; }
        suppressInspectorAutoFocusUntil.current = 0;
        inspectorAutoFocusSuppressed.current = false;
        inspectorAutoOpened.current = false;
        hostTriggerRef.current = null;
        inspector.openPanel('process');
      }}><PanelRight size={17} aria-hidden="true" /></IconButton>}
  </>;

  const renderInspectorBody = () => <>
  <h2 className="wb-inspector-sr-title">运行详情</h2>
  {runIdPath && <div className="wb-replay-notice" role="status">正在回放历史运行 · 不会重新执行任务</div>}
  {runResolution === 'LOADING'
    ? <InspectorStateShell onClose={closeInspector}>
      <Skeleton lines={2} label="正在加载运行记录…" />
      <p>该运行可能位于更早的分页中。</p>
    </InspectorStateShell>
    : runResolution === 'MISSING'
      ? <InspectorStateShell onClose={closeInspector}><EmptyState title="运行不存在或已删除"
        description="它可能属于其他会话，或已经被清理。"
        action={<Button variant="secondary" onClick={closeInspector}>关闭检查器</Button>} /></InspectorStateShell>
      : runResolution === 'ERROR'
        ? <InspectorStateShell onClose={closeInspector}><ErrorState title="无法加载该运行" description="网络或服务暂时不可用，请重试。"
          actions={<>
            <Button variant="primary" onClick={() => setRunLookupAttempt((value) => value + 1)}>重试</Button>
            <Button variant="secondary" onClick={closeInspector}>关闭检查器</Button>
          </>} /></InspectorStateShell>
        : <Suspense fallback={<InspectorStateShell onClose={closeInspector}>
          <Skeleton lines={2} label="正在加载运行详情…" />
          <p>正在准备检查器。</p>
        </InspectorStateShell>}>
          <>
          <RuntimeWorkspace
      embedded
      onEmbeddedClose={closeInspector}
      view={resolveWorkspaceView(workspace.target, panel, workspace.view)}
      target={workspace.target}
      sessionRunIds={orderedSessionRunIds}
      operationsByRunId={operationsByRunId}
      genUiCanvasesByRunId={genUiCanvasesByRunId}
      artifactsById={state.artifactsById}
      toolArgsDraftsByToolCallId={state.toolArgsDraftsByToolCallId}
      desktopControls={desktopControls}
      onCompleteDesktopControl={completeDesktopControl}
      width={480}
      collapsed={false}
      focused={false}
      mobileOpen={false}
      onMobileOpenChange={() => undefined}
      onMobileCloseAutoFocus={() => undefined}
      onSelect={selectWorkspaceTarget}
      onClearArtifactSelection={openArtifactsList}
      onViewChange={(view) => {
        autoOpenPendingRun.current = undefined;
        autoFollowRunId.current = undefined;
        autoFollowTargetKey.current = undefined;
        workspace.selectView(view);
        inspector.selectPanel(panelForView(view));
      }}
      onWidthChange={inspector.changeWidth}
      onCollapsedChange={() => undefined}
      onFocusedChange={() => undefined}
      runsById={state.runsById}
      userInputStatusByRunId={userInputStatusByRunId}
      eventsByRunId={state.eventsByRunId}
      session={activeSessionSummary ?? {
        sessionId, title: activeSessionTitle, updatedAt: '', runCount: sessionRunIds.length,
      }}
      hasFileAccess={Boolean(sessionId)}
      onRetryReplay={(runId) => { void loadReplay(runId); }}
          />
          <InspectorColdFocusHandoff
            panelRef={inspectorPanelRef}
            autoFocusSuppressedRef={inspectorAutoFocusSuppressed}
          />
          </>
        </Suspense>}
  </>;

  const codeCommentWorkspace = useMemo(() => ({
    comments: codeComments,
    addComment: handleAddCodeComment,
    updateComment: handleUpdateCodeComment,
    removeComment: handleRemoveCodeComment,
    setInComposer: handleSetCodeCommentInComposer,
  }), [codeComments, handleAddCodeComment, handleUpdateCodeComment, handleRemoveCodeComment, handleSetCodeCommentInComposer]);

  const webElementBudgetRevision = `${conversationSelections.length}:${composerCodeComments.length}:${serializePromptContexts('', conversationSelections, composerCodeComments, []).length}`;
  const webElementPickerBridge = useMemo<WebElementPickerBridgeValue>(() => ({
    sessionId,
    webElements,
    contextRevision: webElementBudgetRevision,
    evaluateWebElement: handleEvaluateWebElement,
    addWebElement: handleAddWebElement,
  }), [
    sessionId, webElements, webElementBudgetRevision, handleEvaluateWebElement, handleAddWebElement,
  ]);

  return <WebElementPickerBridgeContext.Provider value={webElementPickerBridge}>
  <CodeCommentWorkspaceContext.Provider value={codeCommentWorkspace}>
  <WorkbenchLayout title={activeSessionTitle}
    subtitle={displaySessionViewState === 'READY' ? (waitingSubtitle ?? undefined) : '会话'} actions={actions}>
    <SessionRouteSync sessionId={sessionId} />
    <GenUiActionBridge busy={composer.submitting || state.streamState === 'STREAMING'} sendMessage={(message) => { void submit(message); }} />
    {displaySessionViewState === 'IDLE' || displaySessionViewState === 'LOADING'
      ? <div className="wb-chat"><RouteLoading label="正在加载会话…" description="正在恢复消息、运行记录与输入状态。" /></div>
      : displaySessionViewState === 'NOT_FOUND'
        ? <div className="wb-chat"><RouteMessage tone="warning" title="会话不存在或已被删除"
          description="该会话可能已被删除，或当前账号没有访问权限。请检查链接，或切换有权限的账号。"
          actions={<>
            <Button variant="secondary" onClick={() => navigate('/')}>回工作台</Button>
            <Button variant="primary" onClick={startNewSession}>新建会话</Button>
          </>} /></div>
        : displaySessionViewState === 'ERROR'
          ? <div className="wb-chat"><RouteMessage tone="warning" title="加载失败，请重试"
            description="暂时无法读取会话内容。请检查网络后重试；若无权访问，请切换有权限的账号。"
            actions={<><Button variant="primary" onClick={() => { void selectSession(sessionId); }}>重试</Button>
              <Button variant="secondary" onClick={() => navigate('/')}>回工作台</Button></>} /></div>
          : <div className={`wb-chat${dockedHost && inspectorOpen ? ' wb-chat-host-docked' : ''}`}>
            <ConnectionStatusNotice streamState={state.streamState} />
            <ConversationTurnNavigator turns={conversationTurns} activeKey={activeTurnKey} onJump={jumpToTurn} />
            <div className="conversation-scroll" ref={bindConversationNode} onScroll={onScroll} data-testid="conversation-scroll">
              <Suspense fallback={<div className="conversation-stream-fallback" role="status">正在加载对话内容…</div>}>
                <ConversationStream state={state} operationsByRunId={operationsByRunId} desktopControls={desktopControls}
                  onCompleteDesktopControl={completeDesktopControl} workspaceTarget={workspace.target}
                  workspaceHostOpen={workspaceDetailMounted}
                  onWorkspaceSelect={selectWorkspaceTarget} onOpenArtifacts={openArtifactsList}
                  onSuggestionSelect={setSuggestedTask}
                  hasEarlierRuns={runsHasMore} loadingEarlierRuns={runsLoadingEarlier} onLoadEarlier={loadEarlier}
                  userInputsByRunId={userInputSnapshots} lastAnsweredRequestId={lastAnsweredRequestId}
                  onFocusUserInput={requestUserInputDockFocus} onResumeUserInput={handleResumeUserInput}
                  onContinue={() => handleContinueRun()}
                  pendingRun={pendingRun}
                  scrollElement={scrollElement} turnJump={turnJump}
                  turnHydration={turnHydration} reconnectingRunIds={reconnectingRunIds}
                  onHydrateTurn={(runId) => { void hydrateTurn(runId); }} onTurnVisible={handleTurnVisible}
                  onQuoteConversationSelection={handleQuoteConversationSelection}
                  supersede={{
                    sessionArchived,
                    busy: composer.submitting || Boolean(regeneratingRunId) || Boolean(revertingRunId),
                    regeneratingRunId,
                    onEditTurn: handleEditTurn,
                    onRegenerateTurn: (runId) => { void handleRegenerateTurn(runId); },
                    onRevertTurn: handleRevertTurn,
                  }} />
              </Suspense>
            </div>
            <div className="chat-composer-shell">
              {hasUnreadOutput && <Button size="sm" variant="secondary" className="return-latest-button"
                leadingIcon={<ArrowDown size={15} aria-hidden="true" />} onClick={returnToLatest}>回到最新</Button>}
              {sessionArchived && <div id="archived-session-notice"><InlineNotice tone="info">此会话已归档，取消归档后可继续。</InlineNotice></div>}
              {cancelNote && <InlineNotice tone="info">{cancelNote}</InlineNotice>}
              {cancelErrorPresentation && <div ref={cancelNoticeRef} tabIndex={-1} data-testid="cancel-error-focus">
                <ErrorNotice presentation={cancelErrorPresentation} onAction={() => {
                  if (!cancelFailure) return;
                  if (isCancelUnrecoverable(cancelFailure.error)) void loadReplay(cancelFailure.runId);
                  else handleCancelRun(cancelFailure.runId);
                }} />
              </div>}
              {!runIdPath && (dockVisible && activeUserInput
                ? <Suspense fallback={<div role="status" data-user-input-dock-loading>正在加载回答面板…</div>}>
                    <UserInputDock snapshot={activeUserInput} cancelling={cancellingUserInput}
                      onAnswer={handleUserInputAnswer}
                      onStop={() => handleCancelRun(activeUserInput.runId)}
                      onRetryLoad={() => { void refreshUserInputs(activeUserInput.runId); }}
                      onRefreshStatus={() => { void refreshUserInputs(activeUserInput.runId); }}
                      onOpenRunningRun={(path) => navigate(path)} />
                  </Suspense>
                : <fieldset disabled={sessionArchived} aria-describedby={sessionArchived ? 'archived-session-notice' : undefined}
                    style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
                    <TaskComposer agents={state.agents} selectedAgentId={composer.selectedAgentId} sessionId={sessionId}
                      activeRunId={activeRunId} cancelling={cancellingActiveRun} onCancelRun={handleCancelRun}
                      onInjectRun={injectRun}
                      onSelect={composer.selectAgent} onCreateSession={startNewSession}
                      submitting={composer.submitting} onSubmit={submit} suggestedTask={suggestedTask}
                      contextUsage={composerContextUsage}
                      cachedPromptTokens={contextUsageRun?.tokenSummary?.cachedPromptTokens ?? null}
                      contextSettled={contextRunSettled}
                      onOpenRunningRun={(path) => navigate(path)}
                      draft={composer.drafts[draftKey] ?? ''}
                      onDraftChange={(value) => {
                        composer.setDraft(draftKey, value);
                        // 用户修改输入即清除上一次错误提示；编辑模式条保留，直到发送或 Esc。
                        if (supersedeNotice?.tone === 'error') setSupersedeNotice(undefined);
                      }}
                      draftPersistence={composer.draftPersistence[draftKey]}
                      conversationSelections={conversationSelections}
                      onRemoveConversationSelection={handleRemoveConversationSelection}
                      onClearConversationSelections={handleClearConversationSelections}
                      codeComments={composerCodeComments}
                      onRemoveCodeComment={handleRemoveCodeCommentFromComposer}
                      onClearCodeComments={handleClearCodeCommentsFromComposer}
                      webElements={webElements}
                      onRemoveWebElement={handleRemoveWebElement}
                      onClearWebElements={handleClearWebElements}
                      contextBudgetNotice={contextBudgetNotice}
                      supersedeBanner={editSupersede ? {
                        text: '编辑并重跑 · 将替换最后一轮',
                        dismissLabel: '取消编辑并重跑模式',
                        onDismiss: () => setEditSupersede(undefined),
                      } : undefined}
                      supersedeNotice={supersedeNotice}
                      uploads={composer.attachments}
                      onSendPending={(task, stage, attachments) => setPending((current) =>
                        current?.runId ? current : { task, stage, attachments })}
                      onSendPendingCancelled={() => setPending(undefined)}
                      onSuggestedTaskUsed={() => setSuggestedTask('')} />
                  </fieldset>)}
            </div>
          </div>}
    {inspectorOpen && dockedHost && <ResizeHandle
      side="inspector"
      label="调整运行详情宽度"
      value={inspector.width}
      min={INSPECTOR_MIN_WIDTH}
      max={inspector.inspectorMaxWidth}
      invert
      cssVariable="--inspector-width"
      onChange={inspector.changeWidth}
      onFocus={() => { inspectorHandleFocusedRef.current = true; }}
    />}
    {inspectorOpen && (dockedHost
      ? <Dialog open modal={false} portal={false} overlay={false} chrome="none"
          className="wb-inspector-panel wb-inspector-panel-docked" ariaLabel="运行详情" title="运行详情"
          contentRef={inspectorPanelRef}
          onClose={closeInspector}
          onOpenAutoFocus={handleInspectorOpenAutoFocus}
          onEscapeKeyDown={handleInspectorEscapeKeyDown}
          onCloseAutoFocus={(event) => { event.preventDefault(); restoreInspectorContext(); }}>
          {renderInspectorBody()}
        </Dialog>
      : <Dialog open chrome="none" className="wb-inspector-panel"
          overlayClassName="wb-inspector-scrim" overlayTestId="inspector-scrim"
          ariaLabel="运行详情" title="运行详情"
          contentRef={inspectorPanelRef}
          onClose={closeInspector}
          onOpenAutoFocus={handleInspectorOpenAutoFocus}
          onEscapeKeyDown={handleInspectorEscapeKeyDown}
          onCloseAutoFocus={(event) => { event.preventDefault(); restoreInspectorContext(); }}>
          {renderInspectorBody()}
        </Dialog>)}
  </WorkbenchLayout>
  </CodeCommentWorkspaceContext.Provider>
  </WebElementPickerBridgeContext.Provider>;
}
