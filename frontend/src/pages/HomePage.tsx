import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { WorkbenchLayout } from '@/components/layout/WorkbenchLayout';
import { capabilities } from '@/components/layout/capabilities';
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

/** 工作台首页：欢迎、建议与输入框；最近会话只在侧栏，不重复展示。 */
export function HomePage() {
  const { state, startRun, createSessionResult } = useRuntimeConsole();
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

  const submit = async (task: string, fileIds?: string[], sessionIdOverride?: string): Promise<boolean> => {
    if (!composer.selectedAgentId) return false;
    // TaskComposer 已按真实阶段写入 pending；这里只补 GenUi 等直接调用入口。
    setPending((current) => current && current.task === task ? current : { task, stage: 'starting-agent', attachments: [] });
    try {
      // 首页发送意味着开始一条新会话，不复用 localStorage 恢复的 activeSessionId。
      // 空会话附件会先建会话并上传，再由 TaskComposer 传入 sessionIdOverride。
      const result = await startRun({ agentId: composer.selectedAgentId, sessionId: sessionIdOverride ?? '', task, fileIds });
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

  return <WorkbenchLayout title="新对话" subtitle="从一句话开始" titleAs="div">
    <div className="wb-chat">
      <div className="conversation-scroll">
        {pendingRun ? <section className="conversation-stream" aria-label="当前会话消息">
          <PendingRunMessage {...pendingRun} />
        </section> : <section className="conversation-welcome wb-home-welcome" aria-label="工作台首页">
          <img className="welcome-mark" src="/whatuwish-logo.png" alt="" />
          <h1>把目标交给会持续执行的 Agent</h1>
          <p>描述目标或问题，Agent 会持续思考、调用工具并交付产物。每次执行的过程与结果都会留在独立会话里。</p>
          <div className="suggestion-grid" aria-label="建议提示">
            {homeSuggestions.map((suggestion) => <Button key={suggestion} variant="secondary" onClick={() => setSuggestedTask(suggestion)}>
              {suggestion}
            </Button>)}
          </div>
          <section className="wb-home-capabilities" aria-labelledby="home-capabilities-title">
            <div className="wb-home-cap-head">
              <h2 id="home-capabilities-title">特殊能力</h2>
              <span className="wb-home-cap-hint">向下滚动查看全部能力</span>
            </div>
            <div className="wb-home-cap-grid">
              {capabilities.map((capability) => {
                const Icon = capability.icon;
                return <Link key={capability.id} className="wb-home-cap-card" to={capability.to}>
                  <span className="wb-home-cap-icon" aria-hidden="true"><Icon size={18} /></span>
                  <strong>{capability.title}</strong>
                  <p>{capability.description}</p>
                  <dl>
                    <dt>什么时候用</dt><dd>{capability.when}</dd>
                    <dt>第一次</dt><dd>{capability.first}</dd>
                  </dl>
                </Link>;
              })}
            </div>
          </section>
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
