import { History, X } from 'lucide-react';
import { InlineNotice } from '@/components/ui';
import { artifactProvenanceSourceLabel, formatArtifactSize } from '../library/artifactDisplay';
import type { ArtifactVersion } from '../view/ArtifactView';
import type { ArtifactVersionHistory, ArtifactVersionNotice } from './useArtifactVersionHistory';
import styles from './ArtifactVersionHistory.module.css';

export function ArtifactVersionHistoryTrigger({ count, open, onToggle, className, showLabel = false }: {
  count: number;
  open: boolean;
  onToggle(): void;
  className?: string;
  showLabel?: boolean;
}) {
  if (count < 2) return null;
  return <button
    type="button"
    data-testid="artifact-version-trigger"
    data-version-trigger="true"
    className={className}
    aria-label={`版本历史，共 ${count} 个版本`}
    aria-expanded={open}
    title="版本历史"
    onClick={onToggle}
  >
    <History size={16} aria-hidden="true" />
    {showLabel && <span>版本历史</span>}
  </button>;
}

export function ArtifactVersionNoticeLine({ notice, onDismiss }: {
  notice?: ArtifactVersionNotice;
  onDismiss(): void;
}) {
  if (!notice) return null;
  return <div className={styles.noticeWrap}>
    <InlineNotice tone={notice.tone} title={notice.title} onDismiss={onDismiss}>
      {notice.text}
    </InlineNotice>
  </div>;
}

export function versionTimeLabel(value?: string): string {
  if (!value) return '时间未知';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '时间未知' : date.toLocaleString();
}

function versionMeta(version: ArtifactVersion): string {
  const size = formatArtifactSize(version.size);
  const source = artifactProvenanceSourceLabel(version.sourceToolName);
  return [size || '大小未知', source].filter(Boolean).join(' · ');
}

function VersionRow({ version, selected, onSelect }: {
  version: ArtifactVersion;
  selected: boolean;
  onSelect(): void;
}) {
  const time = versionTimeLabel(version.createdAt);
  if (version.current) {
    return <div className={`${styles.row} ${styles.rowCurrent}`} data-version-id={version.versionId} aria-current="true">
      <span className={styles.index}>版本 {version.index}</span>
      <span className={styles.meta}>
        <strong>{time}</strong>
        <small>{versionMeta(version)}</small>
      </span>
      <span className={styles.currentBadge}>当前</span>
    </div>;
  }
  return <button
    type="button"
    className={styles.row}
    data-version-id={version.versionId}
    aria-pressed={selected}
    onClick={onSelect}
  >
    <span className={styles.index}>版本 {version.index}</span>
    <span className={styles.meta}>
      <strong>{time}</strong>
      <small>{versionMeta(version)}</small>
    </span>
    <span className={styles.actionBadge}>{selected ? '查看中' : '查看'}</span>
  </button>;
}

/** 查看器头部下方的安静历史列表：序号/时间/大小/来源/当前标记，当前版本最后。 */
export function ArtifactVersionHistoryPanel({ history }: { history: ArtifactVersionHistory }) {
  const selectedId = history.selectedVersion?.versionId;
  return <section className={styles.panel} aria-label="版本历史" data-testid="artifact-version-history">
    <header className={styles.panelHeader}>
      <History size={15} aria-hidden="true" />
      <strong className={styles.panelTitle}>版本历史</strong>
      <span className={styles.panelMeta}>共 {history.versionCount} 个版本 · 当前版本最后</span>
      <button type="button" className={styles.closeButton} aria-label="关闭版本历史"
        onClick={history.closePanel}><X size={15} aria-hidden="true" /></button>
    </header>
    <ArtifactVersionNoticeLine notice={history.notice} onDismiss={history.dismissNotice} />
    {history.listState === 'LOADING' && history.versions.length === 0
      ? <p className={styles.empty} role="status">正在加载版本…</p>
      : history.versions.length === 0
        ? <p className={styles.empty} role="status">暂无可显示的版本。</p>
        : <div role="list" aria-label="版本列表" className={styles.list}>
            {history.versions.map((version) => <div key={version.versionId} role="listitem">
              <VersionRow
                version={version}
                selected={selectedId === version.versionId}
                onSelect={() => history.selectVersion(version.versionId)}
              />
            </div>)}
          </div>}
    <p className={styles.hint}>选择历史版本可只读查看与下载；恢复前需要确认。</p>
  </section>;
}
