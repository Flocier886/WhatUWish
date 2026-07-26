import { Bot, Check, ChevronDown, LoaderCircle, Paperclip, Send, SlidersHorizontal, Sparkles, Wrench } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { AgentSummary } from '@/domain/runtime/types';

function agentStrategyLabel(agent?: AgentSummary) {
  if (!agent) return '请选择一个 Agent';
  return agent.strategy === 'REACT' ? 'ReAct · 适合多步推理和工具执行' : '兼容模式 · 保留旧版执行流程';
}

export function TaskComposer({ agents, selectedAgentId, onSelect, submitting, onSubmit, suggestedTask, onSuggestedTaskUsed }: { agents: AgentSummary[]; selectedAgentId?: string; onSelect(agentId: string): void; submitting: boolean; onSubmit(task: string, maxStep: number): Promise<void>; suggestedTask?: string; onSuggestedTaskUsed?(): void }) {
  const [task, setTask] = useState('');
  const [maxStep, setMaxStep] = useState(8);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [agentMenuOpen, setAgentMenuOpen] = useState(false);
  const agentPickerRef = useRef<HTMLDivElement>(null);
  const selectableAgents = useMemo(() => agents.filter((agent) => agent.availability === 'AVAILABLE'), [agents]);
  const selectedAgent = selectableAgents.find((agent) => agent.agentId === selectedAgentId);

  useEffect(() => {
    if (!suggestedTask) return;
    setTask(suggestedTask);
    setError(undefined);
    setNotice('已把建议提示填入输入框，可以直接编辑后发送。');
    onSuggestedTaskUsed?.();
  }, [onSuggestedTaskUsed, suggestedTask]);

  useEffect(() => {
    if (!agentMenuOpen) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!agentPickerRef.current?.contains(event.target as Node)) setAgentMenuOpen(false);
    };
    window.addEventListener('mousedown', closeOnOutsideClick);
    return () => window.removeEventListener('mousedown', closeOnOutsideClick);
  }, [agentMenuOpen]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!selectedAgentId) { setError('请选择一个可用 Agent 后再发送消息。'); return; }
    if (!task.trim()) { setError('请输入消息。'); return; }
    setError(undefined);
    setNotice(undefined);
    await onSubmit(task, maxStep);
    setTask('');
  }

  function selectAgent(agentId: string) {
    onSelect(agentId);
    setAgentMenuOpen(false);
    setError(undefined);
  }

  return <form className="task-composer" onSubmit={submit}>
    <div className="composer-input-shell">
      <label className="sr-only" htmlFor="task-input">消息</label>
      <textarea id="task-input" value={task} onChange={(event) => { setTask(event.target.value); setNotice(undefined); }} maxLength={2000} rows={2} placeholder="有问题，尽管问；也可以描述一个需要 Agent 执行的任务..." />
      <div className="composer-toolbar">
        <button className="composer-tool-chip" type="button" onClick={() => setNotice('附件上传会在后续正式接口接入；当前可以直接描述文件或产物需求。')}><Paperclip size={15} /> 附件</button>
        <button className="composer-tool-chip" type="button" onClick={() => setNotice('当前会使用所选 Agent 的执行策略；深度思考作为视觉入口先保留。')}><Sparkles size={15} /> 深度思考</button>
        <button className="composer-tool-chip" type="button" onClick={() => setNotice('工具调用会由 Agent 在运行过程中自动选择，并在对话流里展示摘要。')}><Wrench size={15} /> 工具</button>

        <div className="agent-picker" ref={agentPickerRef}>
          <button className="agent-picker-trigger" type="button" aria-haspopup="listbox" aria-expanded={agentMenuOpen} onClick={() => setAgentMenuOpen((open) => !open)} disabled={selectableAgents.length === 0}>
            <Bot size={16} />
            <span>{selectedAgent ? `${selectedAgent.name} · ${selectedAgent.strategy === 'REACT' ? 'ReAct' : '兼容模式'}` : '选择可用 Agent'}</span>
            <ChevronDown size={15} />
          </button>
          {agentMenuOpen && <div className="agent-picker-menu" role="listbox" aria-label="选择可用 Agent">
            <div className="agent-picker-menu-title">选择可用 Agent</div>
            {selectableAgents.length === 0 && <div className="agent-picker-empty">当前没有可用 Agent</div>}
            {selectableAgents.map((agent) => {
              const selected = agent.agentId === selectedAgentId;
              return <button className={`agent-picker-option ${selected ? 'agent-picker-option-selected' : ''}`} type="button" role="option" aria-selected={selected} key={agent.agentId} onClick={() => selectAgent(agent.agentId)}>
                <span className="agent-option-mark"><Bot size={17} /></span>
                <span className="agent-option-copy"><strong>{agent.name}</strong><small>{agentStrategyLabel(agent)}</small></span>
                {selected && <Check className="agent-option-check" size={18} />}
              </button>;
            })}
          </div>}
        </div>

        <label className="step-control"><SlidersHorizontal size={14} /><span>步数</span><input aria-label="最大步数" type="number" value={maxStep} min={1} max={20} onChange={(event) => setMaxStep(Number(event.target.value))} /></label>
        <span className="composer-spacer" />
        <button className="command-button" type="submit" disabled={submitting || selectableAgents.length === 0} aria-label={submitting ? '正在发送' : '发送消息'}>{submitting ? <LoaderCircle className="spin" size={18} /> : <Send size={18} />}<span>{submitting ? '发送中' : '发送'}</span></button>
      </div>
    </div>
    <p className="composer-hint">{error ? <span className="field-error" role="alert">{error}</span> : (notice ?? `当前使用：${selectedAgent ? agentStrategyLabel(selectedAgent) : '尚未选择 Agent'}。发送后，Agent 会持续更新过程与最终结果。`)}</p>
  </form>;
}
