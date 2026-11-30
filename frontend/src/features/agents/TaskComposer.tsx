import { ArrowUp, Bot, Check, ChevronDown, FileText, FolderOpen, LoaderCircle, Paperclip, Plus, RefreshCw, SlidersHorizontal, Square, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import type { AgentSummary } from '@/domain/runtime/types';
import { conversationFileApi, type ConversationFile } from '@/gateways/ConversationFileApi';
import { useAttachmentUploads } from './useAttachmentUploads';
import { ConversationFilePreviewDialog } from './ConversationFilePreviewDialog';
import { AgentBrowserControl, BrowserRelayControl } from './BrowserControls';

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

export function TaskComposer({ agents, selectedAgentId, sessionId = '', activeRunId, cancelling = false, onCancelRun, onSelect, onCreateSession, submitting, onSubmit, suggestedTask, onSuggestedTaskUsed, draftKey }: { agents: AgentSummary[]; selectedAgentId?: string; sessionId?: string; activeRunId?: string; cancelling?: boolean; onCancelRun?(runId: string): void; onSelect(agentId: string): void; onCreateSession?(): void; submitting: boolean; onSubmit(task: string, maxStep: number, fileIds?: string[]): Promise<boolean | void>; suggestedTask?: string; onSuggestedTaskUsed?(): void; draftKey?: string }) {
  const [task, setTask] = useState(() => readDraft(draftKey));
  const updateTask = useCallback((value: string) => {
    setTask(value);
    writeDraft(draftKey, value);
  }, [draftKey]);
  const [slowCancel, setSlowCancel] = useState(false);
  const [maxStep, setMaxStep] = useState(10);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [agentMenuOpen, setAgentMenuOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const agentPickerRef = useRef<HTMLDivElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const filesPanelRef = useRef<HTMLDivElement>(null);
  const filesButtonRef = useRef<HTMLButtonElement>(null);
  const [filesOpen, setFilesOpen] = useState(false);
  const [existingFiles, setExistingFiles] = useState<ConversationFile[]>([]);
  const [selectedExisting, setSelectedExisting] = useState<string[]>([]);
  const [fileError, setFileError] = useState<string>();
  const [previewFile, setPreviewFile] = useState<ConversationFile>();
  const uploads = useAttachmentUploads(sessionId);
  const hasFileAccess = Boolean(sessionId);
  const queued = uploads.order.map((id) => uploads.queue[id]).filter((item) => Boolean(item));
  const blockedByUpload = queued.some((item) => item.status === 'pending' || item.status === 'uploading' || item.status === 'error');
  // 新上传和会话已有文件分开管理；发送时只按用户选择顺序合并去重后的 READY fileId。
  const queuedFileIds = queued.filter((item) => item.status === 'success' && item.uploadedFile?.status === 'READY')
    .map((item) => item.uploadedFile!.fileId);
  const selectedFileIds = [...queuedFileIds, ...selectedExisting.filter((id) => !queuedFileIds.includes(id))];
  const selectableAgents = useMemo(() => agents.filter((agent) => agent.availability === 'AVAILABLE'), [agents]);
  const selectedAgent = selectableAgents.find((agent) => agent.agentId === selectedAgentId);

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

  // 草稿键变化（如从历史会话切回新对话）时恢复对应本地草稿。
  useEffect(() => {
    setTask(readDraft(draftKey));
  }, [draftKey]);

  useEffect(() => {
    if (!suggestedTask) return;
    updateTask(suggestedTask);
    setError(undefined);
    setNotice('已把建议提示填入输入框，可以直接编辑后发送。');
    onSuggestedTaskUsed?.();
  }, [onSuggestedTaskUsed, suggestedTask, updateTask]);

  useEffect(() => {
    if (!agentMenuOpen) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!agentPickerRef.current?.contains(event.target as Node)) setAgentMenuOpen(false);
    };
    window.addEventListener('mousedown', closeOnOutsideClick);
    return () => window.removeEventListener('mousedown', closeOnOutsideClick);
  }, [agentMenuOpen]);

  useEffect(() => {
    if (!toolsOpen && !settingsOpen) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      const target = event.target as Node;
      if (toolsOpen && !toolsRef.current?.contains(target)) setToolsOpen(false);
      if (settingsOpen && !settingsRef.current?.contains(target)) setSettingsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setToolsOpen(false); setSettingsOpen(false); }
    };
    window.addEventListener('mousedown', closeOnOutsideClick);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      window.removeEventListener('mousedown', closeOnOutsideClick);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [settingsOpen, toolsOpen]);

  /** 上传仍在进行或已失败时阻止发送；请求失败保留消息与附件，方便用户重试。 */
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting || activeRunId) return;
    if (!selectedAgentId) { setError('请选择一个可用 Agent 后再发送消息。'); return; }
    if (!task.trim()) { setError('请输入消息。'); return; }
    setError(undefined);
    setNotice(undefined);
    if (blockedByUpload) { setError('请先完成、重试或移除待上传文件。'); return; }
    try {
      const sent = selectedFileIds.length ? await onSubmit(task, maxStep, selectedFileIds) : await onSubmit(task, maxStep);
      if (sent === false) { setError('发送失败，消息和附件已保留，请重试。'); return; }
      updateTask('');
      setSelectedExisting([]);
      uploads.clearSucceeded();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '发送失败，消息和附件已保留。');
    }
  }

  function chooseFiles(event: ChangeEvent<HTMLInputElement>) {
    uploads.add(Array.from(event.target.files ?? []));
    event.target.value = '';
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
  }

  return <form className="wb-composer" onSubmit={submit}>
    <div className="wb-composer-box">
      <label className="sr-only" htmlFor="task-input">消息</label>
      <textarea id="task-input" value={task} onChange={(event) => { updateTask(event.target.value); setNotice(undefined); }} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} maxLength={2000} rows={2} placeholder="输入问题或任务…" />
      {queued.length > 0 && <div className="wb-uploads" aria-label="本轮附件">
        {queued.map((item) => <div className={`wb-upload ${item.status === 'error' ? 'wb-upload-error' : ''}`} key={item.id}>
          <FileText size={14} /><span>{item.file.name}</span>
          <small>{item.status === 'uploading' ? `${item.progress}%` : item.status === 'pending' ? '等待上传' : item.status === 'success' ? '已就绪' : item.error}</small>
          {item.status === 'error' && <button type="button" aria-label={`重试 ${item.file.name}`} title="重试上传" onClick={() => uploads.retry(item.id)}><RefreshCw size={14} /></button>}
          <button type="button" aria-label={`移除本轮附件 ${item.file.name}`} title="移除本轮附件" onClick={() => uploads.remove(item.id)}><X size={14} /></button>
        </div>)}
      </div>}
      {filesOpen && <div ref={filesPanelRef} className="composer-files-panel" role="region" aria-label="会话文件">
        {!hasFileAccess ? <div className="composer-files-empty">此历史会话没有文件访问凭据。{onCreateSession && <button type="button" onClick={() => onCreateSession()}>新建对话</button>}</div> : <>
          <div className="composer-files-heading"><strong>会话文件</strong><button type="button" onClick={() => fileInputRef.current?.click()}><Paperclip size={14} />上传</button></div>
          {fileError && <p role="alert" className="field-error">{fileError}</p>}
          {existingFiles.filter((file) => !queuedFileIds.includes(file.fileId)).length === 0 && <p className="composer-files-empty">暂无可复用文件</p>}
          {existingFiles.filter((file) => !queuedFileIds.includes(file.fileId)).map((file) => <div className="composer-existing-file" key={file.fileId}>
            <label><input type="checkbox" checked={selectedExisting.includes(file.fileId)} disabled={file.status !== 'READY'} onChange={(event) => setSelectedExisting((current) => event.target.checked ? [...current, file.fileId] : current.filter((id) => id !== file.fileId))} />
              <span className="composer-file-name">{file.name}</span><small>{file.status === 'READY' ? `${file.size.toLocaleString()} B` : file.status === 'REMOVED' ? '已移除' : '不可用'}</small></label>
            {file.status === 'READY' && <button type="button" title="查看文件" aria-label={`查看 ${file.name}`} onClick={() => setPreviewFile(file)}><FileText size={15} /></button>}
            {file.status === 'READY' && <button type="button" title="移除会话文件" aria-label={`移除会话文件 ${file.name}`} onClick={() => { void removeSessionFile(file); }}><Trash2 size={15} /></button>}
          </div>)}
        </>}
      </div>}
      <div className="wb-composer-bar">
        <input ref={fileInputRef} type="file" multiple hidden onChange={chooseFiles} aria-label="选择附件" />
        <div className="wb-composer-tools" ref={toolsRef}>
          <button className="wb-chip" type="button" aria-label="更多操作" aria-expanded={toolsOpen} aria-haspopup="true" onClick={() => setToolsOpen((open) => !open)}><Plus size={16} /></button>
          {toolsOpen && <div className="wb-tools-panel" role="group" aria-label="更多操作">
            <button className="composer-tool-chip" type="button" aria-label="附件" title="上传附件" onClick={() => { setToolsOpen(false); if (!hasFileAccess) { setNotice('当前会话没有上传凭据，请先新建对话。'); return; } fileInputRef.current?.click(); }}><Paperclip size={15} /><span>附件</span>{queuedFileIds.length > 0 && <small>{queuedFileIds.length}</small>}</button>
            <button ref={filesButtonRef} className="composer-tool-chip" type="button" aria-expanded={filesOpen} aria-label="会话文件" title="选择已有会话文件" onClick={() => { setFilesOpen((open) => !open); setToolsOpen(false); }}><FolderOpen size={15} /><span>会话文件</span>{selectedExisting.length > 0 && <small>{selectedExisting.length}</small>}</button>
            <div className="wb-menu-sep" />
            <BrowserRelayControl />
            <AgentBrowserControl />
          </div>}
          <div className="agent-picker" ref={agentPickerRef}>
            <button className="wb-chip" type="button" aria-haspopup="listbox" aria-expanded={agentMenuOpen} onClick={() => setAgentMenuOpen((open) => !open)} disabled={selectableAgents.length === 0}>
              <Bot size={15} />
              <span>{selectedAgent ? selectedAgent.name : '选择可用 Agent'}</span>
              <ChevronDown size={14} />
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
          <span className="wb-composer-hint">Enter 发送</span>
        </div>
        <div style={{ position: 'relative' }} ref={settingsRef}>
          <button className="wb-chip" type="button" aria-label="运行设置" aria-expanded={settingsOpen} aria-haspopup="true" onClick={() => setSettingsOpen((open) => !open)}><SlidersHorizontal size={15} /></button>
          {settingsOpen && <div className="wb-settings-panel" role="group" aria-label="运行设置">
            <label className="step-control"><span>最大步数</span><input aria-label="最大步数" type="number" value={maxStep} min={1} max={20} onChange={(event) => setMaxStep(Number(event.target.value))} onBlur={() => setMaxStep((value) => Number.isFinite(value) ? Math.max(1, Math.min(20, value)) : 10)} /></label>
            <small>步数越高，Agent 可以执行更多轮工具调用。</small>
          </div>}
        </div>
        {activeRunId ? <button className="wb-send wb-stop" type="button"
          disabled={cancelling && !slowCancel}
          aria-label={cancelling ? (slowCancel ? '重试停止运行' : '正在停止运行') : '停止运行'}
          title={cancelling ? (slowCancel ? '仍在等待服务端确认停止，可再次点击' : '正在停止…') : '停止运行'}
          onClick={() => onCancelRun?.(activeRunId)}>
          {cancelling ? <LoaderCircle className="spin" size={17} /> : <Square size={15} fill="currentColor" />}
        </button> : <button className="wb-send" type="submit" disabled={submitting || blockedByUpload || selectableAgents.length === 0} aria-label={submitting ? '正在发送' : '发送消息'}>{submitting ? <LoaderCircle className="spin" size={17} /> : <ArrowUp size={17} />}</button>}
      </div>
    </div>
    {activeRunId && <p className="composer-hint wb-cancel-hint" role="status">
      {cancelling ? (slowCancel ? '正在停止当前运行… 仍在等待服务端确认停止…' : '正在停止当前运行…') : '运行进行中；输入内容会保留，可随时停止。'}
    </p>}
    {(error || notice) && <p className="composer-hint">{error ? <span className="field-error" role="alert">{error}</span> : notice}</p>}
    <ConversationFilePreviewDialog file={previewFile} onClose={() => setPreviewFile(undefined)} />
  </form>;
}
