import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { WorkbenchLayout } from '@/components/layout/WorkbenchLayout';
import { useSessionContext } from '@/app/providers/SessionProvider';
import { useAuth } from '@/app/useAuth';
import { TaskComposer } from '@/features/agents/TaskComposer';
import { requestComposerFocus } from '@/features/conversation/user-input';
import { PendingRunMessage, type PendingRunState } from '@/features/conversation/PendingRunMessage';
import { HomeDiscovery } from '@/features/home/HomeDiscovery';
import { HomeSessionContinuation, type HomeContinuationView } from '@/features/home/HomeSessionContinuation';
import {
  selectContinuationActivity, selectContinuationSession, type ContinuationActivityInfo,
} from '@/features/home/homeContinuation';
import {
  clearHomeReturn, consumeHomeFocusAfterDelete, peekHomeReturn, rememberHomeReturn, requestContinuationFocus,
} from '@/features/home/resumeFocus';
import { useOnlineStatus } from '@/features/home/useOnlineStatus';
import styles from '@/features/home/HomeDiscovery.module.css';
import { formatSessionMeta } from '@/features/sessions/SessionRow';
import { useRuntimeConsole } from '@/app/useRuntimeConsole';
import type { StartRunResult } from '@/app/providers/types';
import { useComposerContext, HOME_DRAFT_KEY } from '@/app/providers/ComposerProvider';
import type { UserInputStatus } from '@/domain/runtime/types';

/**
 * 移动端（≤760）才在主区展示 3 条最近会话；桌面只保留侧栏入口。
 * 用 matchMedia 而不是仅靠 CSS 隐藏，避免同一会话在 DOM/读屏里重复出现。
 */
function useCompactViewport(): boolean {
  const query = '(max-width: 760px)';
  const [compact, setCompact] = useState(() => typeof window !== 'undefined' && Boolean(window.matchMedia?.(query).matches));
  useEffect(() => {
    const media = typeof window === 'undefined' ? undefined : window.matchMedia?.(query);
    if (!media) return;
    const update = () => setCompact(media.matches);
    update();
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);
  return compact;
}

/** 工作台首页：欢迎、建议、续接行与输入框；最近会话只在侧栏，≤760 主区列表与续接入口去重。 */
export function HomePage() {
  const { state, startRun, createSessionResult, refreshAgents, unstoppableRunIds, userInputsByRequestId } = useRuntimeConsole();
  const session = useSessionContext();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const composer = useComposerContext();
  const bindComposerSession = composer.bindSession;
  const clearHomeAttachments = composer.clearHomeAttachments;
  const [suggestedTask, setSuggestedTask] = useState('');
  const [focusInputToken, setFocusInputToken] = useState(0);
  const [pending, setPending] = useState<PendingRunState>();
  const compact = useCompactViewport();
  const online = useOnlineStatus();
  const scrollRef = useRef<HTMLDivElement>(null);
  const continuationEntryRef = useRef<HTMLButtonElement>(null);
  // T-20261214-208：≤760 时首页会话流在 .wb-home-stream 内部滚动，桌面仍用外层 .wb-home-scroll。
  const compactRef = useRef(compact);
  compactRef.current = compact;
  const getScrollContainer = () => {
    const outer = scrollRef.current;
    if (!outer) return null;
    if (!compactRef.current) return outer;
    return outer.querySelector<HTMLElement>('.wb-home-stream') ?? outer;
  };
  // 只在“从续接入口进入会话后返回首页”时恢复滚动并回焦；普通打开首页不受影响。
  const homeReturnRef = useRef(peekHomeReturn());
  // 只有 Agent 列表已加载且确实没有可用项时才显示说明；加载中/失败不伪造“无 Agent”。
  const noAgent = state.agentsLoadState === 'READY' && !state.agents.some((agent) => agent.availability === 'AVAILABLE');

  const continuation = useMemo(() => selectContinuationSession(session.sessions), [session.sessions]);
  const userInputStatusByRunId = useMemo<Record<string, UserInputStatus>>(() => {
    const statuses: Record<string, UserInputStatus> = {};
    Object.values(userInputsByRequestId).forEach((request) => { statuses[request.runId] = request.status; });
    return statuses;
  }, [userInputsByRequestId]);
  const continuationActivity = useMemo(() => continuation
    ? selectContinuationActivity(
      continuation.sessionId, state.runIdsBySession, state.runsById, unstoppableRunIds, userInputStatusByRunId,
    )
    : undefined, [continuation, state.runIdsBySession, state.runsById, unstoppableRunIds, userInputStatusByRunId]);

  // 六态：无历史/隐藏、载入、失败、无权限、离线、正常。发送 pending 时不显示旧入口。
  const continuationView = useMemo<HomeContinuationView>(() => {
    if (pending || composer.submitting) return { status: 'hidden' };
    if (session.sessionsErrorKind === 'AUTH') return { status: 'forbidden' };
    if (session.sessionsErrorKind && session.sessions.length === 0) {
      // 离线无缓存只显示既有全局横幅，不再叠加第二个提示。
      return online ? { status: 'error' } : { status: 'hidden' };
    }
    if (session.sessionsLoading && session.sessions.length === 0 && !session.sessionListActive) {
      return { status: 'loading' };
    }
    if (!continuation) return { status: 'hidden' };
    return { status: 'ready', session: continuation, activity: continuationActivity, offline: !online };
  }, [pending, composer.submitting, session.sessionsErrorKind, session.sessions, session.sessionsLoading,
    session.sessionListActive, online, continuation, continuationActivity]);

  // ≤760 最近列表排除续接会话；仅剩该会话时隐藏整段，避免同一会话出现两次。
  const recentSessions = session.sessions
    .filter((item) => item.archived !== true && item.sessionId !== continuation?.sessionId)
    .slice(0, 3);

  /** 建议点击只填入 Composer，不发送；用递增 token 请求最小聚焦通道。 */
  const pickSuggestion = (task: string) => {
    setSuggestedTask(task);
    setFocusInputToken((token) => token + 1);
  };

  // 首页不渲染真实 Run；pending 保留到成功导航并以卸载交接给 ChatPage，
  // 避免 RUN_CREATED 后、路由切换前出现“欢迎页 + 空输入框”的中间帧。
  const pendingRun = pending;

  // 首页输入区没有会话凭据：附件保持 staged，直到首次发送时随新会话上传。
  useEffect(() => { bindComposerSession(''); }, [bindComposerSession]);

  // 返回首页：先恢复滚动（用 layout effect 避免闪到顶部），再在有界等待列表后决定焦点。
  useLayoutEffect(() => {
    const pendingReturn = homeReturnRef.current;
    const container = getScrollContainer();
    if (pendingReturn && container) container.scrollTop = pendingReturn.scrollTop;
  }, []);

  useEffect(() => {
    const pendingReturn = homeReturnRef.current;
    if (!pendingReturn) return;
    if (continuationView.status === 'loading') return;
    homeReturnRef.current = null;
    clearHomeReturn();
    const container = getScrollContainer();
    if (container) container.scrollTop = pendingReturn.scrollTop;
    if (continuationEntryRef.current) {
      continuationEntryRef.current.focus({ preventScroll: true });
      return;
    }
    // 入口已不存在（会话被删/归档/列表变化）：按规格把焦点还给输入框。
    requestComposerFocus();
  }, [continuationView.status]);

  // T-280：删除当前活动会话成功跳回 `/` 后，旧侧栏卸载不能把焦点留在 body；落到输入框。
  useEffect(() => {
    if (consumeHomeFocusAfterDelete()) requestComposerFocus();
  }, []);

  /** 进入会话前记录首页滚动；焦点意图只在内存中传递，不写 URL/存储。 */
  const activateContinuation = (sessionId: string, activity?: ContinuationActivityInfo) => {
    rememberHomeReturn(getScrollContainer()?.scrollTop ?? 0);
    requestContinuationFocus(activity?.kind ?? 'terminal', activity?.runId);
    navigate(`/c/${sessionId}`);
  };

  const submit = async (task: string, fileIds?: string[], sessionIdOverride?: string): Promise<boolean | StartRunResult> => {
    if (!composer.selectedAgentId) return false;
    // TaskComposer 已按真实阶段写入 pending；这里只补 GenUi 等直接调用入口。
    setPending((current) => current && current.task === task ? current : { task, stage: 'starting-agent', attachments: [] });
    try {
      // 首页发送意味着开始一条新会话，不复用 localStorage 恢复的 activeSessionId。
      // 空会话附件会先建会话并上传，再由 TaskComposer 传入 sessionIdOverride。
      const result = await startRun({ agentId: composer.selectedAgentId, sessionId: sessionIdOverride ?? '', task, fileIds });
      // 成功时 pending 一直保留到路由切换；失败或缺少会话才回滚。
      if (!result.ok || !result.sessionId) setPending(undefined);
      if (result.ok && result.sessionId) {
        navigate(`/c/${result.sessionId}`);
        return true;
      }
      // 失败时保留完整结果，输入区才能消费 409 RUN_IN_PROGRESS 的已有任务身份。
      return result;
    } catch {
      setPending(undefined);
      return false;
    }
  };

  const ensureSessionForSend = async (): Promise<string | undefined> => {
    const result = await createSessionResult();
    return result.ok ? result.sessionId : undefined;
  };

  const composerNode = <TaskComposer
    agents={state.agents}
    selectedAgentId={composer.selectedAgentId}
    onSelect={composer.selectAgent}
    submitting={composer.submitting}
    onSubmit={submit}
    onOpenRunningRun={(path) => navigate(path)}
    onEnsureSession={ensureSessionForSend}
    onSendPending={(task, stage, attachments) => setPending({ task, stage, attachments })}
    onSendPendingCancelled={() => setPending(undefined)}
    suggestedTask={suggestedTask}
    onSuggestedTaskUsed={() => setSuggestedTask('')}
    focusInputToken={focusInputToken}
    draft={composer.drafts[HOME_DRAFT_KEY] ?? ''}
    onDraftChange={(value) => composer.setDraft(HOME_DRAFT_KEY, value)}
    uploads={composer.attachments}
  />;

  return <WorkbenchLayout title="新对话" titleAs="div">
    <div className="wb-chat">
      <div ref={scrollRef} className="conversation-scroll wb-home-scroll">
        <div className={`${styles.homePage} wb-home-page`}>
          <div className="wb-home-stream">
            {pendingRun ? <section className="conversation-stream" aria-label="当前会话消息">
              <PendingRunMessage {...pendingRun} />
            </section> : <HomeDiscovery
              noAgent={noAgent}
              onPickSuggestion={pickSuggestion}
              onRetryAgents={() => { void refreshAgents(); }} />}
            <HomeSessionContinuation
              view={continuationView}
              attachmentCount={composer.attachments.order.length}
              onClearAttachments={clearHomeAttachments}
              onActivate={activateContinuation}
              onRetry={() => { void session.refreshSessions(); }}
              onRelogin={() => { void logout(); }}
              entryRef={continuationEntryRef}
            />
            {!pendingRun && compact && recentSessions.length > 0 && <nav className={`wb-home-recent ${styles.recent}`} aria-label="最近会话">
              <span className="wb-home-recent-title">最近</span>
              {recentSessions.map((item) => <button
                key={item.sessionId} type="button" className="wb-home-recent-row"
                onClick={() => navigate(`/c/${item.sessionId}`)}>
                <strong>{item.title || '新对话'}</strong>
                <small>{formatSessionMeta(item)}</small>
              </button>)}
            </nav>}
          </div>
          <div className={`${styles.composerHost} wb-home-composer`}>{composerNode}</div>
        </div>
      </div>
    </div>
  </WorkbenchLayout>;
}
