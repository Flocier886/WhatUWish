import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowDown, ImagePlus, PanelRight } from 'lucide-react';
import { useRuntimeConsole } from '@/app/useRuntimeConsole';
import type { RunResolution } from '@/app/RuntimeProvider';
import { ErrorNotice } from '@/gateways/ErrorNotice';
import { AppError, toAppError } from '@/gateways/app-error';
import { mapErrorPresentation, type ErrorPresentation } from '@/gateways/error-presentation';
import { SessionRouteSync } from '@/app/SessionRouteSync';
import { panelForView, useInspectorRoute, viewForPanel } from '@/app/useInspectorRoute';
import { WorkbenchLayout } from '@/components/layout/WorkbenchLayout';
import { RouteLoading, RouteMessage } from '@/components/layout/RouteState';
import { TaskComposer } from '@/features/agents/TaskComposer';
import { ConversationStream } from '@/features/conversation/ConversationStream';
import { useFollowLatestOutput } from '@/features/conversation/useFollowLatestOutput';
import { projectRuntimeOperations } from '@/domain/runtime/runtime-operation';
import { RuntimeWorkspace } from '@/features/runtime-workspace/RuntimeWorkspace';
import type { RuntimeWorkspaceTarget } from '@/features/runtime-workspace/runtime-workspace-target';
import { useRuntimeWorkspaceSelection } from '@/features/runtime-workspace/useRuntimeWorkspaceSelection';
import { GenUiActionBridge } from '@/features/genui/GenUiActionBridge';
import { projectGenUiCanvases } from '@/features/genui/projectGenUiCanvases';

/** 停止失败用 T-02 展示模型，但保留任务文档规定的固定文案。 */
function presentCancelError(error: unknown): ErrorPresentation {
  const base = toAppError(error);
  let message = base.message;
  if (base.status === 409 || base.code === 'RUN_NOT_CANCELLABLE') message = '该运行已经结束，无需停止。';
  else if (base.status === 404 || base.code === 'NOT_FOUND') message = '运行不存在或已被删除。';
  else if (base.status === 0 || base.code === 'NETWORK_ERROR') message = '网络不可用，停止请求未发送。';
  return {
    ...mapErrorPresentation(new AppError({
      status: base.status, code: base.code, message,
      retryable: base.retryable, action: base.action, traceId: base.traceId,
    })),
    kind: 'inline',
    // 停止失败在输入区就地提示，不提供无目标的“返回”按钮。
    actionLabel: undefined,
    actionHref: undefined,
  };
}

/** 会话页：对话、输入框与按需检查器；URL 决定会话、Run 与面板。 */
export function ChatPage() {
  const { sessionId = '', runId: runIdPath } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { state, sessions, sessionSummaries, activeEvents, startRun, selectSession, createSessionResult, selectRun, resolveRun,
    loadReplay, desktopControls, completeDesktopControl, runsHasMore, runsLoadingEarlier, loadEarlierRuns, sessionViewState,
    cancelRun, cancellingRunIds, unstoppableRunIds, cancelErrors } = useRuntimeConsole();
  const inspector = useInspectorRoute();
  const [selectedAgentId, setSelectedAgentId] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const [suggestedTask, setSuggestedTask] = useState('');
  const [creatingSession, setCreatingSession] = useState(false);
  const [createSessionError, setCreateSessionError] = useState<string>();
  const [runLookup, setRunLookup] = useState<RunResolution | 'LOADING' | 'IDLE'>('IDLE');
  const [runLookupAttempt, setRunLookupAttempt] = useState(0);
  const [cancelNote, setCancelNote] = useState<string>();
  const runLookupKey = useRef('');
  const [workspaceFocused, setWorkspaceFocused] = useState(false);
  const [workspaceWidth, setWorkspaceWidth] = useState(() => {
    const stored = typeof window === 'undefined' ? undefined : window.sessionStorage.getItem('runtime-workspace-width');
    const parsed = stored ? Number(stored) : 480;
    return Number.isFinite(parsed) ? Math.max(360, Math.min(640, parsed)) : 480;
  });
  const conversationRef = useRef<HTMLDivElement>(null);
  const earlierScrollAnchor = useRef<{ sessionId: string; height: number; top: number } | null>(null);
  const { onScroll, hasUnreadOutput, returnToLatest } = useFollowLatestOutput(conversationRef, `${state.selectedRunId ?? ''}:${activeEvents.length}:${state.streamState}`);
  const sessionRunIds = useMemo(() => state.runIdsBySession[state.activeSessionId] ?? [], [state.activeSessionId, state.runIdsBySession]);
  /** 当前会话最近一条仍在执行（CONNECTING/RUNNING）的 Run，用于停止入口。 */
  const activeRunId = useMemo(() => {
    for (let index = sessionRunIds.length - 1; index >= 0; index -= 1) {
      const runId = sessionRunIds[index];
      const run = state.runsById[runId];
      // 回放中仍为 RUNNING 的 Run 可能在服务端继续执行；保留停止入口，由服务端 409/终态判定。
      // 已被服务端判定不可停止（409/404）的 Run 不再算活跃，避免把会话锁成只读。
      if (run && !unstoppableRunIds.has(runId) && (run.status === 'CONNECTING' || run.status === 'RUNNING')) return runId;
    }
    return undefined;
  }, [sessionRunIds, state.runsById, unstoppableRunIds]);
  const cancellingActiveRun = Boolean(activeRunId && cancellingRunIds.has(activeRunId));
  // 错误来源独立于停止入口：409/404 后入口消失，错误仍需可见。
  const unstoppableCancelError = useMemo(() => {
    for (let index = sessionRunIds.length - 1; index >= 0; index -= 1) {
      const runId = sessionRunIds[index];
      if (unstoppableRunIds.has(runId) && cancelErrors[runId]) return cancelErrors[runId];
    }
    return undefined;
  }, [cancelErrors, sessionRunIds, unstoppableRunIds]);
  const cancelError = activeRunId ? cancelErrors[activeRunId] : unstoppableCancelError;
  const cancelErrorPresentation = cancelError ? presentCancelError(cancelError) : undefined;
  const operationsByRunId = useMemo(() => Object.fromEntries(sessionRunIds.map((runId) => [
    runId,
    projectRuntimeOperations(state.eventsByRunId[runId] ?? [], state.artifactsById),
  ])), [sessionRunIds, state.artifactsById, state.eventsByRunId]);
  const genUiCanvasesByRunId = useMemo(() => Object.fromEntries(sessionRunIds.map((runId) => [
    runId, projectGenUiCanvases(state.eventsByRunId[runId] ?? []),
  ])), [sessionRunIds, state.eventsByRunId]);
  const workspaceTargets = useMemo<RuntimeWorkspaceTarget[]>(() => {
    const targets: RuntimeWorkspaceTarget[] = [];
    sessionRunIds.forEach((runId) => {
      genUiCanvasesByRunId[runId]?.forEach((canvas) => targets.push({ kind: 'genui', runId, canvasId: canvas.id }));
      desktopControls.filter((control) => control.sourceRunId === runId).forEach((control) =>
        targets.push({ kind: 'desktop', runId, controlId: control.controlId }));
      operationsByRunId[runId]?.forEach((operation) => {
        targets.push({ kind: 'operation', runId, operationId: operation.operationId });
        operation.stages.forEach((stage) => targets.push({ kind: 'stage', runId, operationId: operation.operationId, stageId: stage.stageId }));
      });
      Object.values(state.artifactsById).filter((artifact) => artifact.runId === runId).forEach((artifact) => targets.push({ kind: 'artifact', runId, artifactId: artifact.artifactId }));
    });
    return targets;
  }, [operationsByRunId, genUiCanvasesByRunId, sessionRunIds, state.artifactsById, desktopControls]);
  const latestActivityTarget = useMemo<RuntimeWorkspaceTarget | undefined>(() => {
    for (let index = sessionRunIds.length - 1; index >= 0; index -= 1) {
      const runId = sessionRunIds[index];
      const operations = operationsByRunId[runId];
      if (!operations?.length) continue;
      const operation = operations.at(-1)!;
      const stage = operation.stages.at(-1);
      return stage
        ? { kind: 'stage', runId, operationId: operation.operationId, stageId: stage.stageId }
        : { kind: 'operation', runId, operationId: operation.operationId };
    }
    return undefined;
  }, [operationsByRunId, sessionRunIds]);
  const latestArtifactTarget = useMemo<RuntimeWorkspaceTarget | undefined>(() => {
    for (let runIndex = sessionRunIds.length - 1; runIndex >= 0; runIndex -= 1) {
      const runId = sessionRunIds[runIndex];
      const events = state.eventsByRunId[runId] ?? [];
      for (let eventIndex = events.length - 1; eventIndex >= 0; eventIndex -= 1) {
        const event = events[eventIndex];
        if (event.eventType !== 'ARTIFACT_CREATED') continue;
        const artifactId = (event.payload as { artifactId?: string }).artifactId;
        if (artifactId && state.artifactsById[artifactId]) return { kind: 'artifact', runId, artifactId };
      }
    }
    return undefined;
  }, [sessionRunIds, state.artifactsById, state.eventsByRunId]);
  const workspace = useRuntimeWorkspaceSelection(state.activeSessionId, workspaceTargets, latestActivityTarget, latestArtifactTarget);
  const lastAutoOpenedDesktop = useRef('');
  const lastAutoOpenedCanvas = useRef('');

  const runIdForInspector = runIdPath ?? inspector.runParam;
  const panel = inspector.panel ?? (runIdForInspector ? 'overview' : undefined);
  const inspectorOpen = Boolean(panel);
  const knownRun = runIdForInspector ? state.runsById[runIdForInspector] : undefined;
  const runInSession = Boolean(knownRun && knownRun.sessionId === sessionId);
  const runResolution: RunResolution | 'LOADING' = !runIdForInspector
    ? 'FOUND'
    : knownRun ? (runInSession ? 'FOUND' : 'MISSING')
      : runLookup === 'IDLE' ? 'LOADING' : runLookup;

  const closeInspector = useCallback(() => {
    if (!runIdPath) { inspector.closePanel(); return; }
    // 关闭路径驱动的 Run 检查器时退回会话 URL，保留其它查询参数。
    const params = new URLSearchParams(location.search);
    params.delete('panel');
    params.delete('run');
    params.delete('artifactId');
    const search = params.toString();
    navigate(`/c/${sessionId}${search ? `?${search}` : ''}`, { replace: true });
  }, [inspector, location.search, navigate, runIdPath, sessionId]);

  useEffect(() => {
    if (!inspectorOpen || workspace.mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') closeInspector(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectorOpen, workspace.mobileOpen, closeInspector]);

  const selectWorkspaceTarget = (target: RuntimeWorkspaceTarget) => {
    workspace.select(target);
    if (target.kind === 'artifact') {
      // 选产物写入 URL：面板 artifacts + artifactId，刷新/后退可恢复。
      inspector.selectArtifact(target.artifactId);
      return;
    }
    inspector.openPanel(target.kind === 'desktop' ? 'desktop' : 'process');
  };

  useEffect(() => {
    if (!selectedAgentId) setSelectedAgentId(state.agents.find((agent) => agent.availability === 'AVAILABLE')?.agentId);
  }, [selectedAgentId, state.agents]);

  useEffect(() => { setCancelNote(undefined); }, [sessionId]);

  // 深链 Run 可能不在首屏分页内：定向取一次 replay 并校验所属会话，不无界翻页。
  useEffect(() => {
    if (!runIdForInspector || sessionViewState !== 'READY') {
      setRunLookup('IDLE');
      // 离开检查器或会话未就绪时清空去重键，保证再次进入同一深链会重新解析。
      runLookupKey.current = '';
      return;
    }
    const run = state.runsById[runIdForInspector];
    if (run) {
      setRunLookup(run.sessionId === sessionId ? 'FOUND' : 'MISSING');
      runLookupKey.current = '';
      return;
    }
    const key = `${sessionId}:${runIdForInspector}:${runLookupAttempt}`;
    if (runLookupKey.current === key) return;
    runLookupKey.current = key;
    setRunLookup('LOADING');
    void resolveRun(runIdForInspector, sessionId).then((result) => {
      if (runLookupKey.current === key) setRunLookup(result);
    });
  }, [runIdForInspector, sessionViewState, state.runsById, sessionId, resolveRun, runLookupAttempt]);

  useEffect(() => {
    if (!runIdForInspector || !runInSession || state.selectedRunId === runIdForInspector) return;
    selectRun(runIdForInspector);
  }, [runIdForInspector, runInSession, state.selectedRunId, selectRun]);

  /** 深链到 /runs/:runId 时，把检查器定位到该 Run 最近的活动或产物。 */
  const runWorkspaceTarget = useMemo<RuntimeWorkspaceTarget | undefined>(() => {
    if (!runIdForInspector) return undefined;
    const operation = (operationsByRunId[runIdForInspector] ?? []).at(-1);
    if (operation) {
      const stage = operation.stages.at(-1);
      return stage
        ? { kind: 'stage', runId: runIdForInspector, operationId: operation.operationId, stageId: stage.stageId }
        : { kind: 'operation', runId: runIdForInspector, operationId: operation.operationId };
    }
    const artifact = Object.values(state.artifactsById).find((item) => item.runId === runIdForInspector);
    return artifact ? { kind: 'artifact', runId: runIdForInspector, artifactId: artifact.artifactId } : undefined;
  }, [runIdForInspector, operationsByRunId, state.artifactsById]);

  useEffect(() => {
    if (runResolution !== 'FOUND' || !runWorkspaceTarget || (panel !== 'overview' && panel !== 'process')) return;
    if (!workspace.following) return;
    workspace.select(runWorkspaceTarget);
  }, [runResolution, runWorkspaceTarget, panel, workspace]);

  useEffect(() => {
    if (panel !== 'artifacts' || !inspector.artifactId) return;
    const artifact = state.artifactsById[inspector.artifactId];
    if (!artifact?.runId) return;
    if (workspace.target?.kind === 'artifact' && workspace.target.artifactId === artifact.artifactId) return;
    workspace.select({ kind: 'artifact', runId: artifact.runId, artifactId: artifact.artifactId });
  }, [panel, inspector.artifactId, state.artifactsById, workspace]);

  useEffect(() => {
    const pending = desktopControls.find((control) => control.status === 'PENDING'
      && (control.holdUntil === undefined || control.holdUntil > Date.now() / 1000) && control.streamUrl);
    if (!pending) {
      lastAutoOpenedDesktop.current = '';
      return;
    }
    const key = `${state.activeSessionId}:${pending.controlId}`;
    if (lastAutoOpenedDesktop.current === key) return;
    lastAutoOpenedDesktop.current = key;
    inspector.openPanel('desktop');
    workspace.select({ kind: 'desktop', runId: pending.sourceRunId, controlId: pending.controlId });
  }, [desktopControls, state.activeSessionId, workspace, inspector]);

  useEffect(() => {
    for (let runIndex = sessionRunIds.length - 1; runIndex >= 0; runIndex -= 1) {
      const runId = sessionRunIds[runIndex];
      if (state.runsById[runId]?.isHistorical) continue;
      const publication = [...(operationsByRunId[runId] ?? [])].reverse()
        .find((operation) => operation.canvasPresentation?.data.openInPanel
          && state.artifactsById[operation.canvasPresentation.data.artifactId]);
      if (!publication?.canvasPresentation) continue;
      const artifactId = publication.canvasPresentation.data.artifactId;
      const key = state.activeSessionId + ':' + runId + ':' + publication.operationId;
      if (lastAutoOpenedCanvas.current === key) break;
      lastAutoOpenedCanvas.current = key;
      inspector.openPanel('artifacts');
      workspace.select({ kind: 'artifact', runId, artifactId });
      break;
    }
  }, [operationsByRunId, sessionRunIds, state.activeSessionId, state.artifactsById, state.runsById, workspace, inspector]);

  const changeWorkspaceWidth = (width: number) => {
    setWorkspaceWidth(width);
    window.sessionStorage.setItem('runtime-workspace-width', String(Math.round(width)));
  };

  // 归档会话允许只读打开：输入区禁用并给出提示。
  const activeSessionSummary = sessionSummaries[sessionId] ?? sessions.find((session) => session.sessionId === sessionId);
  const sessionArchived = activeSessionSummary?.archived === true;

  const submit = async (task: string, maxStep: number, fileIds?: string[]): Promise<boolean> => {
    if (!selectedAgentId || sessionArchived || activeRunId) return false;
    setSubmitting(true);
    try {
      const result = await startRun({ agentId: selectedAgentId, sessionId, task, maxStep, fileIds });
      return result.ok;
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelRun = (runId: string) => {
    setCancelNote(undefined);
    void cancelRun(runId).then((outcome) => {
      // accepted=false 表示服务端已有终态；提示即可，本地状态由权威回放更新。
      if (outcome.ok && !outcome.accepted) setCancelNote('该运行已结束。');
    });
  };

  const startNewSession = async () => {
    setCreatingSession(true);
    setCreateSessionError(undefined);
    try {
      const result = await createSessionResult();
      if (result.ok && result.sessionId) navigate(`/c/${result.sessionId}`);
      else setCreateSessionError(result.message ?? '无法创建新对话，请稍后重试。');
    } finally {
      setCreatingSession(false);
    }
  };

  const activeSessionTitle = activeSessionSummary?.title
    ?? (sessionViewState === 'READY' ? '新对话' : sessionViewState === 'NOT_FOUND' ? '会话不存在' : '正在加载会话…');

  const loadEarlier = () => {
    const element = conversationRef.current;
    if (element && runsHasMore && !runsLoadingEarlier) {
      earlierScrollAnchor.current = {
        sessionId: state.activeSessionId, height: element.scrollHeight, top: element.scrollTop,
      };
    }
    void loadEarlierRuns();
  };

  useLayoutEffect(() => {
    const anchor = earlierScrollAnchor.current;
    const element = conversationRef.current;
    if (!anchor || !element) return;
    earlierScrollAnchor.current = null;
    if (anchor.sessionId !== state.activeSessionId) return;
    element.scrollTop = anchor.top + (element.scrollHeight - anchor.height);
  }, [state.activeSessionId, state.runIdsBySession]);

  const actions = <>
    <Link className="wb-icon-button" to="/images" aria-label="打开图片生成工作台" title="图片生成"><ImagePlus size={17} /></Link>
    {sessionViewState === 'READY' && <button type="button" className="wb-icon-button" aria-label={inspectorOpen ? '关闭检查器' : '打开检查器'}
      title={inspectorOpen ? '关闭检查器' : '打开检查器'} aria-pressed={inspectorOpen}
      onClick={() => { if (inspectorOpen) closeInspector(); else inspector.openPanel('overview'); }}><PanelRight size={17} /></button>}
  </>;

  return <WorkbenchLayout title={activeSessionTitle} subtitle={sessionViewState === 'READY' ? undefined : '会话'} actions={actions}>
    <SessionRouteSync sessionId={sessionId} />
    <GenUiActionBridge busy={submitting || state.streamState === 'STREAMING'} sendMessage={(message) => { void submit(message, 20); }} />
    {sessionViewState === 'IDLE' || sessionViewState === 'LOADING'
      ? <div className="wb-chat"><RouteLoading label="正在加载会话…" description="正在恢复消息、运行记录与输入状态。" /></div>
      : sessionViewState === 'NOT_FOUND'
        ? <div className="wb-chat"><RouteMessage tone="warning" title="会话不存在或已被删除"
          description="该会话可能属于其他账号、已经删除，或者链接不完整。"
          actions={<>
            {createSessionError && <p className="wb-route-inline-error">{createSessionError}</p>}
            <button type="button" className="wb-route-button" onClick={() => navigate('/')}>回工作台</button>
            <button type="button" className="wb-route-button wb-route-button-primary" disabled={creatingSession} onClick={() => { void startNewSession(); }}>
              {creatingSession ? '正在新建…' : '新建会话'}
            </button>
          </>} /></div>
        : sessionViewState === 'ERROR'
          ? <div className="wb-chat"><RouteMessage tone="warning" title="加载失败，请重试"
            description="暂时无法读取会话内容。请检查网络后重试，或先回到工作台。"
            actions={<><button type="button" className="wb-route-button wb-route-button-primary" onClick={() => { void selectSession(sessionId); }}>重试</button>
              <button type="button" className="wb-route-button" onClick={() => navigate('/')}>回工作台</button></>} /></div>
          : <div className="wb-chat">
            <div className="conversation-scroll" ref={conversationRef} onScroll={onScroll}>
              <ConversationStream state={state} operationsByRunId={operationsByRunId} desktopControls={desktopControls}
                onCompleteDesktopControl={completeDesktopControl} workspaceTarget={workspace.target}
                onWorkspaceSelect={selectWorkspaceTarget} onSuggestionSelect={setSuggestedTask}
                hasEarlierRuns={runsHasMore} loadingEarlierRuns={runsLoadingEarlier} onLoadEarlier={loadEarlier} />
            </div>
            {hasUnreadOutput && <button className="return-latest-button" type="button" onClick={returnToLatest}><ArrowDown size={15} /> 返回最新输出</button>}
            {createSessionError && <p className="wb-inline-alert" role="alert">{createSessionError}
              <button type="button" onClick={() => { void startNewSession(); }} disabled={creatingSession}>重试</button></p>}
            {sessionArchived && <p className="wb-inline-alert" id="archived-session-notice" role="status">此会话已归档，取消归档后可继续。</p>}
            {cancelNote && <p className="wb-inline-alert" role="status">{cancelNote}</p>}
            {cancelErrorPresentation && <ErrorNotice presentation={cancelErrorPresentation} />}
            <fieldset disabled={sessionArchived} aria-describedby={sessionArchived ? 'archived-session-notice' : undefined}
              style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
              <TaskComposer agents={state.agents} selectedAgentId={selectedAgentId} sessionId={sessionId}
                activeRunId={activeRunId} cancelling={cancellingActiveRun} onCancelRun={handleCancelRun}
                onSelect={setSelectedAgentId} onCreateSession={startNewSession}
                submitting={submitting} onSubmit={submit} suggestedTask={suggestedTask}
                onSuggestedTaskUsed={() => setSuggestedTask('')} />
            </fieldset>
          </div>}
    {inspectorOpen && <div className={`wb-inspector ${workspaceFocused ? 'wb-inspector-expanded' : ''}`} role="complementary" aria-label="检查器" style={{ width: workspaceFocused ? '100%' : workspaceWidth }}>
      {runResolution === 'LOADING'
        ? <div className="wb-inspector-state" role="status">
          <h2>正在加载运行记录…</h2>
          <p>该运行可能位于更早的分页中。</p>
        </div>
        : runResolution === 'MISSING'
          ? <div className="wb-inspector-state" role="status">
            <h2>运行不存在或已删除</h2>
            <p>它可能属于其他会话，或已经被清理。</p>
            <button type="button" className="wb-route-button" onClick={closeInspector}>关闭检查器</button>
          </div>
          : runResolution === 'ERROR'
            ? <div className="wb-inspector-state" role="alert">
              <h2>无法加载该运行</h2>
              <p>网络或服务暂时不可用，请重试。</p>
              <div className="wb-route-actions">
                <button type="button" className="wb-route-button wb-route-button-primary" onClick={() => setRunLookupAttempt((value) => value + 1)}>重试</button>
                <button type="button" className="wb-route-button" onClick={closeInspector}>关闭检查器</button>
              </div>
            </div>
            : <RuntimeWorkspace
          view={panel ? viewForPanel(panel) : workspace.view}
          target={workspace.target}
          following={workspace.following}
          hasNewActivity={workspace.hasNewActivity}
          sessionRunIds={sessionRunIds}
          operationsByRunId={operationsByRunId}
          genUiCanvasesByRunId={genUiCanvasesByRunId}
          artifactsById={state.artifactsById}
          desktopControls={desktopControls}
          onCompleteDesktopControl={completeDesktopControl}
          width={workspaceWidth}
          collapsed={false}
          focused={workspaceFocused}
          mobileOpen={workspace.mobileOpen}
          onMobileOpenChange={workspace.setMobileOpen}
          onMobileCloseAutoFocus={workspace.restoreMobileTriggerFocus}
          onSelect={selectWorkspaceTarget}
          onViewChange={(view) => { workspace.selectView(view); inspector.selectPanel(panelForView(view)); }}
          onResumeFollowing={workspace.resumeFollowing}
          onWidthChange={changeWorkspaceWidth}
          onCollapsedChange={closeInspector}
          onFocusedChange={setWorkspaceFocused}
          runsById={state.runsById}
          eventsByRunId={state.eventsByRunId}
          session={activeSessionSummary ?? {
            sessionId, title: activeSessionTitle, updatedAt: '', runCount: sessionRunIds.length,
          }}
          hasFileAccess={Boolean(sessionId)}
          onRetryReplay={(runId) => { void loadReplay(runId); }}
        />}
    </div>}
  </WorkbenchLayout>;
}
