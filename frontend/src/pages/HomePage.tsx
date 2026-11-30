import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { WorkbenchLayout } from '@/components/layout/WorkbenchLayout';
import { TaskComposer } from '@/features/agents/TaskComposer';
import { useRuntimeConsole } from '@/app/useRuntimeConsole';

const homeSuggestions = [
  '帮我分析这次运行输出是否合理',
  '根据当前需求生成实现计划',
  '整理一份可交付的测试报告',
];

/** 工作台首页：欢迎、建议、输入框与最近会话；不会自动打开历史会话。 */
export function HomePage() {
  const { state, sessions, startRun } = useRuntimeConsole();
  const navigate = useNavigate();
  const [selectedAgentId, setSelectedAgentId] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const [suggestedTask, setSuggestedTask] = useState('');

  useEffect(() => {
    if (!selectedAgentId) setSelectedAgentId(state.agents.find((agent) => agent.availability === 'AVAILABLE')?.agentId);
  }, [selectedAgentId, state.agents]);

  const recentSessions = sessions.filter((session) => session.archived !== true);
  const continuedSession = recentSessions.find((session) => session.sessionId === state.activeSessionId);

  const submit = async (task: string, maxStep: number, fileIds?: string[]): Promise<boolean> => {
    if (!selectedAgentId) return false;
    setSubmitting(true);
    try {
      // 首页发送意味着开始一条新会话，不复用 localStorage 恢复的 activeSessionId。
      const result = await startRun({ agentId: selectedAgentId, sessionId: '', task, maxStep, fileIds });
      if (result.ok && result.sessionId) navigate(`/c/${result.sessionId}`);
      return result.ok;
    } finally {
      setSubmitting(false);
    }
  };

  return <WorkbenchLayout title="工作台" subtitle="从一句话开始">
    <div className="wb-chat">
      <div className="conversation-scroll">
        <section className="conversation-welcome" aria-label="工作台首页">
          <img className="welcome-mark" src="/whatuwish-logo.png" alt="" />
          <h1>把目标交给会持续执行的 Agent</h1>
          <p>描述目标或问题，Agent 会持续思考、调用工具并交付产物。每次执行的过程与结果都会留在独立会话里。</p>
          <div className="suggestion-grid" aria-label="建议提示">
            {homeSuggestions.map((suggestion) => <button key={suggestion} type="button" onClick={() => setSuggestedTask(suggestion)}>
              <ArrowUpRight size={13} aria-hidden="true" />{suggestion}
            </button>)}
          </div>
          {continuedSession && <button type="button" className="wb-home-continue" onClick={() => navigate(`/c/${continuedSession.sessionId}`)}>
            继续上次会话：{continuedSession.title || '新对话'}
          </button>}
          {recentSessions.length > 0 && <section className="wb-home-recent" aria-label="最近会话">
            <div className="wb-home-recent-head"><span>最近会话</span><small>{recentSessions.length} 个</small></div>
            <div className="wb-home-recent-list">
              {recentSessions.slice(0, 5).map((session) => <button key={session.sessionId} type="button" onClick={() => navigate(`/c/${session.sessionId}`)}>
                <span>{session.title || '新对话'}</span>
                <small>{session.updatedAt ? new Date(session.updatedAt).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }) : '刚刚'} · {session.runCount} 次运行</small>
              </button>)}
            </div>
          </section>}
        </section>
      </div>
      <TaskComposer
        agents={state.agents}
        selectedAgentId={selectedAgentId}
        onSelect={setSelectedAgentId}
        submitting={submitting}
        onSubmit={submit}
        suggestedTask={suggestedTask}
        onSuggestedTaskUsed={() => setSuggestedTask('')}
        draftKey="whatuwish:draft:new-session"
      />
    </div>
  </WorkbenchLayout>;
}
