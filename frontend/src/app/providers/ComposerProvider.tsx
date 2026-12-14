import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import type { AgentSummary, StartRunCommand } from '@/domain/runtime/types';
import { useAttachmentUploads } from '@/features/agents/useAttachmentUploads';
import type { StartRunResult } from './types';

/** 首页草稿沿用拆分前的持久化键；聊天草稿按会话隔离并使用 sessionStorage，刷新恢复、换标签页不共享。 */
export const HOME_DRAFT_KEY = 'whatuwish:draft:new-session';
/** 旧版共用聊天草稿键：只保留用于兼容/清理，不再作为任何会话的草稿键。 */
export const CHAT_DRAFT_KEY = 'whatuwish:draft:chat';
export const CHAT_DRAFT_PREFIX = 'whatuwish:draft:chat:';

/** 单条草稿上限与输入上限一致；超过上限时只在内存保留，不写 sessionStorage。 */
const CHAT_DRAFT_ENTRY_LIMIT = 8_000;
/** 单个标签页聊天草稿总预算；避免 sessionStorage 被多会话长文本占满。 */
const CHAT_DRAFT_TOTAL_LIMIT = 96_000;
/** 最多持久化的会话草稿数；超过时新草稿只保留内存并提示。 */
const CHAT_DRAFT_MAX_ENTRIES = 24;

export type DraftPersistenceReason = 'entry-limit' | 'total-limit' | 'storage-unavailable';

/** 草稿持久化状态：persisted=false 时当前草稿只存在内存，刷新会丢失。 */
export interface DraftPersistence {
  persisted: boolean;
  reason?: DraftPersistenceReason;
}

interface DraftState {
  drafts: Record<string, string>;
  persistence: Record<string, DraftPersistence>;
}

/** 每会话草稿键：A/B 会话互不覆盖；新会话不会继承首页或旧会话草稿。 */
export function chatDraftKey(sessionId: string): string {
  return `${CHAT_DRAFT_PREFIX}${sessionId}`;
}

function isChatDraftKey(key: string): boolean {
  return key.startsWith(CHAT_DRAFT_PREFIX) && key.length > CHAT_DRAFT_PREFIX.length;
}

function readPersistedDraft(): string {
  try { return window.localStorage.getItem(HOME_DRAFT_KEY) ?? ''; } catch { return ''; }
}

/** 启动时只恢复本标签页的聊天草稿；超限项仍加载到内存，但标记为不可持久化。 */
function readInitialDraftState(): DraftState {
  const drafts: Record<string, string> = { [HOME_DRAFT_KEY]: readPersistedDraft() };
  const persistence: Record<string, DraftPersistence> = {};
  try {
    const keys: string[] = [];
    for (let index = 0; index < window.sessionStorage.length; index += 1) {
      const key = window.sessionStorage.key(index);
      if (key && isChatDraftKey(key)) keys.push(key);
    }
    keys.sort((left, right) => left.localeCompare(right));
    let total = 0;
    keys.forEach((key) => {
      const value = window.sessionStorage.getItem(key) ?? '';
      if (!value) return;
      if (value.length > CHAT_DRAFT_ENTRY_LIMIT) {
        drafts[key] = value;
        persistence[key] = { persisted: false, reason: 'entry-limit' };
        return;
      }
      if (total + value.length > CHAT_DRAFT_TOTAL_LIMIT || Object.keys(persistence).length >= CHAT_DRAFT_MAX_ENTRIES) {
        drafts[key] = value;
        persistence[key] = { persisted: false, reason: 'total-limit' };
        return;
      }
      drafts[key] = value;
      persistence[key] = { persisted: true };
      total += value.length;
    });
  } catch {
    // 存储不可用时仍允许当前标签页使用内存草稿。
  }
  return { drafts, persistence };
}

/** 持久化单条聊天草稿；只记录纯文本，不序列化附件或文件元数据。 */
function writeChatDraftStorage(key: string, value: string): DraftPersistence {
  if (!value) {
    try { window.sessionStorage.removeItem(key); return { persisted: true }; }
    catch { return { persisted: false, reason: 'storage-unavailable' }; }
  }
  if (value.length > CHAT_DRAFT_ENTRY_LIMIT) return { persisted: false, reason: 'entry-limit' };
  try {
    let total = 0;
    let count = 0;
    let exists = false;
    for (let index = 0; index < window.sessionStorage.length; index += 1) {
      const storedKey = window.sessionStorage.key(index);
      if (!storedKey || !isChatDraftKey(storedKey)) continue;
      count += 1;
      if (storedKey === key) { exists = true; continue; }
      total += (window.sessionStorage.getItem(storedKey) ?? '').length;
    }
    if (!exists && count >= CHAT_DRAFT_MAX_ENTRIES) return { persisted: false, reason: 'total-limit' };
    if (total + value.length > CHAT_DRAFT_TOTAL_LIMIT) return { persisted: false, reason: 'total-limit' };
    window.sessionStorage.setItem(key, value);
    return { persisted: true };
  } catch {
    return { persisted: false, reason: 'storage-unavailable' };
  }
}

function removeChatDraftStorage(key: string): DraftPersistence {
  try { window.sessionStorage.removeItem(key); return { persisted: true }; }
  catch { return { persisted: false, reason: 'storage-unavailable' }; }
}

export interface ComposerContextValue {
  drafts: Record<string, string>;
  /** 每会话聊天草稿键；页面接线统一走这里，避免再次出现共用 key。 */
  chatDraftKey(sessionId: string): string;
  /** 当前草稿是否已写入 sessionStorage；persisted=false 时页面应提示刷新会丢失。 */
  draftPersistence: Record<string, DraftPersistence>;
  setDraft(key: string, value: string): void;
  clearDraft(key: string): void;
  /** 会话归档/删除/失效后清理该会话草稿，避免残留内容在之后被恢复。 */
  forgetSessionDraft(sessionId: string): void;
  selectedAgentId?: string;
  selectAgent(agentId: string): void;
  submitting: boolean;
  /** 附件待发送/上传队列；空会话为 staged，已有会话立即上传。 */
  attachments: ReturnType<typeof useAttachmentUploads>;
  /** 续接确认“继续”后清空首页待发送附件；只清队列，不碰输入框草稿。 */
  clearHomeAttachments(): void;
  /** 由页面声明当前输入区绑定的会话；切会话时重置附件队列。 */
  bindSession(sessionId: string): void;
  startRun(command: StartRunCommand): Promise<StartRunResult>;
}

const ComposerContext = createContext<ComposerContextValue | undefined>(undefined);

/**
 * 输入草稿、Agent 选择与发送 in-flight 的唯一所有者。
 * 启动 Run 的具体行为由组合根注入，Composer 不读取 RunStreamContext。
 */
export function ComposerProvider({ children, agents, sendRun }: PropsWithChildren<{
  agents: AgentSummary[];
  sendRun(command: StartRunCommand): Promise<StartRunResult>;
}>) {
  const [draftState, setDraftState] = useState<DraftState>(readInitialDraftState);
  const [selectedAgentId, setSelectedAgentId] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  // 会话由页面通过 bindSession 声明；首页发送前保持空字符串，避免建会话时清空待发送附件。
  const [uploadSessionId, setUploadSessionId] = useState('');
  const attachments = useAttachmentUploads(uploadSessionId);
  // 续接确认可能在附件队列更新后的同一帧触发；用 ref 读取最新 order/remove。
  const attachmentsRef = useRef(attachments);
  useEffect(() => { attachmentsRef.current = attachments; }, [attachments]);

  useEffect(() => {
    if (selectedAgentId) return;
    const available = agents.find((agent) => agent.availability === 'AVAILABLE')?.agentId;
    if (available) setSelectedAgentId(available);
  }, [agents, selectedAgentId]);

  const setDraft = useCallback((key: string, value: string) => {
    let persistence: DraftPersistence | undefined;
    if (key === HOME_DRAFT_KEY) {
      persistence = undefined;
      try {
        if (value) window.localStorage.setItem(HOME_DRAFT_KEY, value);
        else window.localStorage.removeItem(HOME_DRAFT_KEY);
      } catch { /* 本地存储不可用时静默降级 */ }
    } else if (isChatDraftKey(key)) {
      persistence = value ? writeChatDraftStorage(key, value) : removeChatDraftStorage(key);
    }

    setDraftState((current) => {
      const sameDraft = current.drafts[key] === value;
      const previous = current.persistence[key];
      const samePersistence = persistence
        ? previous?.persisted === persistence.persisted && previous?.reason === persistence.reason
        : !previous;
      if (sameDraft && samePersistence) return current;
      const drafts = sameDraft ? current.drafts : { ...current.drafts, [key]: value };
      const nextPersistence = { ...current.persistence };
      if (persistence) nextPersistence[key] = persistence;
      else delete nextPersistence[key];
      return { drafts, persistence: nextPersistence };
    });
  }, []);

  const clearDraft = useCallback((key: string) => { setDraft(key, ''); }, [setDraft]);

  const forgetSessionDraft = useCallback((sessionId: string) => {
    if (!sessionId) return;
    const key = chatDraftKey(sessionId);
    try { window.sessionStorage.removeItem(key); } catch { /* 清理失败不影响当前内存状态。 */ }
    setDraftState((current) => {
      if (!(key in current.drafts) && !(key in current.persistence)) return current;
      const drafts = { ...current.drafts };
      delete drafts[key];
      const persistence = { ...current.persistence };
      delete persistence[key];
      return { drafts, persistence };
    });
  }, []);

  const selectAgent = useCallback((agentId: string) => { setSelectedAgentId(agentId); }, []);

  const clearHomeAttachments = useCallback(() => {
    const current = attachmentsRef.current;
    current.order.forEach((id) => current.remove(id));
  }, []);

  const bindSession = useCallback((sessionId: string) => { setUploadSessionId(sessionId); }, []);

  const resolveChatDraftKey = useCallback((sessionId: string) => chatDraftKey(sessionId), []);

  const startRun = useCallback(async (command: StartRunCommand): Promise<StartRunResult> => {
    // in-flight 防双击：发送按钮已禁用，仍兜底拦截并发调用。
    if (inFlight.current) return { ok: false };
    inFlight.current = true;
    setSubmitting(true);
    try {
      return await sendRun(command);
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }, [sendRun]);

  const value = useMemo<ComposerContextValue>(() => ({
    drafts: draftState.drafts,
    chatDraftKey: resolveChatDraftKey,
    draftPersistence: draftState.persistence,
    setDraft,
    clearDraft,
    forgetSessionDraft,
    selectedAgentId,
    selectAgent,
    submitting,
    attachments,
    clearHomeAttachments,
    bindSession,
    startRun,
  }), [draftState.drafts, draftState.persistence, setDraft, clearDraft, forgetSessionDraft, selectedAgentId,
    selectAgent, submitting, attachments, clearHomeAttachments, bindSession, startRun, resolveChatDraftKey]);

  return <ComposerContext.Provider value={value}>{children}</ComposerContext.Provider>;
}

export function useComposerContext(): ComposerContextValue {
  const context = useContext(ComposerContext);
  if (!context) throw new Error('useComposerContext 必须在 ComposerProvider 中使用。');
  return context;
}
