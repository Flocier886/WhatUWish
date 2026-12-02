import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import type { AgentSummary, StartRunCommand } from '@/domain/runtime/types';
import { useAttachmentUploads } from '@/features/agents/useAttachmentUploads';
import type { StartRunResult } from './types';

/** 首页草稿沿用拆分前的持久化键；聊天草稿只保存在内存，切换会话不丢、刷新不恢复。 */
export const HOME_DRAFT_KEY = 'whatuwish:draft:new-session';
export const CHAT_DRAFT_KEY = 'whatuwish:draft:chat';

export interface ComposerContextValue {
  drafts: Record<string, string>;
  setDraft(key: string, value: string): void;
  clearDraft(key: string): void;
  selectedAgentId?: string;
  selectAgent(agentId: string): void;
  submitting: boolean;
  /** 附件待发送/上传队列；空会话为 staged，已有会话立即上传。 */
  attachments: ReturnType<typeof useAttachmentUploads>;
  /** 由页面声明当前输入区绑定的会话；切会话时重置附件队列。 */
  bindSession(sessionId: string): void;
  startRun(command: StartRunCommand): Promise<StartRunResult>;
}

const ComposerContext = createContext<ComposerContextValue | undefined>(undefined);

function readPersistedDraft(): string {
  try { return window.localStorage.getItem(HOME_DRAFT_KEY) ?? ''; } catch { return ''; }
}

/**
 * 输入草稿、Agent 选择与发送 in-flight 的唯一所有者。
 * 启动 Run 的具体行为由组合根注入，Composer 不读取 RunStreamContext。
 */
export function ComposerProvider({ children, agents, sendRun }: PropsWithChildren<{
  agents: AgentSummary[];
  sendRun(command: StartRunCommand): Promise<StartRunResult>;
}>) {
  const [drafts, setDrafts] = useState<Record<string, string>>(() => ({ [HOME_DRAFT_KEY]: readPersistedDraft() }));
  const [selectedAgentId, setSelectedAgentId] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  // 会话由页面通过 bindSession 声明；首页发送前保持空字符串，避免建会话时清空待发送附件。
  const [uploadSessionId, setUploadSessionId] = useState('');
  const attachments = useAttachmentUploads(uploadSessionId);

  useEffect(() => {
    if (selectedAgentId) return;
    const available = agents.find((agent) => agent.availability === 'AVAILABLE')?.agentId;
    if (available) setSelectedAgentId(available);
  }, [agents, selectedAgentId]);

  const setDraft = useCallback((key: string, value: string) => {
    setDrafts((current) => (current[key] === value ? current : { ...current, [key]: value }));
    if (key !== HOME_DRAFT_KEY) return;
    try {
      if (value) window.localStorage.setItem(HOME_DRAFT_KEY, value);
      else window.localStorage.removeItem(HOME_DRAFT_KEY);
    } catch { /* 本地存储不可用时静默降级 */ }
  }, []);

  const clearDraft = useCallback((key: string) => { setDraft(key, ''); }, [setDraft]);

  const selectAgent = useCallback((agentId: string) => { setSelectedAgentId(agentId); }, []);

  const bindSession = useCallback((sessionId: string) => { setUploadSessionId(sessionId); }, []);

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
    drafts,
    setDraft,
    clearDraft,
    selectedAgentId,
    selectAgent,
    submitting,
    attachments,
    bindSession,
    startRun,
  }), [drafts, setDraft, clearDraft, selectedAgentId, selectAgent, submitting, attachments, bindSession, startRun]);

  return <ComposerContext.Provider value={value}>{children}</ComposerContext.Provider>;
}

export function useComposerContext(): ComposerContextValue {
  const context = useContext(ComposerContext);
  if (!context) throw new Error('useComposerContext 必须在 ComposerProvider 中使用。');
  return context;
}
