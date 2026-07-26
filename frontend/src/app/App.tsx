import { useEffect, useState } from 'react';
import { ArrowDown, Menu, Sparkles, X } from 'lucide-react';
import { useRef } from 'react';
import { useRuntimeConsole } from './useRuntimeConsole';
import { TaskComposer } from '@/features/agents/TaskComposer';
import { ConversationStream } from '@/features/conversation/ConversationStream';
import { SessionSidebar } from '@/features/sessions/SessionSidebar';
import { useFollowLatestOutput } from '@/features/conversation/useFollowLatestOutput';

export function App() {
  const { state, sessions, activeEvents, startRun, selectSession, createSession } = useRuntimeConsole();
  const [selectedAgentId, setSelectedAgentId] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [suggestedTask, setSuggestedTask] = useState('');
  const conversationRef = useRef<HTMLDivElement>(null);
  const { onScroll, hasUnreadOutput, returnToLatest } = useFollowLatestOutput(conversationRef, `${state.selectedRunId ?? ''}:${activeEvents.length}:${state.streamState}`);

  useEffect(() => {
    if (!selectedAgentId) setSelectedAgentId(state.agents.find((agent) => agent.availability === 'AVAILABLE' && agent.strategy === 'REACT')?.agentId);
  }, [selectedAgentId, state.agents]);

  const submit = async (task: string, maxStep: number) => {
    if (!selectedAgentId) return;
    setSubmitting(true);
    await startRun({ agentId: selectedAgentId, sessionId: state.activeSessionId, task, maxStep });
    setSubmitting(false);
  };

  const activeSessionTitle = sessions.find((session) => session.sessionId === state.activeSessionId)?.title ?? '新对话';
  const navigation = <SessionSidebar sessions={sessions} activeSessionId={state.activeSessionId} collapsed={collapsed} onToggle={() => setCollapsed((value) => !value)} onCreate={() => { setMobileNavOpen(false); void createSession(); }} onSelect={(sessionId) => { void selectSession(sessionId); setMobileNavOpen(false); }} />;

  return <div className="chat-workspace">
    <div className="chat-layout">
      {navigation}
      <div className="chat-content-shell">
        <header className="chat-topbar">
          <button className="mobile-nav-button" aria-label="打开会话导航" onClick={() => setMobileNavOpen(true)}><Menu size={19} /></button>
          <div className="topbar-title"><span>{activeSessionTitle}</span><small>AI 生成内容仅供参考，请结合运行记录核验</small></div>
          <div className="topbar-actions"><span className="credit-pill"><Sparkles size={15} /> 运行工作台</span></div>
        </header>
        <main className="chat-main">
          <div className="conversation-scroll" ref={conversationRef} onScroll={onScroll}>
            <ConversationStream state={state} onSuggestionSelect={setSuggestedTask} />
          </div>
          {hasUnreadOutput && <button className="return-latest-button" type="button" onClick={returnToLatest}><ArrowDown size={15} /> 返回最新输出</button>}
          <TaskComposer agents={state.agents} selectedAgentId={selectedAgentId} onSelect={setSelectedAgentId} submitting={submitting} onSubmit={submit} suggestedTask={suggestedTask} onSuggestedTaskUsed={() => setSuggestedTask('')} />
        </main>
      </div>
    </div>
    {mobileNavOpen && <div className="mobile-session-layer" role="dialog" aria-label="会话导航">
      <button className="sheet-dismiss" aria-label="关闭会话导航" onClick={() => setMobileNavOpen(false)}><X size={18} /></button>
      {navigation}
    </div>}
  </div>;
}
