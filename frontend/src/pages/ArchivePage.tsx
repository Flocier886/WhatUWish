import { Archive, ChevronRight, MessageSquare, RefreshCw, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { WorkbenchLayout } from '@/components/layout/WorkbenchLayout';
import { Button, EmptyState, ErrorState, InlineNotice, Input, Skeleton } from '@/components/ui';
import { useRuntimeContext } from '@/app/RuntimeProvider';
import type { SessionSummary } from '@/domain/runtime/types';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import { RuntimeEventApiDataSource } from '@/gateways/RuntimeEventApiDataSource';
import styles from './ArchivePage.module.css';

type ArchiveState = 'recent' | 'archive';

function parseState(value: string | null): ArchiveState {
  return value === 'archive' ? 'archive' : 'recent';
}

function timeLabel(value: string): string {
  if (!value) return '时间未知';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '时间未知';
  return date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
}

function sessionMeta(session: SessionSummary): string {
  const runCount = Number.isFinite(session.runCount) ? session.runCount : 0;
  return `${timeLabel(session.updatedAt)} · ${runCount} 次运行`;
}

function sortByUpdated(items: SessionSummary[]): SessionSummary[] {
  return [...items].sort((left, right) => (right.updatedAt ?? '').localeCompare(left.updatedAt ?? ''));
}

/**
 * 归档工作区：URL 的 state/q 是唯一真相。
 * 归档不是删除；最近与归档分段计数都从实际列表派生，空态计数为 0。
 */
export function ArchivePage({ dataSource }: { dataSource?: RuntimeDataSource }) {
  const { updateSession } = useRuntimeContext();
  const [searchParams, setSearchParams] = useSearchParams();
  const state = parseState(searchParams.get('state'));
  const q = (searchParams.get('q') ?? '').trim();
  const [searchDraft, setSearchDraft] = useState(q);
  const [recent, setRecent] = useState<SessionSummary[]>([]);
  const [archiveAll, setArchiveAll] = useState<SessionSummary[]>([]);
  const [archiveFiltered, setArchiveFiltered] = useState<SessionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadToken, setReloadToken] = useState(0);
  const [notice, setNotice] = useState('');
  const [restoringId, setRestoringId] = useState<string>();
  const searchRef = useRef<HTMLInputElement>(null);
  const source = useMemo(() => dataSource ?? new RuntimeEventApiDataSource(), [dataSource]);

  useEffect(() => { setSearchDraft(q); }, [q]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    void (async () => {
      try {
        const recentPage = await source.listSessions({ archived: false, limit: 50 });
        if (cancelled) return;
        setRecent(sortByUpdated(recentPage.sessions));
        const archivePage = await source.listSessions({ archived: true, limit: 50 });
        if (cancelled) return;
        setArchiveAll(sortByUpdated(archivePage.sessions));
        if (q) {
          const filtered = await source.listSessions({ archived: true, q, limit: 50 });
          if (cancelled) return;
          setArchiveFiltered(sortByUpdated(filtered.sessions));
        } else {
          setArchiveFiltered(sortByUpdated(archivePage.sessions));
        }
      } catch (cause) {
        if (cancelled) return;
        setError(cause instanceof Error && cause.message.trim() ? cause.message : '无法加载会话，请稍后重试。');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [q, reloadToken, source]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 4200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // 搜索防抖只更新 URL；URL 变化再统一请求，刷新/后退可恢复。
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const nextQ = searchDraft.trim();
      if (nextQ === q) return;
      const next = new URLSearchParams(searchParams);
      if (nextQ) next.set('q', nextQ);
      else next.delete('q');
      setSearchParams(next, { replace: true });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [q, searchDraft, searchParams, setSearchParams]);

  const switchState = (next: ArchiveState) => {
    const params = new URLSearchParams(searchParams);
    params.set('state', next);
    params.delete('q');
    setSearchParams(params);
    setSearchDraft('');
  };

  const clearSearch = () => {
    setSearchDraft('');
    const params = new URLSearchParams(searchParams);
    params.delete('q');
    setSearchParams(params);
    window.requestAnimationFrame(() => searchRef.current?.focus());
  };

  const restore = async (session: SessionSummary) => {
    setRestoringId(session.sessionId);
    const outcome = await updateSession(session.sessionId, { archived: false });
    setRestoringId(undefined);
    if (!outcome.ok) {
      setNotice('恢复失败，请稍后重试。');
      return;
    }
    setNotice(`已把「${session.title || '未命名会话'}」恢复到最近。`);
    setReloadToken((value) => value + 1);
  };

  const recentCount = loading && recent.length === 0 ? undefined : recent.length;
  const archiveCount = loading && archiveAll.length === 0 ? undefined : archiveAll.length;
  const archiveEmpty = state === 'archive' && !loading && archiveAll.length === 0;
  const searchEmpty = state === 'archive' && !loading && archiveAll.length > 0 && archiveFiltered.length === 0;

  const tabLabel = (label: string, count: number | undefined) => count === undefined ? label : `${label} ${count}`;

  return <WorkbenchLayout title="会话" subtitle="最近与归档" titleAs="div">
    <div className={styles.page}>
      <div className={styles.inner}>
        <header className={styles.head}>
          <h1>会话</h1>
          <p>最近任务在前；归档会把会话从“最近”收起来，但保留产物、文件和运行回放。</p>
        </header>

        <div className={styles.tabs} role="tablist" aria-label="会话范围">
          <button type="button" role="tab" aria-selected={state === 'recent'} aria-controls="archive-results"
            className={styles.tab} onClick={() => switchState('recent')}>{tabLabel('最近', recentCount)}</button>
          <button type="button" role="tab" aria-selected={state === 'archive'} aria-controls="archive-results"
            className={styles.tab} onClick={() => switchState('archive')}>{tabLabel('归档', archiveCount)}</button>
        </div>

        {state === 'archive' && !archiveEmpty && <div className={styles.search}>
          <Input ref={searchRef} variant="search" label="搜索归档会话" hideLabel inputSize="sm"
            placeholder="搜索归档会话" value={searchDraft} onChange={(event) => setSearchDraft(event.target.value)}
            clearable clearLabel="清除归档搜索" onClear={clearSearch} />
        </div>}

        {notice && <InlineNotice tone="success" dismissLabel="关闭提示" onDismiss={() => setNotice('')}>{notice}</InlineNotice>}
        {error && <InlineNotice tone="error" title="无法加载会话" actions={<Button size="sm" variant="secondary"
          leadingIcon={<RefreshCw size={15} />} onClick={() => setReloadToken((value) => value + 1)}>重试</Button>}>{error}</InlineNotice>}

        <div id="archive-results" className={styles.results}>
          {loading && recent.length === 0 && archiveAll.length === 0
            ? <Skeleton variant="list" lines={5} label="正在加载会话…" />
            : error
              ? <ErrorState variant="inline" title="无法加载会话" description={error}
                actions={<Button size="sm" variant="secondary" onClick={() => setReloadToken((value) => value + 1)}>重试</Button>} />
              : state === 'recent'
                ? <RecentList sessions={recent} />
                : archiveEmpty
                  ? <ArchiveEmpty onBack={() => switchState('recent')} />
                  : searchEmpty
                    ? <SearchEmpty onClear={clearSearch} onBack={() => switchState('recent')} />
                    : <ArchiveList sessions={archiveFiltered} restoringId={restoringId} onRestore={restore} />}
        </div>
      </div>
    </div>
  </WorkbenchLayout>;
}

function RecentList({ sessions }: { sessions: SessionSummary[] }) {
  if (sessions.length === 0) {
    return <EmptyState title="还没有会话" description="发出第一条消息后，最近会话会出现在这里。"
      action={<Link className="wb-route-button wb-route-button-primary" to="/">去对话</Link>} />;
  }
  return <ul className={styles.list} aria-label="最近会话">
    {sessions.map((session) => <li key={session.sessionId} className={styles.row}>
      <span className={styles.rowIcon} aria-hidden="true"><MessageSquare size={18} /></span>
      <span className={styles.rowCopy}>
        <strong>{session.title || '未命名会话'}</strong>
        <small>{sessionMeta(session)}</small>
      </span>
      <Link className={styles.rowAction} to={`/c/${encodeURIComponent(session.sessionId)}`}>继续<ChevronRight size={15} aria-hidden="true" /></Link>
    </li>)}
  </ul>;
}

function ArchiveList({ sessions, restoringId, onRestore }: {
  sessions: SessionSummary[];
  restoringId?: string;
  onRestore(session: SessionSummary): void;
}) {
  return <ul className={styles.list} aria-label="归档会话">
    {sessions.map((session) => <li key={session.sessionId} className={styles.row}>
      <span className={styles.rowIcon} aria-hidden="true"><Archive size={18} /></span>
      <span className={styles.rowCopy}>
        <strong>{session.title || '未命名会话'}</strong>
        {session.latestSummaryText && <span className={styles.rowSummary}>{session.latestSummaryText}</span>}
        <small>{sessionMeta(session)}</small>
      </span>
      <span className={styles.rowActions}>
        <Link className={styles.rowAction} to={`/c/${encodeURIComponent(session.sessionId)}`}>打开</Link>
        <Button size="sm" variant="ghost" loading={restoringId === session.sessionId} loadingLabel="正在恢复…"
          onClick={() => onRestore(session)}>恢复到最近</Button>
      </span>
    </li>)}
  </ul>;
}

function ArchiveEmpty({ onBack }: { onBack(): void }) {
  return <section className={styles.empty} aria-labelledby="archive-empty-title">
    <span className={styles.emptyIcon} aria-hidden="true"><Archive size={24} /></span>
    <h2 id="archive-empty-title">还没有归档会话</h2>
    <p>归档会把会话从“最近”收起来，但保留全部产物、文件和运行回放。适合已经交付、暂时不用的任务。</p>
    <ul className={styles.emptyPoints}>
      <li>最近会话仍然按时间排列</li>
      <li>归档不会删除产物和文件</li>
      <li>需要时可以恢复到最近</li>
    </ul>
    <div className={styles.emptyActions}>
      <Button variant="primary" onClick={onBack}>返回最近会话</Button>
      <Link className="wb-route-button" to="/">去对话</Link>
    </div>
  </section>;
}

function SearchEmpty({ onClear, onBack }: { onClear(): void; onBack(): void }) {
  return <section className={styles.empty} aria-labelledby="archive-search-empty-title">
    <span className={styles.emptyIcon} aria-hidden="true"><Search size={24} /></span>
    <h2 id="archive-search-empty-title">没有匹配的归档会话</h2>
    <p>没有匹配的归档会话。换个关键词，或清除搜索后再看。</p>
    <div className={styles.emptyActions}>
      <Button variant="secondary" onClick={onClear}>清除搜索</Button>
      <Button variant="ghost" onClick={onBack}>返回最近会话</Button>
    </div>
  </section>;
}
