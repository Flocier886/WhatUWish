import * as Dialog from '@radix-ui/react-dialog';
import { ArrowLeft, Focus, PanelRightClose, PanelRightOpen, Pin, RotateCcw, X } from 'lucide-react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { useEffect, useState } from 'react';
import { SafeMarkdown } from '@/components/shared/SafeMarkdown';
import type { RuntimeOperation } from '@/domain/runtime/runtime-operation';
import { runtimeAssociationLabel, runtimeOperationStateLabel, runtimeStageStatusLabel, runtimeToolLabel } from '@/domain/runtime/runtime-operation-copy';
import { toolGoalCopy, toolInputCopy, toolResultCopy } from '@/domain/runtime/run-timeline';
import type {
  ArtifactReference, DesktopControlPayload, RunSummary, RuntimeEvent, SessionSummary,
} from '@/domain/runtime/types';
import type { ConversationFile as ConversationFileView } from '@/gateways/ConversationFileApi';
import { DesktopPreviewPanel } from './DesktopPreviewPanel';
import { HttpArtifactContentDataSource } from '@/features/artifacts/gateway/HttpArtifactContentDataSource';
import type { ArtifactContentDataSource } from '@/features/artifacts/gateway/ArtifactContentDataSource';
import {
  normalizeWorkspaceView,
  type RuntimeWorkspaceTarget,
  type RuntimeWorkspaceView,
} from './runtime-workspace-target';
import type { GenUiCanvas } from '@/features/genui/projectGenUiCanvases';
import { GenUiCanvasView } from '@/features/genui/GenUiCanvasView';
import { ArtifactWorkspaceContent } from './inspector/ArtifactWorkspaceContent';
import { FilesWorkspaceContent } from './inspector/FilesWorkspaceContent';
import { InspectorTabs } from './inspector/InspectorTabs';
import { LlmProcessList } from './inspector/LlmProcessList';
import { RunOverviewPanel, type ReplayLoadState } from './inspector/RunOverviewPanel';
import { deriveRunSummary } from './inspector/runFacts';
import styles from './RuntimeWorkspace.module.css';

const artifactDataSource = new HttpArtifactContentDataSource();

/** 检查器只读摘要：回答动作始终留在输入区 Dock。 */
export interface WaitingUserInputSummary {
  question: string;
  statusLabel: string;
  canAnswer: boolean;
}

export interface RuntimeWorkspaceProps {
  view: RuntimeWorkspaceView;
  target?: RuntimeWorkspaceTarget;
  following: boolean;
  hasNewActivity: boolean;
  sessionRunIds: string[];
  operationsByRunId: Record<string, RuntimeOperation[]>;
  genUiCanvasesByRunId?: Record<string, GenUiCanvas[]>;
  artifactsById: Record<string, ArtifactReference>;
  desktopControls?: DesktopControlPayload[];
  onCompleteDesktopControl?: (controlId: string) => Promise<boolean>;
  width: number;
  collapsed: boolean;
  focused: boolean;
  mobileOpen: boolean;
  /** T-27：嵌入外层 Dialog（桌面 680px 浮层 / 窄屏全屏），不再渲染内联列。 */
  embedded?: boolean;
  onMobileOpenChange: (open: boolean) => void;
  onMobileCloseAutoFocus: () => void;
  onSelect: (target: RuntimeWorkspaceTarget) => void;
  onViewChange: (view: RuntimeWorkspaceView) => void;
  onResumeFollowing: () => void;
  onWidthChange: (width: number) => void;
  onCollapsedChange: (collapsed: boolean) => void;
  onFocusedChange: (focused: boolean) => void;
  /** T-06 可选数据；W1 接线前缺省时按事件投影。 */
  runsById?: Record<string, RunSummary>;
  eventsByRunId?: Record<string, RuntimeEvent[]>;
  replayStateByRunId?: Record<string, ReplayLoadState>;
  session?: SessionSummary;
  sessionFiles?: ConversationFileView[];
  sessionFilesState?: ReplayLoadState;
  sessionFilesError?: string;
  hasFileAccess?: boolean;
  onRetryReplay?: (runId: string) => void;
  onRetrySessionFiles?: () => void;
  artifactDataSource?: ArtifactContentDataSource;
  /** T-09：等待中的问题摘要；只读，回答在下方 Dock 完成。 */
  waitingUserInput?: WaitingUserInputSummary;
  onFocusUserInput?: () => void;
  /** Agent 友好名；缺失时概览显示“执行 Agent”，不展示内部 agentId。 */
  agentDisplayNames?: Record<string, string>;
}

function operationElapsed(operation: RuntimeOperation): string | undefined {
  if (!operation.startedAt) return undefined;
  const end = operation.state === 'RUNNING' ? Date.now() : Date.parse(operation.updatedAt);
  const start = Date.parse(operation.startedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return undefined;
  const milliseconds = end - start;
  return milliseconds < 1000 ? `${milliseconds} ms` : `${(milliseconds / 1000).toFixed(1)} s`;
}

/**
 * T-08b §12.1.2：详情首屏顺序固定为
 * 工具名称 → 这一步的目的 → 输入摘要 → 结果摘要 → 失败原因 → 状态/耗时/第几步；
 * 原始 observation、完整 ID 与阶段细节折叠在“技术详情”里，默认不展开。
 */
function OperationDetails({ operation, runId, onSelect, showStageLinks = true }: { operation: RuntimeOperation; runId: string; onSelect: RuntimeWorkspaceProps['onSelect']; showStageLinks?: boolean }) {
  const label = runtimeToolLabel(operation.toolName, operation.isRich);
  const goal = toolGoalCopy(operation);
  const input = toolInputCopy(operation);
  const result = toolResultCopy(operation);
  const duration = operationElapsed(operation);
  return <div className={styles.detailBody}>
    <dl className={styles.facts}>
      <div><dt>执行动作</dt><dd>{label}</dd></div>
      {goal && <div><dt>这一步的目的</dt><dd>{goal.startsWith(label) ? goal : `${label}：${goal}`}</dd></div>}
      {input && <div><dt>输入摘要</dt><dd>{input}</dd></div>}
      {result && <div><dt>结果摘要</dt><dd>{result}</dd></div>}
      {operation.errorMessage && <div><dt>失败原因</dt><dd className={styles.error}>{operation.errorMessage}</dd></div>}
      <div><dt>状态 / 耗时 / 步骤</dt><dd>{runtimeOperationStateLabel(operation.state)}{duration ? ` · ${duration}` : ''}{operation.stepNo !== undefined ? ` · 第 ${operation.stepNo} 步` : ''}</dd></div>
    </dl>
    {operation.lifecycleStartMissing && <p className={styles.notice}>该历史记录缺少开始事件，已按现有过程和结果事实展示。</p>}
    {showStageLinks && operation.stages.length > 0 && <section><h3>过程阶段</h3><div className={styles.stageLinks}>{operation.stages.map((stage) => <button type="button" key={stage.stageId} onClick={() => onSelect({ kind: 'stage', runId, operationId: operation.operationId, stageId: stage.stageId })}><span><strong>{stage.label}</strong><small>{stage.summary}</small></span><span>查看</span></button>)}</div></section>}
    <details className={styles.technicalDetails}>
      <summary>技术详情</summary>
      <dl className={styles.facts}>
        <div><dt>操作 ID</dt><dd>{operation.operationId}</dd></div>
        {operation.toolCallId && <div><dt>工具调用 ID</dt><dd>{operation.toolCallId}</dd></div>}
        {operation.association && <div><dt>记录状态</dt><dd>{runtimeAssociationLabel(operation.association)}</dd></div>}
      </dl>
      {operation.argumentsSummary && <section><h3>原始参数摘要</h3><p>{operation.argumentsSummary}</p></section>}
      {operation.observation && <section><h3>原始 observation</h3><SafeMarkdown content={operation.observation} variant="compact" /></section>}
      {operation.stages.length > 0 && <section><h3>阶段细节</h3>{operation.stages.map((stage) => <div key={stage.stageId}><strong>{stage.label}</strong><p>{stage.summary}</p></div>)}</section>}
    </details>
  </div>;
}

function StageDetails({ operation, stageId }: { operation: RuntimeOperation; stageId: string }) {
  const stage = operation.stages.find((item) => item.stageId === stageId);
  if (!stage) return <div className={styles.empty}>这个阶段已不在当前运行投影中。</div>;
  return <div className={styles.detailBody}>
    <dl className={styles.facts}><div><dt>过程类型</dt><dd>{runtimeToolLabel(operation.toolName, operation.isRich)}</dd></div><div><dt>阶段状态</dt><dd>{runtimeStageStatusLabel(stage.status)}</dd></div></dl>
    <section><h3>{stage.label}</h3><p>{stage.summary}</p></section>
    {stage.unavailable && <p className={styles.notice}>当前客户端不了解该版本的展示协议，原始数据不会直接显示。</p>}
    {stage.details.length > 0 && <div className={styles.sourceList}>{stage.details.map((item, index) => <article key={`${item.label}-${index}`}>
      <div><strong>{item.label}</strong>{item.description && <small>{item.description}</small>}{item.label === '代码'
        ? <pre className={styles.codeDetail}><code>{item.value}</code></pre>
        : <span>{item.value}</span>}</div>
      {item.href && <a href={item.href} target="_blank" rel="noreferrer noopener" aria-label={`打开来源 ${item.label}`}>查看来源</a>}
    </article>)}</div>}
  </div>;
}

function resolveOperation(props: RuntimeWorkspaceProps): RuntimeOperation | undefined {
  const { target } = props;
  if (!target || target.kind === 'artifact' || target.kind === 'desktop' || target.kind === 'genui') return undefined;
  return props.operationsByRunId[target.runId]?.find((item) => item.operationId === target.operationId);
}

function ActivityWorkspaceContent({ props, mobile }: { props: RuntimeWorkspaceProps; mobile: boolean }) {
  const { target } = props;
  if (!target || target.kind === 'artifact') return <div className={styles.empty}>这次运行没有可展开的工具过程；回答已经显示在会话中。</div>;
  if (target.kind === 'genui') {
    const canvas = props.genUiCanvasesByRunId?.[target.runId]?.find((item) => item.id === target.canvasId);
    return canvas ? <GenUiCanvasView canvas={canvas} /> : <div className={styles.empty}>画布当前不可用。</div>;
  }
  const operation = resolveOperation(props);
  if (!operation) return <div className={styles.empty}>这个工具操作已不在当前会话投影中。</div>;
  if (mobile || !operation.isRich || operation.stages.length === 0) {
    return target.kind === 'stage'
      ? <StageDetails operation={operation} stageId={target.stageId} />
      : <OperationDetails operation={operation} runId={target.runId} onSelect={props.onSelect} />;
  }

  const overviewLabel = operation.toolName === 'deep_search_tool' ? '研究概览' : `${runtimeToolLabel(operation.toolName, true)}概览`;
  return <div className={styles.activityWorkbench}>
    <section className={styles.operationOverview} aria-label={overviewLabel}>
      <div><span>{overviewLabel}</span><strong>{runtimeOperationStateLabel(operation.state)}</strong></div>
      <p>{toolResultCopy(operation) || toolGoalCopy(operation) || '正在整理研究过程与可验证来源。'}</p>
      <button type="button" className={target.kind === 'operation' ? styles.stageActive : ''} onClick={() => props.onSelect({ kind: 'operation', runId: target.runId, operationId: operation.operationId })}>查看总体结果与限制</button>
    </section>
    <nav className={styles.stageNavigator} aria-label={operation.toolName === 'deep_search_tool' ? '研究阶段' : '执行阶段'}>
      {operation.stages.map((stage, index) => <button
        type="button"
        key={stage.stageId}
        className={target.kind === 'stage' && target.stageId === stage.stageId ? styles.stageActive : ''}
        onClick={() => props.onSelect({ kind: 'stage', runId: target.runId, operationId: operation.operationId, stageId: stage.stageId })}
      ><span>{index + 1}</span><span><strong>{stage.label}</strong><small>{stage.summary}</small></span></button>)}
    </nav>
    <div className={styles.stageContent}>
      {target.kind === 'stage'
        ? <StageDetails operation={operation} stageId={target.stageId} />
        : <OperationDetails operation={operation} runId={target.runId} onSelect={props.onSelect} showStageLinks={false} />}
    </div>
  </div>;
}

function ProcessWorkspaceContent({ props, mobile, runId, events, operations }: {
  props: RuntimeWorkspaceProps; mobile: boolean; runId?: string; events: RuntimeEvent[]; operations: RuntimeOperation[];
}) {
  const target = props.target && props.target.runId === runId ? props.target : undefined;
  if (!runId) return <div className={styles.empty}>选择一次运行查看过程</div>;
  const hasLlm = events.some((event) => event.eventType === 'LLM_RESPONSE');
  if (target && (target.kind === 'operation' || target.kind === 'stage' || target.kind === 'genui')) {
    return <div className={styles.processStack}>
      {hasLlm && <LlmProcessList events={events} />}
      <ActivityWorkspaceContent props={props} mobile={mobile} />
    </div>;
  }
  if (!hasLlm && operations.length === 0) {
    return <div className={styles.empty}>这次运行没有可展开的过程</div>;
  }
  return <div className={styles.processStack}>
    {hasLlm && <LlmProcessList events={events} />}
    {operations.length > 0 && <section className={styles.operationList} aria-label="工具操作">
      <h3>工具操作</h3>
      {operations.map((operation) => <button
        type="button"
        key={operation.operationId}
        onClick={() => props.onSelect({ kind: 'operation', runId, operationId: operation.operationId })}
      >
        <span><strong>{runtimeToolLabel(operation.toolName, operation.isRich)}</strong><small>{toolGoalCopy(operation) ?? toolResultCopy(operation) ?? ''}</small></span>
        <span>{runtimeOperationStateLabel(operation.state)}</span>
      </button>)}
    </section>}
  </div>;
}

function sessionArtifacts(props: RuntimeWorkspaceProps): ArtifactReference[] {
  const runIds = new Set(props.sessionRunIds);
  const artifacts = new Map<string, ArtifactReference>();
  Object.values(props.artifactsById).forEach((artifact) => {
    if (artifact.runId && runIds.has(artifact.runId)) artifacts.set(artifact.artifactId, artifact);
  });
  props.sessionRunIds.forEach((runId) => props.operationsByRunId[runId]?.forEach((operation) => {
    operation.artifactIds.forEach((artifactId) => {
      const artifact = props.artifactsById[artifactId];
      if (artifact) artifacts.set(artifactId, artifact.runId ? artifact : { ...artifact, runId });
    });
  }));
  return [...artifacts.values()];
}

function primaryArtifactIds(props: RuntimeWorkspaceProps): Record<string, string | undefined> {
  const result: Record<string, string | undefined> = {};
  props.sessionRunIds.forEach((runId) => {
    const events = props.eventsByRunId?.[runId] ?? [];
    const completed = [...events].reverse().find((event) => event.eventType === 'RUN_COMPLETED');
    const primary = (completed?.payload as { primaryArtifactId?: string } | undefined)?.primaryArtifactId;
    if (primary) result[runId] = primary;
  });
  return result;
}

function hasPendingDesktop(props: RuntimeWorkspaceProps): boolean {
  return Boolean(props.desktopControls?.some((item) => item.status === 'PENDING'));
}

function WorkspaceContent({ props, mobile }: { props: RuntimeWorkspaceProps; mobile: boolean }) {
  const requestedPanel = normalizeWorkspaceView(props.view);
  // URL 指向 desktop 但没有待处理接管时降级概览；W1 负责把 URL 一并改写。
  const panel = requestedPanel === 'desktop' && !hasPendingDesktop(props) ? 'overview' : requestedPanel;
  const selectedRunId = props.target?.runId ?? props.sessionRunIds.at(-1);
  const events = selectedRunId ? props.eventsByRunId?.[selectedRunId] ?? [] : [];
  const operations = selectedRunId ? props.operationsByRunId[selectedRunId] ?? [] : [];
  const artifacts = sessionArtifacts(props);
  const primaryByRun = primaryArtifactIds(props);
  const run = selectedRunId ? props.runsById?.[selectedRunId] ?? deriveRunSummary(selectedRunId, events) : undefined;
  const replayState: ReplayLoadState = selectedRunId
    ? props.replayStateByRunId?.[selectedRunId] ?? (events.length > 0 || run ? 'READY' : 'IDLE')
    : 'READY';
  const selectedArtifactId = props.target?.kind === 'artifact' ? props.target.artifactId : undefined;
  const dataSource = props.artifactDataSource ?? artifactDataSource;

  if (panel === 'desktop') {
    // target 可能仍停在过程/阶段（例如刚点击桌面 tab），此时回退到当前待处理接管。
    const targetControlId = props.target?.kind === 'desktop' ? props.target.controlId : undefined;
    const pending = [...(props.desktopControls ?? [])].reverse().find((item) => item.status === 'PENDING');
    const control = props.desktopControls?.find((item) => item.controlId === targetControlId) ?? pending;
    return control ? <DesktopPreviewPanel control={control} onClose={props.onResumeFollowing}
      onComplete={props.onCompleteDesktopControl ?? (async () => false)} />
      : <div className={styles.empty}>该桌面接管已结束</div>;
  }
  if (panel === 'overview') {
    return <RunOverviewPanel
      run={run}
      session={props.session}
      sessionRunCount={props.sessionRunIds.length}
      sessionArtifactCount={artifacts.length}
      operations={operations}
      artifacts={artifacts.filter((artifact) => !selectedRunId || artifact.runId === selectedRunId)}
      events={events}
      replayState={replayState}
      onRetry={selectedRunId && props.onRetryReplay ? () => props.onRetryReplay!(selectedRunId) : undefined}
      onOpenProcess={() => props.onViewChange('process')}
      onOpenArtifacts={() => props.onViewChange('artifacts')}
      onOpenFiles={() => props.onViewChange('files')}
      waitingUserInput={props.waitingUserInput}
      onFocusUserInput={props.onFocusUserInput}
      agentDisplayNames={props.agentDisplayNames}
    />;
  }
  if (panel === 'artifacts') {
    return <ArtifactWorkspaceContent
      artifacts={artifacts}
      runOrder={props.sessionRunIds}
      runsById={props.runsById}
      selectedArtifactId={selectedArtifactId}
      primaryArtifactIdByRun={primaryByRun}
      replayState={replayState}
      dataSource={dataSource}
      onSelectArtifact={(artifactId) => {
        const artifact = props.artifactsById[artifactId];
        const runId = artifact?.runId ?? selectedRunId ?? '';
        if (runId) props.onSelect({ kind: 'artifact', runId, artifactId });
      }}
      onRetry={selectedRunId && props.onRetryReplay ? () => props.onRetryReplay!(selectedRunId) : undefined}
    />;
  }
  if (panel === 'files') {
    const sessionId = props.session?.sessionId ?? events[0]?.sessionId ?? '';
    return <FilesWorkspaceContent
      sessionId={sessionId}
      files={props.sessionFiles}
      state={props.sessionFilesState}
      error={props.sessionFilesError}
      hasFileAccess={props.hasFileAccess}
      onRetry={props.onRetrySessionFiles}
    />;
  }
  return <ProcessWorkspaceContent props={props} mobile={mobile} runId={selectedRunId} events={events} operations={operations} />;
}

function titleFor(props: RuntimeWorkspaceProps, mobile = false): string {
  const panel = normalizeWorkspaceView(props.view);
  const { target } = props;
  if (panel === 'overview') {
    const runId = target?.runId ?? props.sessionRunIds.at(-1);
    return (runId ? props.runsById?.[runId] : undefined)?.task || (runId ? '运行概览' : '会话概览');
  }
  if (panel === 'artifacts') {
    if (target?.kind === 'artifact') return props.artifactsById[target.artifactId]?.name ?? '产物详情';
    return '产物';
  }
  if (panel === 'files') return '会话文件';
  if (panel === 'desktop') return '桌面预览';
  if (!target) return '运行过程';
  if (target.kind === 'artifact') return props.artifactsById[target.artifactId]?.name ?? '产物详情';
  if (target.kind === 'desktop') return '桌面预览';
  if (target.kind === 'genui') return '交互画布';
  const operation = props.operationsByRunId[target.runId]?.find((item) => item.operationId === target.operationId);
  if (target.kind === 'stage') return mobile ? operation?.stages.find((item) => item.stageId === target.stageId)?.label ?? '阶段详情' : operation?.toolName === 'deep_search_tool' ? '深度研究过程' : `${runtimeToolLabel(operation?.toolName ?? '', true)}过程`;
  return operation?.isRich ? `${runtimeToolLabel(operation.toolName, true)}详情` : runtimeToolLabel(operation?.toolName ?? '工具详情');
}

function headerContext(props: RuntimeWorkspaceProps): string {
  const panel = normalizeWorkspaceView(props.view);
  if (panel === 'overview') return '运行概览';
  if (panel === 'artifacts') return '产物';
  if (panel === 'files') return '当前会话文件';
  if (panel === 'desktop') return '用户接管';
  return props.following ? '正在跟随最新' : '已固定详情';
}

function Header({ props, mobile = false }: { props: RuntimeWorkspaceProps; mobile?: boolean }) {
  const stageTarget = props.target?.kind === 'stage' ? props.target : undefined;
  const parentOperation = stageTarget
    ? props.operationsByRunId[stageTarget.runId]?.find((item) => item.operationId === stageTarget.operationId)
    : undefined;
  return <header className={styles.header}>
    <div className={styles.headerCopy}>
      {mobile && stageTarget
        ? <button
            type="button"
            className={styles.parentLink}
            onClick={() => props.onSelect({ kind: 'operation', runId: stageTarget.runId, operationId: stageTarget.operationId })}
          ><ArrowLeft size={13} /><span>返回{parentOperation?.toolName === 'deep_search_tool' ? '研究概览' : '工具概览'}</span></button>
        : <span>{headerContext(props)}{!props.following && normalizeWorkspaceView(props.view) === 'process' && <Pin size={11} />}</span>}
      <h2>{titleFor(props, mobile)}</h2>
      {mobile && stageTarget && <small>{runtimeToolLabel(parentOperation?.toolName ?? '', parentOperation?.isRich)} / 过程阶段</small>}
    </div>
    <div className={styles.headerActions}>
      {(!props.following || props.hasNewActivity) && <button type="button" className={styles.resumeButton} onClick={props.onResumeFollowing} aria-label="恢复跟随最新" title="恢复跟随最新"><RotateCcw size={16} /><span>跟随最新</span></button>}
      {!mobile && <button type="button" onClick={() => props.onFocusedChange(!props.focused)} aria-label={props.focused ? '退出详情专注模式' : '进入详情专注模式'} title={props.focused ? '退出详情专注模式' : '进入详情专注模式'}><Focus size={16} /></button>}
      {mobile && <Dialog.Close aria-label="关闭运行详情" title="关闭运行详情"><X size={18} /></Dialog.Close>}
    </div>
  </header>;
}

function WorkspaceTabs({ props }: { props: RuntimeWorkspaceProps }) {
  const panel = normalizeWorkspaceView(props.view);
  const operations = props.sessionRunIds.reduce((count, runId) => count + (props.operationsByRunId[runId]?.length ?? 0), 0);
  const artifacts = sessionArtifacts(props).length;
  const showDesktop = Boolean(props.desktopControls?.some((item) => item.status === 'PENDING'));
  return <InspectorTabs
    panel={panel}
    processCount={operations}
    artifactCount={artifacts}
    fileCount={props.sessionFiles?.length}
    showDesktop={showDesktop}
    hasNewActivity={props.hasNewActivity}
    onChange={(next) => props.onViewChange(next)}
  />;
}

export function RuntimeWorkspace(props: RuntimeWorkspaceProps) {
  const [compact, setCompact] = useState(() => typeof window !== 'undefined'
    && Boolean(window.matchMedia?.('(max-width: 1040px)').matches));
  useEffect(() => {
    if (!window.matchMedia) return;
    const query = window.matchMedia('(max-width: 1040px)');
    const update = () => setCompact(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const beginResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = props.width;
    const move = (moveEvent: PointerEvent) => props.onWidthChange(Math.max(320, Math.min(620, startWidth + startX - moveEvent.clientX)));
    const end = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
  };
  const showDesktop = Boolean(props.desktopControls?.some((item) => item.status === 'PENDING'));
  const desktopDegraded = normalizeWorkspaceView(props.view) === 'desktop' && !showDesktop;

  if (props.embedded) {
    return <div className={styles.embedded}>
      <Header props={props} mobile />
      <WorkspaceTabs props={props} />
      {desktopDegraded && <p className={styles.degradeNotice} role="status">该桌面接管已结束</p>}
      <div className={styles.scroll}><WorkspaceContent props={props} mobile={false} /></div>
    </div>;
  }

  return <>
    <aside className={`${styles.desktop} ${props.collapsed ? styles.collapsed : ''}`} style={{ width: props.collapsed ? 48 : props.width }} aria-label="运行详情工作区">
      {!props.collapsed && <button type="button" className={styles.resizeHandle} aria-label="调整运行详情宽度" onPointerDown={beginResize} />}
      <button type="button" className={styles.collapseButton} onClick={() => props.onCollapsedChange(!props.collapsed)} aria-label={props.collapsed ? '展开运行详情' : '折叠运行详情'} title={props.collapsed ? '展开运行详情' : '折叠运行详情'}>{props.collapsed ? <PanelRightOpen size={18} /> : <PanelRightClose size={18} />}</button>
      {!props.collapsed && !compact && <>
        <Header props={props} />
        <WorkspaceTabs props={props} />
        {desktopDegraded && <p className={styles.degradeNotice} role="status">该桌面接管已结束</p>}
        <div className={styles.scroll}><WorkspaceContent props={props} mobile={false} /></div>
      </>}
    </aside>
    <Dialog.Root open={props.mobileOpen} onOpenChange={props.onMobileOpenChange}>
      <Dialog.Portal><Dialog.Overlay className={styles.overlay} /><Dialog.Content className={styles.mobile} aria-describedby={undefined} onCloseAutoFocus={(event) => { event.preventDefault(); props.onMobileCloseAutoFocus(); }}><Dialog.Title className={styles.visuallyHidden}>{titleFor(props, true)}</Dialog.Title><Header props={props} mobile /><WorkspaceTabs props={props} /><div className={styles.scroll}><WorkspaceContent props={props} mobile /></div></Dialog.Content></Dialog.Portal>
    </Dialog.Root>
  </>;
}
