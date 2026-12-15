import { ArrowUp, Bot, Check, ChevronDown, FileText, FolderOpen, LoaderCircle, Paperclip, Pencil, Plus, RefreshCw, Square, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { Button, IconButton, InlineNotice, Textarea } from '@/components/ui';
import { CapabilityMenu } from '@/components/layout/CapabilityMenu';
import type { AgentSummary, ContextUsage } from '@/domain/runtime/types';
import { ContextRing } from '@/features/runtime-workspace/ContextRing';
import type { SendRunOutcome } from '@/app/providers/types';
import type { DraftPersistence } from '@/app/providers/ComposerProvider';
import type { PendingAttachmentInfo, PendingRunStage } from '@/features/conversation/PendingRunMessage';
import { COMPOSER_FOCUS_EVENT, consumeComposerFocusRequest } from '@/features/conversation/user-input';
import { activeRunPath, RUN_IN_PROGRESS_MESSAGE, toAppError, type AppErrorDetails } from '@/gateways/app-error';
import type { InjectRunResult } from '@/gateways/RuntimeEventApiDataSource';
import { conversationFileApi, type ConversationFile } from '@/gateways/ConversationFileApi';
import { PromptContextChips } from '@/features/prompt-contexts/PromptContextChips';
import type { ConversationSelectionAttachment } from '@/features/prompt-contexts/conversationSelectionContext';
import {
  parsePromptContexts, serializePromptContexts, type CodeCommentAttachment,
} from '@/features/prompt-contexts/codeCommentContext';
import type { WebElementAttachment } from '@/features/prompt-contexts/webElementContext';
import { isAttachmentValidationError, useAttachmentUploads } from './useAttachmentUploads';
import { ConversationFilePreviewDialog } from './ConversationFilePreviewDialog';
import { AgentBrowserControl, BrowserRelayControl } from './BrowserControls';
import {
  applyMarkdownEdit, computeMarkdownEdit, MARKDOWN_FAILURE_MESSAGE, MARKDOWN_LIMIT_MESSAGE,
  type MarkdownEdit, type MarkdownFormatKind,
} from './markdownFormat';
import { MarkdownFormatToolbar, MarkdownFormatTrigger, type MarkdownFormatToolbarHandle } from './MarkdownFormatToolbar';
import { useSpeechRecognition } from '@/features/voice-input/useSpeechRecognition';
import { VoiceEntry, VoiceMoreHint, VoiceNotice, VoiceStrip } from '@/features/voice-input/VoiceInputControl';

/** 输入上限；接近上限才显示计数，避免常驻噪音。 */
const TASK_MAX_LENGTH = 8000;
const TASK_COUNT_THRESHOLD = 7200;

/**
 * T-20261211-120：优先走 execCommand('insertText')，让浏览器把替换记成一次原生 Undo；
 * 不可用时回退 setRangeText + input 事件，至少保证文本与受控草稿同步。
 */
function insertTextIntoTextarea(element: HTMLTextAreaElement, edit: MarkdownEdit): boolean {
  try {
    element.focus();
    element.setSelectionRange(edit.rangeStart, edit.rangeEnd);
    let inserted = false;
    try {
      inserted = typeof document.execCommand === 'function'
        && document.execCommand('insertText', false, edit.text);
    } catch {
      inserted = false;
    }
    if (!inserted) {
      element.setRangeText(edit.text, edit.rangeStart, edit.rangeEnd, 'preserve');
      element.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return true;
  } catch {
    return false;
  }
}

function agentStrategyLabel(agent?: AgentSummary) {
  if (!agent) return '请选择一个 Agent';
  return 'ReAct · 适合多步推理和工具执行';
}

/** 新对话草稿只存浏览器本地，刷新可恢复；发送成功后清除，不产生服务端空会话。 */
function readDraft(key?: string): string {
  if (!key) return '';
  try { return window.localStorage.getItem(key) ?? ''; } catch { return ''; }
}
function writeDraft(key: string | undefined, value: string) {
  if (!key) return;
  try {
    if (value) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
  } catch { /* 本地存储不可用时静默降级 */ }
}

function draftPersistenceMessage(persistence: DraftPersistence): string {
  if (persistence.reason === 'entry-limit') return '草稿较长，当前只保存在本页内存中，刷新后会丢失。';
  if (persistence.reason === 'total-limit') return '本标签页保存的会话草稿已满，当前草稿只保存在内存中，刷新后会丢失。';
  return '浏览器本地存储不可用，当前草稿只保存在内存中，刷新后会丢失。';
}

export function TaskComposer({ agents, selectedAgentId, sessionId = '', activeRunId, cancelling = false, onCancelRun, onInjectRun, onSelect, onCreateSession, submitting, onSubmit, onEnsureSession, onSendPending, onSendPendingCancelled, suggestedTask, onSuggestedTaskUsed, focusInputToken, draftKey, draft, onDraftChange, draftPersistence, uploads: uploadsProp, onOpenRunningRun, contextUsage, cachedPromptTokens, supersedeBanner, supersedeNotice, conversationSelections = [], onRemoveConversationSelection, onClearConversationSelections, codeComments = [], onRemoveCodeComment, onClearCodeComments, webElements = [], onRemoveWebElement, onClearWebElements, contextBudgetNotice }: { agents: AgentSummary[]; selectedAgentId?: string; sessionId?: string; activeRunId?: string; cancelling?: boolean; /** S2b：最近一次 Run 的实测上下文；undefined 表示无 Run，null 表示等待用量。 */ contextUsage?: ContextUsage | null; /** S2b：同一 Run 的 tokenSummary.cachedPromptTokens；0 也要如实显示。 */ cachedPromptTokens?: number | null; onCancelRun?(runId: string): void; /** T-20261210-86 运行中加入指导；结果映射与清空由本组件负责。 */ onInjectRun?(runId: string, text: string): Promise<InjectRunResult>; onSelect(agentId: string): void; onCreateSession?(): void; submitting: boolean; onSubmit(task: string, fileIds?: string[], sessionIdOverride?: string): Promise<SendRunOutcome>; /** 打开 409 RUN_IN_PROGRESS 返回的已有任务；缺省用整页跳转兜底。 */ onOpenRunningRun?(path: string): void; /** 空会话首次发送前创建会话；返回 undefined 表示创建失败。 */ onEnsureSession?(): Promise<string | undefined>; /** 发送点击即触发，随真实阶段更新待启动反馈。 */ onSendPending?(task: string, stage: PendingRunStage, attachments: PendingAttachmentInfo[]): void; onSendPendingCancelled?(): void; suggestedTask?: string; onSuggestedTaskUsed?(): void; /** T-20261210-97：首页建议填入后把焦点移到文本域；只变聚焦，不改控件结构。 */ focusInputToken?: number; draftKey?: string; /** 受控草稿：由 ComposerProvider 持有，跨会话切换不丢。 */ draft?: string; onDraftChange?(value: string): void; /** 受控草稿未能写入 sessionStorage 时给出就地提示。 */ draftPersistence?: DraftPersistence; uploads?: ReturnType<typeof useAttachmentUploads>; /** T-20261212-148：编辑并重跑进入后的一次性内联模式条。 */ supersedeBanner?: { text: string; dismissLabel: string; onDismiss(): void }; /** T-20261212-148：重新生成/回退等非草稿错误或状态提示。 */ supersedeNotice?: { tone: 'info' | 'warning' | 'error'; text: string }; /** T-20261214-181：当前会话已引用的对话片段；只序列化进 prompt，不新增请求字段。 */ conversationSelections?: readonly ConversationSelectionAttachment[]; onRemoveConversationSelection?(id: string): void; onClearConversationSelections?(): void; codeComments?: readonly CodeCommentAttachment[]; onRemoveCodeComment?(id: string): void; onClearCodeComments?(): void; /** T-20261214-193：网页元素只在 prompt 尾块序列化，不新增请求字段。 */ webElements?: readonly WebElementAttachment[]; onRemoveWebElement?(id: string): void; onClearWebElements?(): void; /** 三类上下文合计超 24 条/24k 序列化长度的原因。 */ contextBudgetNotice?: string }) {
  const [internalTask, setInternalTask] = useState(() => readDraft(draftKey));
  const controlledDraft = draft !== undefined;
  const task = controlledDraft ? draft : internalTask;
  const updateTask = useCallback((value: string) => {
    if (controlledDraft) { onDraftChange?.(value); return; }
    setInternalTask(value);
    writeDraft(draftKey, value);
  }, [controlledDraft, draftKey, onDraftChange]);
  const [slowCancel, setSlowCancel] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  // T-20261210-86：运行中指导的提交态与就地提示（不写入对话，不伪造 Run 事件）。
  const [injecting, setInjecting] = useState(false);
  const [injectNotice, setInjectNotice] = useState<{ tone: 'info' | 'warning' | 'error'; text: string }>();
  const injectingRef = useRef(false);
  // composer 区域拖拽：用计数器抵消子元素间 dragenter/dragleave 的抖动。
  const [draggingFiles, setDraggingFiles] = useState(false);
  const dragDepth = useRef(0);
  // 409 RUN_IN_PROGRESS 的已有任务身份；仅在有 details 时提供“打开”入口。
  const [runConflict, setRunConflict] = useState<AppErrorDetails>();
  const [agentMenuOpen, setAgentMenuOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  // T-20261211-120：B · 按需展开格式行；默认折叠，展开行位于 textarea 与底部动作行之间。
  const [formatOpen, setFormatOpen] = useState(false);
  const formatRowId = useId();
  const formatTriggerRef = useRef<HTMLButtonElement>(null);
  const formatToolbarRef = useRef<MarkdownFormatToolbarHandle>(null);
  const focusFormatOnOpenRef = useRef(false);
  const composingRef = useRef(false);
  const savedSelectionRef = useRef({ start: 0, end: 0 });
  /** T-20261214-197：区分“从未聚焦过”与“光标在 0”，无记录时语音插末尾。 */
  const selectionKnownRef = useRef(false);
  const pendingSelectionRef = useRef<{ start: number; end: number; scrollTop: number; focus?: boolean } | null>(null);
  const [selectionRestoreTick, setSelectionRestoreTick] = useState(0);
  const [live, setLive] = useState<{ id: number; text: string }>({ id: 0, text: '' });
  const agentPickerRef = useRef<HTMLDivElement>(null);
  const agentTriggerRef = useRef<HTMLButtonElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const toolsTriggerRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const taskInputRef = useRef<HTMLTextAreaElement>(null);
  // T-20261214-176：停止按钮会原地变成发送按钮并保留焦点；它是 composer 自身动作，
  // 收到“停止已确认”的聚焦请求时应把焦点让给输入框，而不是被当成用户已移开焦点。
  const actionButtonRef = useRef<HTMLButtonElement>(null);
  const filesPanelRef = useRef<HTMLDivElement>(null);
  const filesButtonRef = useRef<HTMLButtonElement>(null);
  const [filesOpen, setFilesOpen] = useState(false);
  const [existingFiles, setExistingFiles] = useState<ConversationFile[]>([]);
  const [selectedExisting, setSelectedExisting] = useState<string[]>([]);
  const [fileError, setFileError] = useState<string>();
  const [previewFile, setPreviewFile] = useState<ConversationFile>();
  // 空会话首次发送时创建的会话：上传失败后重试复用，不重复建会话。
  const [createdSessionId, setCreatedSessionId] = useState<string>();
  // 独立挂载时使用内部队列；工作台内由 ComposerProvider 注入队列，切会话不重建 Provider。
  const internalUploads = useAttachmentUploads(sessionId);
  const uploads = uploadsProp ?? internalUploads;
  const hasFileAccess = Boolean(sessionId);
  const queued = uploads.order.map((id) => uploads.queue[id]).filter((item) => Boolean(item));
  const blockedByUpload = queued.some((item) => item.status === 'pending' || item.status === 'uploading' || item.status === 'error');
  // 新上传和会话已有文件分开管理；发送时只按用户选择顺序合并去重后的 READY fileId。
  const queuedFileIds = queued.filter((item) => item.status === 'success' && item.uploadedFile?.status === 'READY')
    .map((item) => item.uploadedFile!.fileId);
  const selectedFileIds = [...queuedFileIds, ...selectedExisting.filter((id) => !queuedFileIds.includes(id))];
  const selectedExistingFiles = existingFiles.filter((file) => selectedExisting.includes(file.fileId));
  const hasStagedAttachments = !hasFileAccess && queued.some((item) => item.status === 'staged');
  const selectableAgents = useMemo(() => agents.filter((agent) => agent.availability === 'AVAILABLE'), [agents]);
  const selectedAgent = selectableAgents.find((agent) => agent.agentId === selectedAgentId);

  /** pending 气泡的附件只读摘要：阶段变化时按真实状态展示，不暴露 fileId。 */
  const pendingAttachments = (stage: PendingRunStage): PendingAttachmentInfo[] => {
    const fromQueue = queued.map((item) => {
      let status: string;
      if (stage === 'starting-agent' && (item.status === 'staged' || item.status === 'uploading' || item.status === 'success')) status = '已就绪';
      else if (item.status === 'staged') status = stage === 'preparing-session' ? '待发送' : '上传中';
      else if (item.status === 'uploading') status = '上传中';
      else if (item.status === 'success') status = '已就绪';
      else if (item.status === 'error') status = '上传失败';
      else status = '等待上传';
      return { name: item.file.name, status };
    });
    return [...fromQueue, ...selectedExistingFiles.map((file) => ({ name: file.name, status: '已就绪' }))];
  };
  /** 待启动气泡基于完整序列化任务解析可见正文/两类上下文数量，不把协议尾块带进主对话。 */
  const pendingDisplayTask = (): string => {
    const parsed = parsePromptContexts(serializePromptContexts(
      task.slice(0, TASK_MAX_LENGTH), conversationSelections, codeComments, webElements,
    ));
    const visible = parsed.visibleContent.trim();
    if (visible) return visible;
    const counts: string[] = [];
    if (parsed.conversationSelections.length > 0) counts.push(`引用 ${parsed.conversationSelections.length} 段对话`);
    if (parsed.codeCommentAttachments.length > 0) counts.push(`${parsed.codeCommentAttachments.length} 条代码评论`);
    if (parsed.webElementAttachments.length > 0) counts.push(`${parsed.webElementAttachments.length} 个网页元素`);
    return counts.join(' · ');
  };
  const notifyPending = (stage: PendingRunStage) => onSendPending?.(pendingDisplayTask(), stage, pendingAttachments(stage));

  const refreshFiles = useCallback(async () => {
    if (!hasFileAccess) return;
    try { setExistingFiles(await conversationFileApi.list(sessionId)); setFileError(undefined); }
    catch (cause) { setFileError(cause instanceof Error ? cause.message : '无法加载会话文件。'); }
  }, [hasFileAccess, sessionId]);

  useEffect(() => {
    setExistingFiles([]);
    setSelectedExisting([]);
    setFilesOpen(false);
    setPreviewFile(undefined);
    setNotice(undefined);
    setError(undefined);
    setRunConflict(undefined);
    setInjectNotice(undefined);
    setInjecting(false);
    injectingRef.current = false;
    setCreatedSessionId(undefined);
    setFormatOpen(false);
    composingRef.current = false;
  }, [sessionId]);

  useEffect(() => { if (filesOpen) void refreshFiles(); }, [filesOpen, refreshFiles]);

  // 停止请求 2 秒仍未收到终态：保持停止中并允许再次点击（幂等）。
  useEffect(() => {
    if (!cancelling) { setSlowCancel(false); return; }
    setSlowCancel(false);
    const timer = window.setTimeout(() => setSlowCancel(true), 2000);
    return () => window.clearTimeout(timer);
  }, [cancelling]);

  useEffect(() => {
    if (!filesOpen) return;
    const close = (event: MouseEvent) => {
      if (!filesPanelRef.current?.contains(event.target as Node) && !filesButtonRef.current?.contains(event.target as Node)) setFilesOpen(false);
    };
    const onEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setFilesOpen(false); };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onEscape);
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('keydown', onEscape); };
  }, [filesOpen]);

  // 草稿键变化（如从历史会话切回新对话）时恢复对应本地草稿；受控草稿由 Provider 管理。
  useEffect(() => {
    if (controlledDraft) return;
    setInternalTask(readDraft(draftKey));
  }, [controlledDraft, draftKey]);

  useEffect(() => {
    if (!suggestedTask) return;
    updateTask(suggestedTask);
    setError(undefined);
    setRunConflict(undefined);
    setNotice('已把建议提示填入输入框，可以直接编辑后发送。');
    onSuggestedTaskUsed?.();
  }, [onSuggestedTaskUsed, suggestedTask, updateTask]);

  // T-20261210-97：首页建议填入后聚焦文本域并把光标放到末尾。
  // 用 token 而不是 suggestedTask 触发，避免已有会话页复用本组件时行为变化；
  // 延迟一个事件循环，等待受控草稿提交完成后再读 value 定位光标。
  useEffect(() => {
    if (!focusInputToken) return;
    const timer = window.setTimeout(() => {
      const element = taskInputRef.current;
      if (!element) return;
      element.focus();
      const end = element.value.length;
      element.setSelectionRange(end, end);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [focusInputToken]);

  // HITL Dock 回答成功/停止后把焦点交还输入框：事件覆盖已挂载场景，token 覆盖同帧替换场景。
  // 短重试等待 Dock/自动打开的检查器完成同一批提交；一旦用户已把焦点移到别的控件就停止，不抢焦点。
  useEffect(() => {
    let frame: number | undefined;
    let cancelled = false;
    let attempts = 0;

    const attempt = () => {
      if (cancelled) return;
      const element = taskInputRef.current;
      const active = document.activeElement;
      const userMovedAway = active instanceof HTMLElement
        && active !== document.body && active !== element && active !== actionButtonRef.current;
      if (userMovedAway) return;
      if (element && element.isConnected && !element.disabled && !element.readOnly) {
        element.focus({ preventScroll: true });
        if (document.activeElement === element) {
          const end = element.value.length;
          element.setSelectionRange(end, end);
          return;
        }
      }
      attempts += 1;
      if (attempts <= 30) frame = window.requestAnimationFrame(attempt);
    };

    const focusComposer = () => {
      if (cancelled) return;
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      attempts = 0;
      frame = window.requestAnimationFrame(attempt);
    };
    window.addEventListener(COMPOSER_FOCUS_EVENT, focusComposer);
    const timer = consumeComposerFocusRequest() ? window.setTimeout(focusComposer, 0) : undefined;
    return () => {
      cancelled = true;
      window.removeEventListener(COMPOSER_FOCUS_EVENT, focusComposer);
      if (timer) window.clearTimeout(timer);
      if (frame !== undefined) window.cancelAnimationFrame(frame);
    };
  }, []);

  // T-20261212-148：Esc 取消“编辑并重跑”模式，不发送；对话框打开时由对话框自己处理 Esc。
  useEffect(() => {
    if (!supersedeBanner) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('[role="dialog"]')) return;
      event.preventDefault();
      supersedeBanner.onDismiss();
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [supersedeBanner]);

  useEffect(() => {
    if (!agentMenuOpen) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!agentPickerRef.current?.contains(event.target as Node)) setAgentMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const root = agentPickerRef.current;
      const active = document.activeElement;
      const ownsFocus = Boolean(root && (root.contains(active)
        || (event.target instanceof Node && root.contains(event.target))));
      // 其他顶层浮层（对话框/账号菜单/tools panel）拥有焦点时交给它们。
      if (!ownsFocus && document.querySelector('[role="dialog"], .wb-menu[role="menu"], .wb-tools-panel')) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      setAgentMenuOpen(false);
      agentTriggerRef.current?.focus({ preventScroll: true });
    };
    window.addEventListener('mousedown', closeOnOutsideClick);
    window.addEventListener('keydown', closeOnEscape, true);
    return () => {
      window.removeEventListener('mousedown', closeOnOutsideClick);
      window.removeEventListener('keydown', closeOnEscape, true);
    };
  }, [agentMenuOpen]);

  useEffect(() => {
    if (!toolsOpen) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!toolsRef.current?.contains(event.target as Node)) setToolsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const root = toolsRef.current;
      const active = document.activeElement;
      const ownsFocus = Boolean(root && (root.contains(active)
        || (event.target instanceof Node && root.contains(event.target))));
      // 对话框/账号菜单/Agent picker 在上层时不抢 Esc。
      if (!ownsFocus && document.querySelector('[role="dialog"], .wb-menu[role="menu"], [role="listbox"]')) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      setToolsOpen(false);
      toolsTriggerRef.current?.focus({ preventScroll: true });
    };
    window.addEventListener('mousedown', closeOnOutsideClick);
    window.addEventListener('keydown', closeOnEscape, true);
    return () => {
      window.removeEventListener('mousedown', closeOnOutsideClick);
      window.removeEventListener('keydown', closeOnEscape, true);
    };
  }, [toolsOpen]);

  // 键盘展开后把焦点送进格式行；鼠标展开保持 textarea 焦点。
  useEffect(() => {
    if (!formatOpen || !focusFormatOnOpenRef.current) return;
    focusFormatOnOpenRef.current = false;
    formatToolbarRef.current?.focusFirst();
  }, [formatOpen]);

  // Esc 收起格式行：焦点原本在触发按钮/行内时回到触发按钮，在输入区时保持输入区。
  useEffect(() => {
    if (!formatOpen) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const active = document.activeElement;
      const row = document.getElementById(formatRowId);
      const focusWasInside = active === formatTriggerRef.current || Boolean(row?.contains(active));
      setFormatOpen(false);
      if (focusWasInside) formatTriggerRef.current?.focus();
    };
    document.addEventListener('keydown', onEscape);
    return () => document.removeEventListener('keydown', onEscape);
  }, [formatOpen, formatRowId]);

  // React 受控提交可能把光标移到末尾；在 layout effect 里恢复选区与 scrollTop。
  useLayoutEffect(() => {
    const pending = pendingSelectionRef.current;
    if (!pending) return;
    pendingSelectionRef.current = null;
    const element = taskInputRef.current;
    if (!element) return;
    // 语音 final 插入不抢焦点；格式/撤销/取消仍显式归还焦点。
    if (pending.focus !== false) element.focus();
    element.setSelectionRange(pending.start, pending.end);
    element.scrollTop = pending.scrollTop;
    savedSelectionRef.current = { start: pending.start, end: pending.end };
  }, [selectionRestoreTick]);

  /** 记录 textarea 最后选区；键盘把焦点移出输入框后仍能按原选区插入。 */
  function rememberSelection() {
    const element = taskInputRef.current;
    if (!element) return;
    savedSelectionRef.current = { start: element.selectionStart ?? 0, end: element.selectionEnd ?? 0 };
    selectionKnownRef.current = true;
  }

  /** aria-live 播报一次；用自增 id 让相同文案重复动作也能重新播报。 */
  function announce(text: string) {
    setLive((current) => ({ id: current.id + 1, text }));
  }

  /** T-20261214-197 语音输入：只产生纯文本草稿，不自动发送、不新增请求字段。 */
  const voice = useSpeechRecognition({
    value: task,
    inputRef: taskInputRef,
    sessionKey: sessionId,
    maxLength: TASK_MAX_LENGTH,
    getSavedSelection: () => (selectionKnownRef.current ? savedSelectionRef.current : null),
    isComposing: () => composingRef.current,
    announce,
    onDraftChange: (next, caret, focus) => {
      updateTask(next);
      savedSelectionRef.current = { start: caret, end: caret };
      selectionKnownRef.current = true;
      pendingSelectionRef.current = {
        start: caret,
        end: caret,
        scrollTop: taskInputRef.current?.scrollTop ?? 0,
        focus,
      };
      setSelectionRestoreTick((tick) => tick + 1);
    },
  });

  function applyFormat(kind: MarkdownFormatKind) {
    const element = taskInputRef.current;
    if (!element || element.disabled || element.readOnly) return;
    // 归档只读用 fieldset disabled 表达；显式再挡一次，避免合成事件绕过原生禁用。
    if (element.closest('fieldset[disabled]')) return;
    // IME 组合期间静默忽略：不插入、不播报、不打断组合。
    if (composingRef.current) return;

    const value = element.value;
    let start = savedSelectionRef.current.start;
    let end = savedSelectionRef.current.end;
    if (document.activeElement === element) {
      start = element.selectionStart ?? start;
      end = element.selectionEnd ?? end;
    }
    start = Math.max(0, Math.min(start, value.length));
    end = Math.max(start, Math.min(end, value.length));

    const edit = computeMarkdownEdit(value, start, end, kind);
    if (applyMarkdownEdit(value, edit).length > TASK_MAX_LENGTH) {
      announce(MARKDOWN_LIMIT_MESSAGE);
      return;
    }

    const scrollTop = element.scrollTop;
    if (!insertTextIntoTextarea(element, edit)) {
      announce(MARKDOWN_FAILURE_MESSAGE);
      return;
    }
    pendingSelectionRef.current = { start: edit.selectionStart, end: edit.selectionEnd, scrollTop };
    setSelectionRestoreTick((tick) => tick + 1);
    announce(edit.message);
  }

  function toggleFormat(event: ReactMouseEvent<HTMLButtonElement>) {
    if (event.currentTarget.closest('fieldset[disabled]')) return;
    const keyboard = event.detail === 0;
    if (!formatOpen) {
      focusFormatOnOpenRef.current = keyboard;
      setFormatOpen(true);
      return;
    }
    const focusWasTrigger = document.activeElement === formatTriggerRef.current;
    setFormatOpen(false);
    // 鼠标关闭时焦点原本在输入区，保持不动；键盘关闭时回到触发按钮。
    if (keyboard || focusWasTrigger) formatTriggerRef.current?.focus();
  }

  /** 上传仍在进行或已失败时阻止发送；请求失败保留消息与附件，方便用户重试。 */
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting || activeRunId) return;
    if (!selectedAgentId) { setError('请选择一个可用 Agent 后再发送消息。'); return; }
    const hasSelections = conversationSelections.length > 0;
    const hasCodeComments = codeComments.length > 0;
    const hasWebElements = webElements.length > 0;
    if (!task.trim() && !hasSelections && !hasCodeComments && !hasWebElements) { setError('请输入消息或引用一段对话。'); return; }
    setError(undefined);
    setNotice(undefined);
    setRunConflict(undefined);
    if (blockedByUpload) { setError('请先完成、重试或移除待上传文件。'); return; }
    notifyPending(hasStagedAttachments ? 'preparing-session' : 'starting-agent');
    try {
      let targetSessionId: string | undefined;
      let fileIds = selectedFileIds;
      // 空会话带附件：按产品决定的顺序先建会话，再上传待发送附件，全部 READY 后才启动 Run。
      if (!hasFileAccess && queued.length > 0) {
        const ensured = createdSessionId ?? await onEnsureSession?.();
        if (!ensured) {
          setError('无法创建会话，消息和附件已保留，请重试。');
          onSendPendingCancelled?.();
          return;
        }
        setCreatedSessionId(ensured);
        if (hasStagedAttachments) notifyPending('uploading-attachments');
        const pending = await uploads.uploadPending(ensured);
        if (!pending.ok) {
          // 不启动 Run；附件保留为失败项，发送按钮按 blockedByUpload 禁用，可用重试恢复。
          setError('附件上传失败，消息和附件已保留，请重试。');
          onSendPendingCancelled?.();
          return;
        }
        notifyPending('starting-agent');
        targetSessionId = ensured;
        fileIds = pending.fileIds;
      }
      // T-20261214-181/185/193：正文截到现有上限 → 对话选段 → 代码评论 → 网页元素；
      // 上下文尾块不参与正文配额，仍不新增请求字段。
      const outboundTask = serializePromptContexts(
        task.slice(0, TASK_MAX_LENGTH), conversationSelections, codeComments, webElements,
      );
      // 步数预算由服务端决定，前端不传 maxStep；沿用当前会话时不传 sessionIdOverride。
      const outcome = targetSessionId
        ? await onSubmit(outboundTask, fileIds.length ? fileIds : undefined, targetSessionId)
        : fileIds.length
          ? await onSubmit(outboundTask, fileIds)
          : await onSubmit(outboundTask);
      // 409 RUN_IN_PROGRESS：保留草稿，展示已有任务身份而不是通用“发送失败”。
      if (typeof outcome === 'object' && outcome !== null && !outcome.ok) {
        onSendPendingCancelled?.();
        if (outcome.conflict) { setRunConflict(outcome.conflict); return; }
        // 替代失败由页面给出按 409/422 区分的可读文案；通用兜底不得吞掉具体原因。
        setError(outcome.message ?? '发送失败，消息和附件已保留，请重试。');
        return;
      }
      if (outcome === false) { onSendPendingCancelled?.(); setError('发送失败，消息和附件已保留，请重试。'); return; }
      updateTask('');
      voice.reset();
      onClearConversationSelections?.();
      onClearCodeComments?.();
      onClearWebElements?.();
      setSelectedExisting([]);
      uploads.clearSucceeded();
    } catch (cause) {
      onSendPendingCancelled?.();
      setError(cause instanceof Error ? cause.message : '发送失败，消息和附件已保留。');
    }
  }

  /**
   * T-20261210-86：明确点击才提交，Enter 永不触发（避免把普通草稿误当指导）。
   * queued 才清空；其余模式/失败一律保留文字，并用非成功样式就地提示。
   */
  async function injectGuidance() {
    if (injectingRef.current || !activeRunId) return;
    const text = task.trim();
    if (!text || !onInjectRun) return;
    injectingRef.current = true;
    setInjecting(true);
    setInjectNotice(undefined);
    try {
      // 指导沿用原有 trim 语义；引用只作为尾块附加，不把用户正文两端的空白带进指导。
      const result = await onInjectRun(activeRunId, serializePromptContexts(
        text.slice(0, TASK_MAX_LENGTH), conversationSelections, codeComments, webElements,
      ));
      if (result.mode === 'queued') {
        if (!result.accepted) {
          setInjectNotice({ tone: 'warning', text: result.message || '指导未加入，请稍后重试。' });
          return;
        }
        updateTask('');
        voice.reset();
        onClearConversationSelections?.();
        onClearCodeComments?.();
        onClearWebElements?.();
        setInjectNotice({ tone: 'info', text: '指导已加入，将在下一步生效。' });
        return;
      }
      if (result.mode === 'new_run') {
        setInjectNotice({ tone: 'warning', text: '当前运行已结束，可作为新消息发送。' });
        return;
      }
      if (result.mode === 'cancelling') {
        setInjectNotice({ tone: 'warning', text: '正在停止，未加入指导。' });
        return;
      }
      if (result.mode === 'waiting_user_input') {
        setInjectNotice({ tone: 'warning', text: '正在等待你的回答，请先回答。' });
        return;
      }
      setInjectNotice({ tone: 'warning', text: result.message || '指导未加入，请稍后重试。' });
    } catch (cause) {
      const failure = toAppError(cause);
      if (failure.status === 404 || failure.code === 'NOT_FOUND') {
        setInjectNotice({ tone: 'warning', text: '运行不存在或已结束，已刷新状态。' });
      } else if (failure.status === 400 || failure.code === 'VALIDATION_FAILED') {
        setInjectNotice({ tone: 'error', text: '指导内容无效，请修改后重试。' });
      } else if (failure.status === 0 || failure.code === 'NETWORK_ERROR') {
        setInjectNotice({ tone: 'error', text: '网络不可用，指导未加入，文字已保留，可重试。' });
      } else {
        setInjectNotice({ tone: 'error', text: '加入指导失败，文字已保留，可重试。' });
      }
    } finally {
      injectingRef.current = false;
      setInjecting(false);
    }
  }

  /**
   * 输入区键盘工作流：
   * - Enter：无运行中时发送；有 activeRunId 时明确不发送并提示键盘路径。
   * - Ctrl/Cmd+Enter：仅运行中切换为“加入指导”，不改普通换行语义。
   * - Backspace：输入为空且光标在开头时移除最后一个待发送附件，不删正常文本。
   */
  function handleComposerKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    const native = event.nativeEvent;
    if (native.isComposing || composingRef.current) return;
    const modified = event.ctrlKey || event.metaKey;

    if (event.key === 'Enter' && modified) {
      if (!activeRunId) return;
      event.preventDefault();
      if (task.trim()) void injectGuidance();
      else announce('输入内容后，按 Ctrl/Cmd+Enter 加入指导。');
      return;
    }

    if (event.key === 'Enter' && !event.shiftKey) {
      if (activeRunId) {
        event.preventDefault();
        if (task.trim()) {
          setInjectNotice({ tone: 'info', text: '运行中：Enter 不会发送消息；点击“加入指导”或按 Ctrl/Cmd+Enter。' });
        }
        return;
      }
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
      return;
    }

    if (event.key === 'Backspace' && !modified && !event.altKey && task.length === 0 && queued.length > 0) {
      const start = event.currentTarget.selectionStart ?? 0;
      const end = event.currentTarget.selectionEnd ?? 0;
      if (start !== 0 || end !== 0) return;
      event.preventDefault();
      const last = queued[queued.length - 1];
      uploads.remove(last.id);
      announce(`已移除附件 ${last.file.name}`);
    }
  }

  function chooseFiles(event: ChangeEvent<HTMLInputElement>) {
    uploads.add(Array.from(event.target.files ?? []));
    event.target.value = '';
  }

  /** 只对文件拖拽显示投放层；选中文本等非文件拖拽完全放行。 */
  function dragHasFiles(event: DragEvent<HTMLFormElement>) {
    return Array.from(event.dataTransfer?.types ?? []).includes('Files');
  }

  function handleDragEnter(event: DragEvent<HTMLFormElement>) {
    if (!dragHasFiles(event)) return;
    // 必须 preventDefault，浏览器才会把 drop 交给 composer 而不是直接打开文件。
    event.preventDefault();
    dragDepth.current += 1;
    setDraggingFiles(true);
  }

  function handleDragOver(event: DragEvent<HTMLFormElement>) {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  }

  function handleDragLeave() {
    // dragleave 的 dataTransfer.types 在部分浏览器离开时不可读，因此只按计数器收敛。
    if (dragDepth.current === 0) return;
    dragDepth.current -= 1;
    if (dragDepth.current === 0) setDraggingFiles(false);
  }

  function handleDrop(event: DragEvent<HTMLFormElement>) {
    const files = Array.from(event.dataTransfer?.files ?? []);
    const isFileDrag = files.length > 0 || dragHasFiles(event);
    dragDepth.current = 0;
    setDraggingFiles(false);
    if (!isFileDrag) return;
    event.preventDefault();
    if (files.length > 0) uploads.add(files);
  }

  /** 有文件就入队；不 preventDefault，剪贴板同时携带文本时仍按浏览器默认插入。 */
  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(event.clipboardData?.files ?? []);
    if (files.length === 0) return;
    uploads.add(files);
  }

  async function removeSessionFile(file: ConversationFile) {
    try {
      await conversationFileApi.remove(sessionId, file.fileId);
      setExistingFiles((current) => current.map((item) => item.fileId === file.fileId ? { ...item, status: 'REMOVED', downloadSupported: false, preview: null } : item));
      setSelectedExisting((current) => current.filter((id) => id !== file.fileId));
    } catch (cause) { setFileError(cause instanceof Error ? cause.message : '移除文件失败。'); }
  }

  function selectAgent(agentId: string) {
    onSelect(agentId);
    setAgentMenuOpen(false);
    setError(undefined);
    // T-229：options 随菜单卸载后焦点不能落回 BODY，归还到可见 trigger。
    agentTriggerRef.current?.focus({ preventScroll: true });
  }

  // 有活跃 Run 且输入非空才出现“加入指导”；首页无 activeRunId 时不渲染。
  const showInjectAction = Boolean(activeRunId) && Boolean(task.trim());
  const conflictPath = activeRunPath(runConflict);
  const openRunningRun = () => {
    if (!conflictPath) return;
    if (onOpenRunningRun) onOpenRunningRun(conflictPath);
    else window.location.assign(conflictPath);
  };

  return <form className="wb-composer" onSubmit={submit}
    onDragEnter={handleDragEnter} onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop}>
    <div className="wb-composer-box">
      {draggingFiles && <div className="wb-composer-drop" role="status" aria-live="polite">
        <Paperclip size={16} aria-hidden="true" /><span>松开以上传文件</span>
      </div>}
      {supersedeBanner && <button type="button" className="wb-supersede-banner"
        aria-label={supersedeBanner.dismissLabel} title={supersedeBanner.dismissLabel}
        onClick={supersedeBanner.onDismiss}>
        <Pencil size={15} aria-hidden="true" />
        <span>{supersedeBanner.text}</span>
        <X size={14} aria-hidden="true" />
      </button>}
      <PromptContextChips selections={conversationSelections} codeComments={codeComments}
        webElements={webElements} onRemove={onRemoveConversationSelection}
        onRemoveCodeComment={onRemoveCodeComment} onRemoveWebElement={onRemoveWebElement} />
      <Textarea ref={taskInputRef} id="task-input" label="消息" hideLabel bare value={task} rows={2} maxLength={TASK_MAX_LENGTH}
        showCount={task.length >= TASK_COUNT_THRESHOLD} placeholder="输入问题或任务…"
        aria-keyshortcuts={activeRunId ? 'Control+Enter Meta+Enter' : undefined}
        onChange={(event) => { updateTask(event.target.value.slice(0, TASK_MAX_LENGTH)); setNotice(undefined); setInjectNotice(undefined); }}
        onPaste={handlePaste}
        onFocus={rememberSelection}
        onSelect={rememberSelection}
        onKeyUp={rememberSelection}
        onMouseUp={rememberSelection}
        onBlur={rememberSelection}
        onCompositionStart={() => { composingRef.current = true; }}
        onCompositionEnd={() => { composingRef.current = false; rememberSelection(); voice.handleCompositionEnd(); }}
        onKeyDown={handleComposerKeyDown} />
      <VoiceStrip voice={voice} />
      {queued.length > 0 && <div className="wb-uploads" aria-label="本轮附件">
        {queued.map((item) => <div className={`wb-upload ${item.status === 'error' ? 'wb-upload-error' : ''}`} key={item.id}>
          <FileText size={14} /><span>{item.file.name}</span>
          <small>{item.status === 'uploading' ? `${item.progress}%` : item.status === 'staged' ? '待发送' : item.status === 'pending' ? '等待上传' : item.status === 'success' ? '已就绪' : item.error}</small>
          {item.status === 'error' && !isAttachmentValidationError(item.error) && <IconButton size="sm" label={`重试 ${item.file.name}`} title="重试上传" onClick={() => uploads.retry(item.id, createdSessionId)}><RefreshCw size={14} aria-hidden="true" /></IconButton>}
          <IconButton size="sm" label={`移除本轮附件 ${item.file.name}`} title="移除本轮附件" onClick={() => uploads.remove(item.id)}><X size={14} aria-hidden="true" /></IconButton>
        </div>)}
      </div>}
      {hasStagedAttachments && <InlineNotice tone="info">附件将在发送时上传，刷新页面会丢失。</InlineNotice>}
      {controlledDraft && draftPersistence && !draftPersistence.persisted
        && <InlineNotice tone="info">{draftPersistenceMessage(draftPersistence)}</InlineNotice>}
      {filesOpen && <div ref={filesPanelRef} className="wb-composer-files-panel" role="region" aria-label="会话文件">
        {!hasFileAccess ? <div className="wb-composer-files-empty">此历史会话没有文件访问凭据。{onCreateSession && <button type="button" onClick={() => onCreateSession()}>新建对话</button>}</div> : <>
          <div className="wb-composer-files-heading"><strong>会话文件</strong><button type="button" onClick={() => fileInputRef.current?.click()}><Paperclip size={14} />上传</button></div>
          {fileError && <p role="alert" className="field-error">{fileError}</p>}
          {existingFiles.filter((file) => !queuedFileIds.includes(file.fileId)).length === 0 && <p className="wb-composer-files-empty">暂无可复用文件</p>}
          {existingFiles.filter((file) => !queuedFileIds.includes(file.fileId)).map((file) => <div className="wb-composer-existing-file" key={file.fileId}>
            <label><input type="checkbox" checked={selectedExisting.includes(file.fileId)} disabled={file.status !== 'READY'} onChange={(event) => setSelectedExisting((current) => event.target.checked ? [...current, file.fileId] : current.filter((id) => id !== file.fileId))} />
              <span className="wb-composer-file-name">{file.name}</span><small>{file.status === 'READY' ? `${file.size.toLocaleString()} B` : file.status === 'REMOVED' ? '已移除' : '不可用'}</small></label>
            {file.status === 'READY' && <button type="button" title="查看文件" aria-label={`查看 ${file.name}`} onClick={() => setPreviewFile(file)}><FileText size={15} /></button>}
            {file.status === 'READY' && <button type="button" title="移除会话文件" aria-label={`移除会话文件 ${file.name}`} onClick={() => { void removeSessionFile(file); }}><Trash2 size={15} /></button>}
          </div>)}
        </>}
      </div>}
      <MarkdownFormatToolbar ref={formatToolbarRef} id={formatRowId} open={formatOpen} onFormat={applyFormat} />
      <div className="wb-composer-bar">
        <input ref={fileInputRef} type="file" multiple hidden onChange={chooseFiles} aria-label="选择附件" />
        <div className="wb-composer-tools" ref={toolsRef}>
          <MarkdownFormatTrigger ref={formatTriggerRef} open={formatOpen} controls={formatRowId} onClick={toggleFormat} />
          <IconButton ref={toolsTriggerRef} size="sm" label="更多操作" aria-expanded={toolsOpen} aria-haspopup="true" onClick={() => {
            const next = !toolsOpen;
            setToolsOpen(next);
            if (next) setAgentMenuOpen(false);
          }}><Plus size={16} aria-hidden="true" /></IconButton>
          {toolsOpen && <div className="wb-tools-panel" role="group" aria-label="更多操作">
            <button className="composer-tool-chip" type="button" aria-label="附件" title="上传附件" onClick={() => { setToolsOpen(false); fileInputRef.current?.click(); }}><Paperclip size={15} /><span>附件</span>{queued.length > 0 && <small>{queued.length}</small>}</button>
            <button ref={filesButtonRef} className="composer-tool-chip" type="button" aria-expanded={filesOpen} aria-label="会话文件" title="选择已有会话文件" onClick={() => { setFilesOpen((open) => !open); setToolsOpen(false); }}><FolderOpen size={15} /><span>会话文件</span>{selectedExisting.length > 0 && <small>{selectedExisting.length}</small>}</button>
            <div className="wb-menu-sep" />
            <BrowserRelayControl />
            <AgentBrowserControl />
            <VoiceMoreHint voice={voice} />
          </div>}
          <VoiceEntry voice={voice} />
          <div className="wb-agent-picker" ref={agentPickerRef}>
            <Button ref={agentTriggerRef} className="wb-agent-picker-trigger" size="sm" variant="ghost" aria-haspopup="listbox" aria-expanded={agentMenuOpen} onClick={() => {
              const next = !agentMenuOpen;
              setAgentMenuOpen(next);
              if (next) setToolsOpen(false);
            }} disabled={selectableAgents.length === 0}>
              <Bot size={15} aria-hidden="true" />
              <span>{selectedAgent ? selectedAgent.name : '选择可用 Agent'}</span>
              <ChevronDown size={14} aria-hidden="true" />
            </Button>
            {agentMenuOpen && <div className="wb-agent-picker-menu" role="listbox" aria-label="选择可用 Agent">
              <div className="wb-agent-picker-menu-title">选择可用 Agent</div>
              {selectableAgents.length === 0 && <div className="wb-agent-picker-empty">当前没有可用 Agent</div>}
              {selectableAgents.map((agent) => {
                const selected = agent.agentId === selectedAgentId;
                return <button className={`wb-agent-picker-option ${selected ? 'wb-agent-picker-option-selected' : ''}`} type="button" role="option" aria-selected={selected} key={agent.agentId} onClick={() => selectAgent(agent.agentId)}>
                  <span className="wb-agent-option-mark"><Bot size={17} /></span>
                  <span className="wb-agent-option-copy"><strong>{agent.name}</strong><small>{agentStrategyLabel(agent)}</small></span>
                  {selected && <Check className="wb-agent-option-check" size={18} />}
                </button>;
              })}
            </div>}
          </div>
          <CapabilityMenu variant="compact" placement="up" className="wb-composer-capability" />
          <span className="wb-composer-hint">{activeRunId
            ? (showInjectAction ? 'Ctrl/Cmd+Enter 加入指导' : '运行中')
            : 'Enter 发送'}</span>
        </div>
        {/* T-86 390 修复：指导/停止独立成动作行，窄屏换到第二行，避免被工具区溢出覆盖。 */}
        <div className="wb-composer-actions">
          {showInjectAction && <Button size="md" variant="secondary" className="wb-inject-button"
            onClick={() => { void injectGuidance(); }} loading={injecting} loadingLabel="正在加入…"
            disabled={submitting}>
            加入指导
          </Button>}
          {/* T-20261214-178：上下文/缓存紧邻发送/停止按钮，位于动作行内。 */}
          {contextUsage !== undefined && <ContextRing usage={contextUsage} cachedPromptTokens={cachedPromptTokens} />}
          {activeRunId ? <IconButton ref={actionButtonRef} variant="primary" size="sm" label={cancelling ? (slowCancel ? '重试停止运行' : '正在停止运行') : '停止运行'}
            disabled={cancelling && !slowCancel}
            title={cancelling ? (slowCancel ? '仍在等待服务端确认停止，可再次点击' : '正在停止…') : '停止运行'}
            onClick={() => onCancelRun?.(activeRunId)}>
            {cancelling ? <LoaderCircle className="spin" size={17} aria-hidden="true" /> : <Square size={15} fill="currentColor" aria-hidden="true" />}
          </IconButton> : <IconButton ref={actionButtonRef} variant="primary" size="sm" label={submitting ? '正在发送' : '发送消息'} type="submit"
            disabled={submitting || blockedByUpload || selectableAgents.length === 0}>
            {submitting ? <LoaderCircle className="spin" size={17} aria-hidden="true" /> : <ArrowUp size={17} aria-hidden="true" />}
          </IconButton>}
        </div>
      </div>
    </div>
    <VoiceNotice voice={voice} />
    {contextBudgetNotice && <InlineNotice tone="warning" title={contextBudgetNotice} />}
    {activeRunId && <p className="composer-hint wb-cancel-hint" role="status">
      {cancelling
        ? (slowCancel ? '正在停止当前运行… 仍在等待服务端确认停止…' : '正在停止当前运行…')
        : showInjectAction
          ? '运行中：点击“加入指导”，或按 Ctrl/Cmd+Enter；Enter 不会发送。'
          : '运行进行中；输入内容会保留，可随时停止。'}
    </p>}
    {supersedeNotice && <InlineNotice tone={supersedeNotice.tone}>{supersedeNotice.text}</InlineNotice>}
    {runConflict
      ? <InlineNotice tone="error" title={RUN_IN_PROGRESS_MESSAGE} actions={
        conflictPath && <Button size="sm" variant="secondary" onClick={openRunningRun}>打开正在运行的任务</Button>
      } />
      : error ? <InlineNotice tone="error" title={error} />
        : notice ? <InlineNotice tone="info">{notice}</InlineNotice> : null}
    {/* 运行中指导提示：info/warning 使用 status，校验/网络失败使用 alert，不只靠颜色。 */}
    {injectNotice && <InlineNotice tone={injectNotice.tone}>{injectNotice.text}</InlineNotice>}
    {/* 格式动作播报：不使用 role=status，避免与现有运行状态提示争抢同一 role。 */}
    <p className="sr-only" aria-live="polite" aria-atomic="true"><span key={live.id}>{live.text}</span></p>
    <ConversationFilePreviewDialog file={previewFile} onClose={() => setPreviewFile(undefined)} />
  </form>;
}
