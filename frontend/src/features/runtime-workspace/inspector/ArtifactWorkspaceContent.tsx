import { AlertCircle, ArrowLeft, FileText, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef, type Ref } from 'react';
import type { ArtifactReference, RunSummary } from '@/domain/runtime/types';
import { ArtifactViewerShell } from '@/features/artifacts/ArtifactViewerShell';
import { artifactTypePresentation } from '@/features/artifacts/artifactTypePresentation';
import type { ArtifactContentDataSource } from '@/features/artifacts/gateway/ArtifactContentDataSource';
import { accessPresentation, fromReference } from '@/features/artifacts/view/ArtifactView';
import type { ReplayLoadState } from '../runtime-workspace-target';
import styles from './ArtifactWorkspaceContent.module.css';

export interface ArtifactWorkspaceContentProps {
  artifacts: ArtifactReference[];
  runOrder: string[];
  runsById?: Record<string, RunSummary>;
  selectedArtifactId?: string;
  primaryArtifactIdByRun?: Record<string, string | undefined>;
  replayState?: ReplayLoadState;
  dataSource: ArtifactContentDataSource;
  onSelectArtifact(artifactId: string): void;
  /** 预览页“全部产物”返回列表；清空 URL artifactId。 */
  onClearSelection?(): void;
  onRetry?(): void;
}

interface ArtifactGroup {
  runId: string;
  run?: RunSummary;
  artifacts: ArtifactReference[];
}

function groupArtifacts(artifacts: ArtifactReference[], runOrder: string[], runsById?: Record<string, RunSummary>,
  primaryArtifactIdByRun?: Record<string, string | undefined>): ArtifactGroup[] {
  const orderIndex = new Map(runOrder.map((runId, index) => [runId, index]));
  const groups = new Map<string, ArtifactReference[]>();
  artifacts.forEach((artifact) => {
    const runId = artifact.runId ?? '';
    groups.set(runId, [...(groups.get(runId) ?? []), artifact]);
  });
  return [...groups.entries()]
    .sort(([left], [right]) => (orderIndex.get(left) ?? Number.MAX_SAFE_INTEGER) - (orderIndex.get(right) ?? Number.MAX_SAFE_INTEGER))
    .map(([runId, items]) => ({
      runId,
      run: runsById?.[runId],
      artifacts: items
        .map((artifact, index) => ({ artifact, index }))
        .sort((left, right) => {
          const leftPrimary = primaryArtifactIdByRun?.[runId] === left.artifact.artifactId ? 0 : 1;
          const rightPrimary = primaryArtifactIdByRun?.[runId] === right.artifact.artifactId ? 0 : 1;
          return leftPrimary - rightPrimary || left.index - right.index;
        })
        .map((item) => item.artifact),
    }));
}

/** 分组头只展示合法时间；缺失或非法值统一“时间未知”，绝不回退 runId。 */
function runTimeLabel(value?: string | null): string {
  if (!value) return '时间未知';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '时间未知' : date.toLocaleString();
}

function sizeLabel(size?: number): string | undefined {
  if (size === undefined) return undefined;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function BackToList({ onClearSelection, buttonRef, onBack }: {
  onClearSelection?: () => void; buttonRef?: Ref<HTMLButtonElement>; onBack?: () => void;
}) {
  return <button ref={buttonRef} type="button" className={styles.backButton} onClick={() => {
    onBack?.();
    onClearSelection?.();
  }} disabled={!onClearSelection}>
    <ArrowLeft size={16} aria-hidden="true" /><span>全部产物</span>
  </button>;
}

/** 产物区：列表优先；点行在同一 tab 进入预览；“全部产物”返回列表。 */
export function ArtifactWorkspaceContent({
  artifacts, runOrder, runsById, selectedArtifactId, primaryArtifactIdByRun,
  replayState = 'READY', dataSource, onSelectArtifact, onClearSelection, onRetry,
}: ArtifactWorkspaceContentProps) {
  const groups = useMemo(() => groupArtifacts(artifacts, runOrder, runsById, primaryArtifactIdByRun),
    [artifacts, primaryArtifactIdByRun, runOrder, runsById]);
  const flattened = useMemo(() => groups.flatMap((group) => group.artifacts), [groups]);
  const missingSelection = Boolean(selectedArtifactId) && !flattened.some((artifact) => artifact.artifactId === selectedArtifactId);
  const selected = selectedArtifactId && !missingSelection
    ? flattened.find((artifact) => artifact.artifactId === selectedArtifactId)
    : undefined;
  const selectedId = selected?.artifactId;
  const backRef = useRef<HTMLButtonElement>(null);
  const restoreFocusId = useRef<string | undefined>(undefined);
  const wasInPreview = useRef(false);

  // 键盘/焦点：进入预览聚焦“全部产物”；返回列表时把焦点还给原文件行。
  useEffect(() => {
    if (selectedId || missingSelection) {
      if (!wasInPreview.current) backRef.current?.focus({ preventScroll: true });
      wasInPreview.current = true;
      return;
    }
    wasInPreview.current = false;
    const restoreId = restoreFocusId.current;
    restoreFocusId.current = undefined;
    if (!restoreId) return;
    const row = [...document.querySelectorAll<HTMLElement>('[data-artifact-row-id]')]
      .find((element) => element.dataset.artifactRowId === restoreId);
    row?.focus({ preventScroll: true });
  }, [missingSelection, selectedId]);

  if (replayState === 'LOADING') {
    return <div className={styles.workspace} aria-busy="true">
      <p className={styles.loadingText} role="status">正在加载产物…</p>
      <div className={styles.skeleton}><i /><i /><i /></div>
    </div>;
  }

  if (replayState === 'ERROR') {
    return <div className={styles.workspace}>
      <div className={styles.errorBlock} role="alert">
        <AlertCircle size={18} />
        <div><strong>产物暂时无法加载</strong><p>网络或文件服务暂时不可用。</p></div>
      </div>
      {onRetry && <button type="button" className={styles.retry} onClick={onRetry}><RefreshCw size={15} />重试</button>}
    </div>;
  }

  if (flattened.length === 0) {
    return <div className={styles.empty} role="status">
      <FileText size={22} />
      <strong>这次运行没有产物。</strong>
      <p>运行结束后，生成的文件会出现在这里。</p>
    </div>;
  }

  if (missingSelection) {
    return <div className={styles.workspace}>
      <BackToList onClearSelection={onClearSelection} buttonRef={backRef} />
      <div className={styles.missing} role="alert">
        <strong>产物不存在或已删除</strong>
        <p>选择的产物已不在当前会话中，请从列表重新选择。</p>
      </div>
    </div>;
  }

  if (selected) {
    const selectedView = fromReference(selected, {
      runId: selected.runId ?? '',
      primaryArtifactId: selected.runId ? primaryArtifactIdByRun?.[selected.runId] : undefined,
    });
    return <div className={styles.workspace}>
      <BackToList onClearSelection={onClearSelection} buttonRef={backRef}
        onBack={() => { restoreFocusId.current = selected.artifactId; }} />
      <ArtifactViewerShell
        key={selected.artifactId}
        artifact={selected}
        runId={selected.runId ?? ''}
        dataSource={dataSource}
        primaryArtifactId={selected.runId ? primaryArtifactIdByRun?.[selected.runId] : undefined}
        embedded
      />
      {accessPresentation(selectedView).state === 'FORBIDDEN' && <p className={styles.forbiddenHint}>
        当前账号无权查看这个文件；返回列表可查看其他产物。
      </p>}
    </div>;
  }

  return <div className={styles.workspace}>
    <div className={styles.groups} aria-label="产物列表">
      {groups.map((group) => <section key={group.runId || 'unknown'} className={styles.group}>
        <header>
          <strong>{group.run?.task?.trim() || '本次运行'}</strong>
          <small>{runTimeLabel(group.run?.startedAt)}</small>
        </header>
        <div className={styles.rows}>
          {group.artifacts.map((artifact) => {
            const view = fromReference(artifact, {
              runId: artifact.runId ?? group.runId,
              primaryArtifactId: primaryArtifactIdByRun?.[group.runId],
            });
            const access = accessPresentation(view);
            const typePresentation = artifactTypePresentation({ preview: view.preview, mimeType: view.mimeType });
            const Icon = typePresentation.icon;
            return <button
              type="button"
              key={artifact.artifactId}
              data-artifact-row-id={artifact.artifactId}
              onClick={() => onSelectArtifact(artifact.artifactId)}
            >
              <span className={styles.rowIcon} data-tone={typePresentation.tone} data-artifact-type={typePresentation.kind}>
                <Icon size={16} aria-hidden="true" />
              </span>
              <span className={styles.rowCopy}>
                <strong>{view.name}</strong>
                <small>{[typePresentation.label, access.title, sizeLabel(view.size)].filter(Boolean).join(' · ')}</small>
              </span>
              {view.primary && <span className={styles.primaryBadge}>主产物</span>}
            </button>;
          })}
        </div>
      </section>)}
    </div>
  </div>;
}
