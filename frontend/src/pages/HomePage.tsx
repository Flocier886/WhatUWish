import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { WorkbenchLayout } from '@/components/layout/WorkbenchLayout';
import { TaskComposer } from '@/features/agents/TaskComposer';
import { PendingRunMessage, type PendingRunState } from '@/features/conversation/PendingRunMessage';
import { HomeDiscovery } from '@/features/home/HomeDiscovery';
import styles from '@/features/home/HomeDiscovery.module.css';
import { formatSessionMeta } from '@/features/sessions/SessionRow';
import { useRuntimeConsole } from '@/app/useRuntimeConsole';
import type { StartRunResult } from '@/app/providers/types';
import { useComposerContext, HOME_DRAFT_KEY } from '@/app/providers/ComposerProvider';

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

/** 工作台首页：欢迎、建议与输入框；最近会话只在侧栏，不重复展示。 */
export function HomePage() {
  const { state, sessions, startRun, createSessionResult, refreshAgents } = useRuntimeConsole();
  const navigate = useNavigate();
  const composer = useComposerContext();
  const bindComposerSession = composer.bindSession;
  const [suggestedTask, setSuggestedTask] = useState('');
  const [focusInputToken, setFocusInputToken] = useState(0);
  const [pending, setPending] = useState<PendingRunState>();
  const compact = useCompactViewport();
  const recentSessions = sessions.filter((item) => item.archived !== true).slice(0, 3);
  // 只有 Agent 列表已加载且确实没有可用项时才显示说明；加载中/失败不伪造“无 Agent”。
  const noAgent = state.agentsLoadState === 'READY' && !state.agents.some((agent) => agent.availability === 'AVAILABLE');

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

  return <WorkbenchLayout title="新对话" subtitle="从一句话开始" titleAs="div">
    <div className="wb-chat">
      <div className="conversation-scroll wb-home-scroll">
        <div className={styles.homePage}>
          {pendingRun ? <section className="conversation-stream" aria-label="当前会话消息">
            <PendingRunMessage {...pendingRun} />
          </section> : <HomeDiscovery
            noAgent={noAgent}
            onPickSuggestion={pickSuggestion}
            onRetryAgents={() => { void refreshAgents(); }} />}
          <div className={styles.composerHost}>{composerNode}</div>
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
      </div>
    </div>
  </WorkbenchLayout>;
}
