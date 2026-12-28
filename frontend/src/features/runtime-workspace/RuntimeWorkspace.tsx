import { questionPresentation } from '@/features/conversation/process-status';
import { ArrowLeft, Focus, PanelRightClose, PanelRightOpen, X } from 'lucide-react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { useEffect, useState } from 'react';
import { Sheet } from '@/components/ui';
import { SafeMarkdown } from '@/components/shared/SafeMarkdown';
import type { RuntimeOperation } from '@/domain/runtime/runtime-operation';
import { runtimeOperationStateLabel, runtimeStageStatusLabel, runtimeToolLabel } from '@/domain/runtime/runtime-operation-copy';
import { runPrimaryArtifactId, toolGoalCopy, toolResultCopy } from '@/domain/runtime/run-timeline';
import { hasTokenSummary } from '@/domain/runtime/observability';
import type {
  ArtifactReference, DesktopControlPayload, RunSummary, RuntimeEvent, SessionSummary, ToolArgsDraft, UserInputStatus,
} from '@/domain/runtime/types';
import { isTerminalStatus } from '@/domain/runtime/types';
import type { ConversationFile as ConversationFileView } from '@/gateways/ConversationFileApi';
import { DesktopPreviewPanel } from './DesktopPreviewPanel';
import { HttpArtifactContentDataSource } from '@/features/artifacts/gateway/HttpArtifactContentDataSource';
import type { ArtifactContentDataSource } from '@/features/artifacts/gateway/ArtifactContentDataSource';
import {
  normalizeWorkspaceView,
  type ReplayLoadState,
  type RuntimeWorkspaceTarget,
  type RuntimeWorkspaceView,
} from './runtime-workspace-target';
import type { GenUiCanvas } from '@/features/genui/projectGenUiCanvases';
import { LazyGenUiCanvasView } from '@/features/genui/LazyGenUiCanvasView';
import { ToolDetailPanel } from './tool-detail/ToolDetailPanel';
import { ToolArgsDraftPanel } from './tool-detail/ToolArgsDraftPanel';
import { ArtifactWorkspaceContent } from './inspector/ArtifactWorkspaceContent';
import { FilesWorkspaceContent } from './inspector/FilesWorkspaceContent';
import { InspectorTabs } from './inspector/InspectorTabs';
import { LlmProcessList } from './inspector/LlmProcessList';
import { RunObservabilityOverview } from './inspector/RunObservabilityOverview';
import styles from './RuntimeWorkspace.module.css';

const artifactDataSource = new HttpArtifactContentDataSource();

export interface RuntimeWorkspaceProps {
  view: RuntimeWorkspaceView;
  target?: RuntimeWorkspaceTarget;
  sessionRunIds: string[];
  operationsByRunId: Record<string, RuntimeOperation[]>;
  genUiCanvasesByRunId?: Record<string, GenUiCanvas[]>;
  artifactsById: Record<string, ArtifactReference>;
  /** T-156 R1：live-only 工具参数草稿；仅供 args-draft target 渲染，不进入操作投影。 */
  toolArgsDraftsByToolCallId?: Record<string, ToolArgsDraft>;
  desktopControls?: DesktopControlPayload[];
  onCompleteDesktopControl?: (controlId: string) => Promise<boolean>;
  width: number;
  collapsed: boolean;
  focused: boolean;
  mobileOpen: boolean;
  /** T-27：嵌入外层 Dialog（桌面 680px 浮层 / 窄屏全屏），不再渲染内联列。 */
  embedded?: boolean;
  /** 嵌入外层 Dialog/停靠检查器时由宿主提供的关闭动作。 */
  onEmbeddedClose?: () => void;
  onMobileOpenChange: (open: boolean) => void;
  onMobileCloseAutoFocus: () => void;
  onSelect: (target: RuntimeWorkspaceTarget) => void;
  /** 产物预览“全部产物”返回列表：只清 URL artifactId，不关 host。 */
  onClearArtifactSelection?: () => void;
  onViewChange: (view: RuntimeWorkspaceView) => void;
  onWidthChange: (width: number) => void;
  onCollapsedChange: (collapsed: boolean) => void;
  onFocusedChange: (focused: boolean) => void;
  /** T-06 可选数据；W1 接线前缺省时按事件投影。 */
  runsById?: Record<string, RunSummary>;
  /** HITL 问题生命周期快照；用于覆盖源 Run 的 WAITING_USER_INPUT 遗留状态。 */
  userInputStatusByRunId?: Record<string, UserInputStatus>;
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
}

function StageDetails({ operation, stageId }: { operation: RuntimeOperation; stageId: string }) {
  const stage = operation.stages.find((item) => item.stageId === stageId);
  if (!stage) return <div className={styles.empty}>这个阶段已不在当前运行投影中。</div>;
  return <div className={styles.detailBody}>
    <dl className={styles.facts}><div><dt>过程类型</dt><dd>{runtimeToolLabel(operation.toolName, operation.isRich)}</dd></div><div><dt>阶段状态</dt><dd>{runtimeStageStatusLabel(stage.status)}</dd></div></dl>
    <section><h3>{stage.label}</h3><SafeMarkdown content={stage.summary} variant="answer" /></section>
    {stage.unavailable && <p className={styles.notice}>当前客户端不了解该版本的展示协议，原始数据不会直接显示。</p>}
    {stage.details.length > 0 && <div className={styles.sourceList}>{stage.details.map((item, index) => <article key={`${item.label}-${index}`}>
      <div><strong>{item.label}</strong>{item.description && <small>{item.description}</small>}{item.label === '代码'
        ? <pre className={styles.codeDetail}><code>{item.value}</code></pre>
        : <SafeMarkdown content={item.value} variant="answer" />}</div>
      {item.href && <a href={item.href} target="_blank" rel="noreferrer noopener" aria-label={`打开来源 ${item.label}`}>查看来源</a>}
    </article>)}</div>}
  </div>;
}

function resolveOperation(props: RuntimeWorkspaceProps): RuntimeOperation | undefined {
  const { target } = props;
  // T-156 R1：args-draft 不是 RuntimeOperation，不能伪造 operationId；只解析正式工具 target。
  if (!target || (target.kind !== 'operation' && target.kind !== 'stage')) return undefined;
  return props.operationsByRunId[target.runId]?.find((item) => item.operationId === target.operationId);
}

function ActivityWorkspaceContent({ props }: { props: RuntimeWorkspaceProps }) {
  const { target } = props;
  if (!target || target.kind === 'artifact') return <div className={styles.empty}>这次运行没有可展开的工具过程；回答已经显示在会话中。</div>;
  if (target.kind === 'genui') {
    const canvas = props.genUiCanvasesByRunId?.[target.runId]?.find((item) => item.id === target.canvasId);
    return canvas ? <LazyGenUiCanvasView canvas={canvas} /> : <div className={styles.empty}>画布当前不可用。</div>;
  }
  const operation = resolveOperation(props);
  if (!operation) return <div className={styles.empty}>这个工具操作已不在当前会话投影中。</div>;
  if (target.kind === 'stage') return <StageDetails operation={operation} stageId={target.stageId} />;
  const artifacts = operation.artifactIds
    .map((artifactId) => props.artifactsById[artifactId])
    .filter((artifact): artifact is ArtifactReference => Boolean(artifact));
  return <div className={styles.processTool}>
    <ToolDetailPanel
      operation={operation}
      runId={target.runId}
      runStatus={props.runsById?.[target.runId]?.status}
      questionStatus={props.userInputStatusByRunId?.[target.runId]}
      artifacts={artifacts}
      historical={props.runsById?.[target.runId]?.isHistorical === true}
      id={`tool-detail-${operation.operationId}`}
      embedded
      onClose={() => undefined}
      artifactDataSource={props.artifactDataSource}
    />
    {operation.stages.length > 0 && <section className={styles.stageSection} aria-label="过程阶段">
      <h3>过程阶段</h3>
      <div className={styles.stageLinks}>{operation.stages.map((stage) => <button type="button" key={stage.stageId}
        onClick={() => props.onSelect({ kind: 'stage', runId: target.runId, operationId: operation.operationId, stageId: stage.stageId })}>
        <span><strong>{stage.label}</strong><small>{stage.summary}</small></span>
        <span>{runtimeStageStatusLabel(stage.status)}</span>
      </button>)}</div>
    </section>}
  </div>;
}

function ProcessWorkspaceContent({ props, runId, events, operations }: {
  props: RuntimeWorkspaceProps; runId?: string; events: RuntimeEvent[]; operations: RuntimeOperation[];
}) {
  const target = props.target && props.target.runId === runId ? props.target : undefined;
  if (!runId) return <div className={styles.empty}>选择一次运行查看过程</div>;
  const run = props.runsById?.[runId];
  const retry = run?.llmRetry ?? null;
  // 旧回放没有新字段时整块隐藏；有数据或仍在运行/等待用量时才显示概览。
  const showOverview = Boolean(run && (!run.isHistorical || run.contextUsage != null || run.tokenSummary != null));
  const overview = showOverview && run ? <RunObservabilityOverview run={run} /> : null;
  // RunObservabilityOverview 在已结束且无任何用量数据时不渲染；空态判断以实际可展示内容为准。
  const overviewVisible = Boolean(
    showOverview && run
    && !(run.status !== 'WAITING_USER_INPUT' && isTerminalStatus(run.status)
      && !run.contextUsage && !hasTokenSummary(run.tokenSummary)),
  );
  const hasLlm = events.some((event) => event.eventType === 'LLM_RESPONSE'
    || event.eventType === 'LLM_FAILED'
    || event.eventType === 'LLM_REASONING')
    || Boolean(retry);
  // 单一状态源：概览、模型步骤/思考/重试或工具操作任一存在即可展开，避免空文案与过程面板同时出现。
  const hasProcessContent = overviewVisible || hasLlm || operations.length > 0;
  // T-156 R1：草稿 target 直接渲染参数面板；STARTED 清除草稿后 target 由 selection 回退到工具操作。
  if (target?.kind === 'args-draft') {
    const draft = props.toolArgsDraftsByToolCallId?.[target.toolCallId];
    return <div className={styles.processStack}>
      {overview}
      {draft
        ? <ToolArgsDraftPanel draft={draft} />
        : <div className={styles.empty} data-testid="tool-args-draft-ended">该参数草稿已结束，执行过程请查看正式工具操作。</div>}
      {hasLlm && <LlmProcessList events={events} retry={retry} />}
    </div>;
  }
  if (target && (target.kind === 'operation' || target.kind === 'stage' || target.kind === 'genui')) {
    return <div className={styles.processStack}>
      {overview}
      <ActivityWorkspaceContent props={props} />
      {hasLlm && <LlmProcessList events={events} retry={retry} />}
    </div>;
  }
  if (!hasProcessContent) {
    return <div className={styles.empty}>这次运行没有可展开的过程</div>;
  }
  return <div className={styles.processStack}>
    {overview}
    {operations.length > 0 && <section className={styles.operationList} aria-label="工具操作">
      <h3>工具操作</h3>
      {operations.map((operation) => {
        const question = questionPresentation(operation, run?.status, props.userInputStatusByRunId?.[runId]);
        return <button
        type="button"
        key={operation.operationId}
        onClick={() => props.onSelect({ kind: 'operation', runId, operationId: operation.operationId })}
      >
        <span><strong>{question?.label ?? runtimeToolLabel(operation.toolName, operation.isRich)}</strong><small>{toolGoalCopy(operation) ?? toolResultCopy(operation) ?? ''}</small></span>
        {!question && <span>{runtimeOperationStateLabel(operation.state)}</span>}
      </button>;
      })}
    </section>}
    {hasLlm && <LlmProcessList events={events} retry={retry} />}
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
    const primary = runPrimaryArtifactId(props.eventsByRunId?.[runId] ?? []);
    if (primary) result[runId] = primary;
  });
  return result;
}

function hasPendingDesktop(props: RuntimeWorkspaceProps): boolean {
  return Boolean(props.desktopControls?.some((item) => item.status === 'PENDING'));
}

/**
 * T-20261214-201：深链契约（spec §5.3）里的 `?artifactId=` 是活动产物唯一真源。
 * 父层只在产物仍存在时把 URL 转成 target；缺失时 target 为 undefined，这里把 URL 值传给
 * 产物工作区，仅用于「链接的产物不存在或已删除」说明与回列表，不创建标签、不写回 URL。
 */
function deepLinkArtifactIdFromUrl(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    return new URLSearchParams(window.location.search).get('artifactId') ?? undefined;
  } catch {
    return undefined;
  }
}

/** 没有显式 target 时默认选最新 Run；不依赖 sessionRunIds 的插入顺序。 */
function defaultSelectedRunId(props: RuntimeWorkspaceProps): string | undefined {
  const runs = props.sessionRunIds
    .map((runId) => props.runsById?.[runId])
    .filter((run): run is RunSummary => Boolean(run));
  if (runs.length === props.sessionRunIds.length && runs.length > 0) {
    return [...runs].sort((left, right) => (left.startedAt ?? '').localeCompare(right.startedAt ?? '')).at(-1)?.runId;
  }
  return props.sessionRunIds.at(-1);
}

function WorkspaceContent({ props }: { props: RuntimeWorkspaceProps }) {
  const requestedPanel = normalizeWorkspaceView(props.view);
  // URL 指向 desktop 但没有待处理接管时降级过程；W1 负责把 URL 一并改写。
  const panel = requestedPanel === 'desktop' && !hasPendingDesktop(props) ? 'process' : requestedPanel;
  const selectedRunId = props.target?.runId ?? defaultSelectedRunId(props);
  const events = selectedRunId ? props.eventsByRunId?.[selectedRunId] ?? [] : [];
  const operations = selectedRunId ? props.operationsByRunId[selectedRunId] ?? [] : [];
  const artifacts = sessionArtifacts(props);
  const primaryByRun = primaryArtifactIds(props);
  const replayState: ReplayLoadState = selectedRunId
    ? props.replayStateByRunId?.[selectedRunId] ?? (events.length > 0 ? 'READY' : 'IDLE')
    : 'READY';
  const selectedArtifactId = props.target?.kind === 'artifact' ? props.target.artifactId : undefined;
  const dataSource = props.artifactDataSource ?? artifactDataSource;

  if (panel === 'desktop') {
    // target 可能仍停在过程/阶段（例如刚点击桌面 tab），此时回退到当前待处理接管。
    const targetControlId = props.target?.kind === 'desktop' ? props.target.controlId : undefined;
    const pending = [...(props.desktopControls ?? [])].reverse().find((item) => item.status === 'PENDING');
    const control = props.desktopControls?.find((item) => item.controlId === targetControlId) ?? pending;
    return control ? <DesktopPreviewPanel control={control} onClose={() => props.onViewChange('process')}
      onComplete={props.onCompleteDesktopControl ?? (async () => false)} />
      : <div className={styles.empty}>该桌面接管已结束</div>;
  }
  if (panel === 'canvas') {
    const targetCanvas = props.target?.kind === 'genui' ? props.target : undefined;
    const canvases = props.sessionRunIds.flatMap((runId) => props.genUiCanvasesByRunId?.[runId] ?? []);
    const selectedCanvas = targetCanvas
      ? props.genUiCanvasesByRunId?.[targetCanvas.runId]?.find((item) => item.id === targetCanvas.canvasId)
      : [...canvases].reverse()[0];
    return selectedCanvas ? <LazyGenUiCanvasView canvas={selectedCanvas} /> : <div className={styles.empty}>这次运行没有可展示的交互画布。</div>;
  }
  if (panel === 'artifacts') {
    return <ArtifactWorkspaceContent
      artifacts={artifacts}
      runOrder={props.sessionRunIds}
      runsById={props.runsById}
      selectedArtifactId={selectedArtifactId}
      selectedRunId={props.target?.kind === 'artifact' ? props.target.runId : undefined}
      deepLinkArtifactId={deepLinkArtifactIdFromUrl()}
      sessionId={props.session?.sessionId ?? events[0]?.sessionId ?? ''}
      primaryArtifactIdByRun={primaryByRun}
      replayState={replayState}
      dataSource={dataSource}
      onSelectArtifact={(artifactId) => {
        const artifact = props.artifactsById[artifactId];
        const runId = artifact?.runId ?? selectedRunId ?? '';
        if (runId) props.onSelect({ kind: 'artifact', runId, artifactId });
      }}
      onClearSelection={props.onClearArtifactSelection}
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
  return <ProcessWorkspaceContent props={props} runId={selectedRunId} events={events} operations={operations} />;
}

function titleFor(props: RuntimeWorkspaceProps, mobile = false): string {
  const panel = normalizeWorkspaceView(props.view);
  const { target } = props;
  if (panel === 'canvas') return '交互画布';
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
  if (target.kind === 'args-draft') return '工具参数';
  const operation = props.operationsByRunId[target.runId]?.find((item) => item.operationId === target.operationId);
  if (target.kind === 'stage') return mobile ? operation?.stages.find((item) => item.stageId === target.stageId)?.label ?? '阶段详情' : operation?.toolName === 'deep_search_tool' ? '深度研究过程' : `${runtimeToolLabel(operation?.toolName ?? '', true)}过程`;
  const question = operation && questionPresentation(
    operation, props.runsById?.[target.runId]?.status, props.userInputStatusByRunId?.[target.runId],
  );
  if (question) return question.label;
  return operation?.isRich ? `${runtimeToolLabel(operation.toolName, true)}详情` : runtimeToolLabel(operation?.toolName ?? '工具详情');
}

function headerContext(props: RuntimeWorkspaceProps): string {
  const panel = normalizeWorkspaceView(props.view);
  if (panel === 'artifacts') return '工作台';
  if (panel === 'files') return '工作台';
  if (panel === 'canvas') return '交互画布';
  if (panel === 'desktop') return '用户接管';
  return props.target ? '工具过程' : '运行';
}

function Header({ props, mobile = false, onClose }: {
  props: RuntimeWorkspaceProps; mobile?: boolean; onClose?: () => void;
}) {
  const stageTarget = props.target?.kind === 'stage' ? props.target : undefined;
  const parentOperation = stageTarget
    ? props.operationsByRunId[stageTarget.runId]?.find((item) => item.operationId === stageTarget.operationId)
    : undefined;
  const mobileDocument = mobile && normalizeWorkspaceView(props.view) === 'artifacts' && props.target?.kind === 'artifact';
  const context = headerContext(props);
  const title = mobileDocument ? context : titleFor(props, mobile);
  return <header className={styles.header} data-mobile-document={mobileDocument || undefined}>
    <div className={styles.headerCopy}>
      {mobile && stageTarget
        ? <button
            type="button"
            className={styles.parentLink}
            onClick={() => props.onSelect({ kind: 'operation', runId: stageTarget.runId, operationId: stageTarget.operationId })}
          ><ArrowLeft size={13} /><span>返回{parentOperation?.toolName === 'deep_search_tool' ? '研究概览' : '工具概览'}</span></button>
        : context !== title && <span>{context}</span>}
      <h2>{title}</h2>
      {mobile && stageTarget && <small>{runtimeToolLabel(parentOperation?.toolName ?? '', parentOperation?.isRich)} / 过程阶段</small>}
    </div>
    <div className={styles.headerActions}>
      {!mobile && <button type="button" onClick={() => props.onFocusedChange(!props.focused)} aria-label={props.focused ? '退出详情专注模式' : '进入详情专注模式'} title={props.focused ? '退出详情专注模式' : '进入详情专注模式'}><Focus size={16} /></button>}
      {mobile && onClose && <button type="button" aria-label="关闭运行详情" title="关闭运行详情" onClick={onClose}><X size={18} /></button>}
    </div>
  </header>;
}

function WorkspaceTabs({ props }: { props: RuntimeWorkspaceProps }) {
  const panel = normalizeWorkspaceView(props.view);
  const operations = props.sessionRunIds.reduce((count, runId) => count + (props.operationsByRunId[runId]?.length ?? 0), 0);
  const artifacts = sessionArtifacts(props).length;
  const showDesktop = Boolean(props.desktopControls?.some((item) => item.status === 'PENDING'));
  const showCanvas = Object.values(props.genUiCanvasesByRunId ?? {}).some((canvases) => canvases.length > 0);
  return <InspectorTabs
    panel={panel}
    processCount={operations}
    artifactCount={artifacts}
    fileCount={props.sessionFiles?.length}
    showDesktop={showDesktop}
    showCanvas={showCanvas}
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
      <Header props={props} mobile onClose={props.onEmbeddedClose} />
      <WorkspaceTabs props={props} />
      {desktopDegraded && <p className={styles.degradeNotice} role="status">该桌面接管已结束</p>}
      <section className={styles.scroll} role="region" aria-label="运行详情内容" tabIndex={0}>
        <WorkspaceContent props={props} />
      </section>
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
        <section className={styles.scroll} role="region" aria-label="运行详情内容" tabIndex={0}>
          <WorkspaceContent props={props} />
        </section>
      </>}
    </aside>
    <Sheet open={props.mobileOpen} onClose={() => props.onMobileOpenChange(false)}
      chrome="none" className={styles.mobile} overlayClassName={styles.overlay}
      ariaLabel={titleFor(props, true)} title={titleFor(props, true)}
      onCloseAutoFocus={(event) => { event.preventDefault(); props.onMobileCloseAutoFocus(); }}>
      <Header props={props} mobile onClose={() => props.onMobileOpenChange(false)} />
      <WorkspaceTabs props={props} />
      <section className={styles.scroll} role="region" aria-label="运行详情内容" tabIndex={0}><WorkspaceContent props={props} /></section>
    </Sheet>
  </>;
}
