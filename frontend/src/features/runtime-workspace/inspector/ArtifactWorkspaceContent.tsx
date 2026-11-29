import { AlertCircle, FileText, Image as ImageIcon, RefreshCw } from 'lucide-react';
import { useMemo } from 'react';
import type { ArtifactReference, RunSummary } from '@/domain/runtime/types';
import { ArtifactViewerShell } from '@/features/artifacts/ArtifactViewerShell';
import type { ArtifactContentDataSource } from '@/features/artifacts/gateway/ArtifactContentDataSource';
import { accessPresentation, fromReference } from '@/features/artifacts/view/ArtifactView';
import type { ReplayLoadState } from './RunOverviewPanel';
import styles from './ArtifactWorkspaceContent.module.css';

export interface ArtifactWorkspaceContentProps {
  artifacts: ArtifactReference[];
  runOrder: string[];
  runsById?: Record<string, RunSummary>;
  selectedArtifactId?: string;
  primaryArtifactIdByRun?: Record<string, string | undefined>;
  scope?: 'run' | 'session';
  replayState?: ReplayLoadState;
  dataSource: ArtifactContentDataSource;
  onSelectArtifact(artifactId: string): void;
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

function sizeLabel(size?: number): string | undefined {
  if (size === undefined) return undefined;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

/** 产物区：按 Run 分组、主交付优先，选中后在同一查看器展示。 */
export function ArtifactWorkspaceContent({
  artifacts, runOrder, runsById, selectedArtifactId, primaryArtifactIdByRun, scope = 'session',
  replayState = 'READY', dataSource, onSelectArtifact, onRetry,
}: ArtifactWorkspaceContentProps) {
  const groups = useMemo(() => groupArtifacts(artifacts, runOrder, runsById, primaryArtifactIdByRun),
    [artifacts, primaryArtifactIdByRun, runOrder, runsById]);
  const flattened = useMemo(() => groups.flatMap((group) => group.artifacts), [groups]);
  const missingSelection = Boolean(selectedArtifactId) && !flattened.some((artifact) => artifact.artifactId === selectedArtifactId);
  const selected = missingSelection
    ? undefined
    : flattened.find((artifact) => artifact.artifactId === selectedArtifactId) ?? flattened.at(-1);

  if (replayState === 'LOADING') {
    return <div className={styles.workspace} aria-busy="true">
      <p className={styles.loadingText} role="status">正在加载产物列表…</p>
      <div className={styles.skeleton}><i /><i /><i /></div>
      <div className={styles.viewerPlaceholder}>正在准备查看器…</div>
    </div>;
  }

  if (replayState === 'ERROR') {
    return <div className={styles.workspace}>
      <div className={styles.errorBlock} role="alert">
        <AlertCircle size={18} />
        <div><strong>无法加载产物</strong><p>产物列表没有返回，可重试。</p></div>
      </div>
      {onRetry && <button type="button" className={styles.retry} onClick={onRetry}><RefreshCw size={15} />重试</button>}
    </div>;
  }

  if (flattened.length === 0) {
    return <div className={styles.empty} role="status">
      <FileText size={22} />
      <strong>{scope === 'run' ? '这次运行没有产物' : '这个会话还没有产物'}</strong>
      <p>产物会在工具交付后出现。</p>
    </div>;
  }

  return <div className={styles.workspace}>
    <div className={styles.groups} aria-label="产物列表">
      {groups.map((group) => <section key={group.runId || 'unknown'} className={styles.group}>
        <header>
          <strong>{group.run?.task || group.runId || '未知运行'}</strong>
          <small>{group.run?.startedAt ? new Date(group.run.startedAt).toLocaleString() : group.runId}</small>
        </header>
        <div className={styles.rows}>
          {group.artifacts.map((artifact) => {
            const view = fromReference(artifact, {
              runId: artifact.runId ?? group.runId,
              primaryArtifactId: primaryArtifactIdByRun?.[group.runId],
            });
            const access = accessPresentation(view);
            const isSelected = selected?.artifactId === artifact.artifactId;
            return <button
              type="button"
              key={artifact.artifactId}
              className={isSelected ? styles.selected : undefined}
              aria-current={isSelected ? 'true' : undefined}
              onClick={() => onSelectArtifact(artifact.artifactId)}
            >
              <span className={styles.rowIcon}>{view.preview?.kind === 'image' ? <ImageIcon size={15} /> : <FileText size={15} />}</span>
              <span className={styles.rowCopy}>
                <strong>{view.name}</strong>
                <small>{[access.title, sizeLabel(view.size)].filter(Boolean).join(' · ')}</small>
              </span>
              {view.primary && <span className={styles.primaryBadge}>主交付</span>}
            </button>;
          })}
        </div>
      </section>)}
    </div>
    <div className={styles.viewer}>
      {missingSelection && <div className={styles.missing} role="alert">
        <strong>产物不存在或已删除</strong>
        <p>选择的产物已不在当前会话中，请从列表重新选择。</p>
      </div>}
      {selected && <ArtifactViewerShell
        key={selected.artifactId}
        artifact={selected}
        runId={selected.runId ?? ''}
        dataSource={dataSource}
        primaryArtifactId={selected.runId ? primaryArtifactIdByRun?.[selected.runId] : undefined}
      />}
    </div>
  </div>;
}
