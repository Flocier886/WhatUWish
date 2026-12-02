import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { WorkbenchLayout } from '@/components/layout/WorkbenchLayout';
import { Button } from '@/components/ui';
import { TaskComposer } from '@/features/agents/TaskComposer';
import { PendingRunMessage, type PendingRunState } from '@/features/conversation/PendingRunMessage';
import { useRuntimeConsole } from '@/app/useRuntimeConsole';
import { useComposerContext, HOME_DRAFT_KEY } from '@/app/providers/ComposerProvider';

const homeSuggestions = [
  '帮我分析这次运行输出是否合理',
  '根据当前需求生成实现计划',
  '整理一份可交付的测试报告',
];

/** 工作台首页：欢迎、建议、输入框与最近会话；不会自动打开历史会话。 */
export function HomePage() {
  const { state, sessions, startRun, createSessionResult } = useRuntimeConsole();
  const navigate = useNavigate();
  const composer = useComposerContext();
  const bindComposerSession = composer.bindSession;
  const [suggestedTask, setSuggestedTask] = useState('');
  const [pending, setPending] = useState<PendingRunState>();

  // 首页不渲染真实 Run；pending 保留到成功导航并以卸载交接给 ChatPage，
  // 避免 RUN_CREATED 后、路由切换前出现“欢迎页 + 空输入框”的中间帧。
  const pendingRun = pending;

  // 首页输入区没有会话凭据：附件保持 staged，直到首次发送时随新会话上传。
  useEffect(() => { bindComposerSession(''); }, [bindComposerSession]);

  const recentSessions = sessions.filter((session) => session.archived !== true);
  const continuedSession = recentSessions.find((session) => session.sessionId === state.activeSessionId);

  const submit = async (task: string, maxStep: number, fileIds?: string[], sessionIdOverride?: string): Promise<boolean> => {
    if (!composer.selectedAgentId) return false;
    // TaskComposer 已按真实阶段写入 pending；这里只补 GenUi 等直接调用入口。
    setPending((current) => current && current.task === task ? current : { task, stage: 'starting-agent', attachments: [] });
    try {
      // 首页发送意味着开始一条新会话，不复用 localStorage 恢复的 activeSessionId。
      // 空会话附件会先建会话并上传，再由 TaskComposer 传入 sessionIdOverride。
      const result = await startRun({ agentId: composer.selectedAgentId, sessionId: sessionIdOverride ?? '', task, maxStep, fileIds });
      // 成功时 pending 一直保留到路由切换；失败或缺少会话才回滚。
      if (!result.ok || !result.sessionId) setPending(undefined);
      if (result.ok && result.sessionId) navigate(`/c/${result.sessionId}`);
      return result.ok;
    } catch {
      setPending(undefined);
      return false;
    }
  };

  const ensureSessionForSend = async (): Promise<string | undefined> => {
    const result = await createSessionResult();
    return result.ok ? result.sessionId : undefined;
  };

  return <WorkbenchLayout title="工作台" subtitle="从一句话开始">
    <div className="wb-chat">
      <div className="conversation-scroll">
        {pendingRun ? <section className="conversation-stream" aria-label="当前会话消息">
          <PendingRunMessage {...pendingRun} />
        </section> : <section className="conversation-welcome" aria-label="工作台首页">
          <img className="welcome-mark" src="/whatuwish-logo.png" alt="" />
          <h1>把目标交给会持续执行的 Agent</h1>
          <p>描述目标或问题，Agent 会持续思考、调用工具并交付产物。每次执行的过程与结果都会留在独立会话里。</p>
          <div className="suggestion-grid" aria-label="建议提示">
            {homeSuggestions.map((suggestion) => <Button key={suggestion} variant="secondary" onClick={() => setSuggestedTask(suggestion)}>
              {suggestion}
            </Button>)}
          </div>
          {continuedSession && <Button variant="secondary" className="wb-home-continue" onClick={() => navigate(`/c/${continuedSession.sessionId}`)}>
            继续上次会话：{continuedSession.title || '新对话'}
          </Button>}
          {recentSessions.length > 0 && <section className="wb-home-recent" aria-label="最近会话">
            <div className="wb-home-recent-head"><span>最近会话</span><small>{recentSessions.length} 个</small></div>
            <div className="wb-home-recent-list">
              {recentSessions.slice(0, 5).map((session) => <Button key={session.sessionId} variant="secondary" block className="wb-home-recent-row" onClick={() => navigate(`/c/${session.sessionId}`)}>
                <span>{session.title || '新对话'}</span>
                <small>{session.updatedAt ? new Date(session.updatedAt).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }) : '刚刚'} · {session.runCount} 次运行</small>
              </Button>)}
            </div>
          </section>}
        </section>}
      </div>
      <TaskComposer
        agents={state.agents}
        selectedAgentId={composer.selectedAgentId}
        onSelect={composer.selectAgent}
        submitting={composer.submitting}
        onSubmit={submit}
        onEnsureSession={ensureSessionForSend}
        onSendPending={(task, stage, attachments) => setPending({ task, stage, attachments })}
        onSendPendingCancelled={() => setPending(undefined)}
        suggestedTask={suggestedTask}
        onSuggestedTaskUsed={() => setSuggestedTask('')}
        draft={composer.drafts[HOME_DRAFT_KEY] ?? ''}
        onDraftChange={(value) => composer.setDraft(HOME_DRAFT_KEY, value)}
        uploads={composer.attachments}
      />
    </div>
  </WorkbenchLayout>;
}
