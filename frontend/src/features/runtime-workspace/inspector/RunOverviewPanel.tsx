import { AlertCircle, ArrowRight, Boxes, Clock3, FileText, MessageSquareText, RefreshCw, Wrench } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { SafeMarkdown } from '@/components/shared/SafeMarkdown';
import type { RuntimeOperation } from '@/domain/runtime/runtime-operation';
import type { ArtifactReference, RunStatus, RunSummary, RuntimeEvent, SessionSummary } from '@/domain/runtime/types';
import { sanitizeAssistantText } from '@/domain/runtime/run-timeline';
import type { WaitingUserInputSummary } from '../RuntimeWorkspace';
import styles from './RunOverviewPanel.module.css';

export type ReplayLoadState = 'IDLE' | 'LOADING' | 'READY' | 'ERROR';

export interface RunOverviewPanelProps {
  run?: RunSummary;
  session?: SessionSummary;
  sessionRunCount: number;
  sessionArtifactCount: number;
  operations: RuntimeOperation[];
  artifacts: ArtifactReference[];
  events: RuntimeEvent[];
  replayState?: ReplayLoadState;
  onRetry?(): void;
  onOpenProcess(): void;
  onOpenArtifacts(): void;
  onOpenFiles(): void;
  waitingUserInput?: WaitingUserInputSummary;
  onFocusUserInput?(): void;
  /** 未传时显示“执行 Agent”，不把内部 agentId 暴露给用户。 */
  agentDisplayNames?: Record<string, string>;
}

const statusLabels: Record<RunStatus, string> = {
  QUEUED: '排队中',
  CONNECTING: '连接中',
  RUNNING: '运行中',
  WAITING_USER_INPUT: '等待用户输入',
  COMPLETED: '已完成',
  FAILED: '失败',
  CANCELLED: '已停止',
  DISCONNECTED: '已停止',
};

function statusTone(status: RunStatus): 'running' | 'done' | 'failed' | 'waiting' | 'stopped' {
  if (status === 'COMPLETED') return 'done';
  if (status === 'FAILED') return 'failed';
  if (status === 'WAITING_USER_INPUT') return 'waiting';
  if (status === 'DISCONNECTED' || status === 'CANCELLED') return 'stopped';
  return 'running';
}

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function useElapsed(run?: RunSummary): number | undefined {
  const [now, setNow] = useState(() => Date.now());
  const running = Boolean(run && !run.finishedAt && (run.status === 'RUNNING' || run.status === 'CONNECTING' || run.status === 'QUEUED'));
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  if (!run?.startedAt) return undefined;
  const start = Date.parse(run.startedAt);
  if (Number.isNaN(start)) return undefined;
  const end = run.finishedAt ? Date.parse(run.finishedAt) : now;
  return Number.isNaN(end) ? undefined : Math.max(0, end - start);
}

function stepCount(operations: RuntimeOperation[], events: RuntimeEvent[]): number {
  let max = 0;
  operations.forEach((operation) => { if (operation.stepNo !== undefined) max = Math.max(max, operation.stepNo); });
  events.forEach((event) => {
    const stepNo = (event.payload as { stepNo?: number }).stepNo;
    if (typeof stepNo === 'number') max = Math.max(max, stepNo);
  });
  return max;
}

function errorCount(run: RunSummary | undefined, events: RuntimeEvent[]): number {
  const toolErrors = events.filter((event) => event.eventType === 'TOOL_RESULT'
    && (event.payload as { status?: string }).status === 'FAILED').length;
  return toolErrors + (run?.error ? 1 : 0);
}

/** 概览：状态、耗时、Agent、计数与最终结论；纯 LLM Run 也有内容。 */
export function RunOverviewPanel({
  run, session, sessionRunCount, sessionArtifactCount, operations, artifacts, events,
  replayState = 'READY', onRetry, onOpenProcess, onOpenArtifacts, onOpenFiles,
  waitingUserInput, onFocusUserInput, agentDisplayNames,
}: RunOverviewPanelProps) {
  const elapsed = useElapsed(run);
  const counts = useMemo(() => ({
    steps: stepCount(operations, events),
    tools: operations.length,
    artifacts: artifacts.length,
    errors: errorCount(run, events),
  }), [artifacts.length, events, operations, run]);
  const artifactsById = useMemo(() => Object.fromEntries(artifacts.map((artifact) => [artifact.artifactId, artifact])), [artifacts]);
  const agentLabel = run ? agentDisplayNames?.[run.agentId] ?? '执行 Agent' : undefined;

  if (!run) {
    return <div className={styles.overview} aria-label="会话概览">
      <header className={styles.head}>
        <div><span>会话概览</span><h3>{session?.title ?? '当前会话'}</h3></div>
        <span className={`${styles.status} ${styles.done}`}>已就绪</span>
      </header>
      <dl className={styles.facts}>
        <div><dt>最近活跃</dt><dd>{session?.updatedAt ? new Date(session.updatedAt).toLocaleString() : '未知'}</dd></div>
        <div><dt>Run 数</dt><dd>{sessionRunCount}</dd></div>
        <div><dt>产物数</dt><dd>{sessionArtifactCount}</dd></div>
      </dl>
      <div className={styles.actions}>
        <button type="button" onClick={onOpenArtifacts}><Boxes size={15} />查看产物</button>
        <button type="button" onClick={onOpenFiles}><FileText size={15} />查看文件</button>
      </div>
    </div>;
  }

  if (replayState === 'LOADING') {
    return <div className={styles.overview} aria-label="运行概览" aria-busy="true">
      <p className={styles.loadingText} role="status">正在加载运行详情…</p>
      <div className={styles.skeleton}><i /><i /><i /></div>
    </div>;
  }

  if (replayState === 'ERROR') {
    return <div className={styles.overview} aria-label="运行概览">
      <div className={styles.errorBlock} role="alert">
        <AlertCircle size={18} />
        <div><strong>无法加载运行详情</strong><p>运行过程没有返回，可重试或稍后再看。</p></div>
      </div>
      {onRetry && <button type="button" className={styles.retry} onClick={onRetry}><RefreshCw size={15} />重试</button>}
    </div>;
  }

  const status = run.status;
  const stopped = status === 'DISCONNECTED';
  // 失败/停止不用可能残留的 summary 冒充最终结论；检查器与主对话共用同一套可见文本清洗。
  const conclusion = status === 'FAILED' || stopped
    ? undefined
    : sanitizeAssistantText(run.summary, artifactsById) || undefined;
  return <div className={styles.overview} aria-label="运行概览">
    <header className={styles.head}>
      <div><span>运行概览</span><h3>{run.task || '未命名运行'}</h3></div>
      <span className={`${styles.status} ${styles[statusTone(status)]}`}>{statusLabels[status]}</span>
    </header>

    <dl className={styles.facts}>
      <div><dt>Agent</dt><dd>{agentLabel}</dd></div>
      <div><dt>开始时间</dt><dd>{run.startedAt ? new Date(run.startedAt).toLocaleString() : '未知'}</dd></div>
      <div><dt>耗时</dt><dd><Clock3 size={12} />{elapsed === undefined ? '未知' : formatDuration(elapsed)}</dd></div>
    </dl>

    {status === 'WAITING_USER_INPUT' && waitingUserInput && <section className={styles.waitingInput} aria-label="等待你的回答">
      <div className={styles.waitingHead}>
        <span><MessageSquareText size={13} />问题摘要</span>
        <strong>{waitingUserInput.statusLabel}</strong>
      </div>
      <p>{waitingUserInput.question}</p>
      <div className={styles.waitingActions}>
        <button type="button" onClick={onFocusUserInput} disabled={!onFocusUserInput}>
          {waitingUserInput.canAnswer ? '去下方回答' : '在下方查看'}
        </button>
        <small>回答在下方输入区完成，这里的摘要只读。</small>
      </div>
    </section>}

    <div className={styles.counts}>
      <div><strong>{counts.steps}</strong><span>步骤</span></div>
      <div><strong>{counts.tools}</strong><span>工具调用</span></div>
      <div><strong>{counts.artifacts}</strong><span>产物</span></div>
      <div className={counts.errors > 0 ? styles.countError : undefined}><strong>{counts.errors}</strong><span>错误</span></div>
    </div>

    {status === 'FAILED' && <div className={styles.errorBlock} role="alert">
      <AlertCircle size={18} />
      <div><strong>运行失败</strong><p>{run.error?.message || '运行没有完成，可查看过程定位原因。'}</p></div>
    </div>}

    {stopped && <div className={styles.notice}>已停止，已完成的过程与产物保留。</div>}

    {conclusion && <section className={styles.conclusion} aria-label="最终结论">
      <h4>最终结论</h4>
      <SafeMarkdown content={conclusion} variant="compact" />
    </section>}

    <div className={styles.actions}>
      <button type="button" onClick={onOpenProcess}><Wrench size={15} />查看过程<ArrowRight size={13} /></button>
      <button type="button" onClick={onOpenArtifacts}><Boxes size={15} />查看产物<ArrowRight size={13} /></button>
    </div>
  </div>;
}
