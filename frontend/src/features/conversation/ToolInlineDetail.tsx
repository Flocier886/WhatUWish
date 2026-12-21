import {
  AlertTriangle, Check, CircleAlert, Copy, ExternalLink, FileText, PanelRight, Square,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { SafeMarkdown } from '@/components/shared/SafeMarkdown';
import type { RuntimeOperation } from '@/domain/runtime/runtime-operation';
import { mcpParameterSummary, parseMcpIdentity, toolInputCopy } from '@/domain/runtime/run-timeline';
import { copyText } from '@/features/artifacts/clipboard';
import { parseUnifiedDiff, type DiffHunk, type DiffLine } from '@/features/artifacts/renderers/diffModel';
import type { RuntimeWorkspaceTarget } from '@/features/runtime-workspace/runtime-workspace-target';
import {
  buildToolDetailModel, buildToolFailureCopy, displayFileName, type ToolDetailFileDiff, type ToolDetailHit,
} from '@/features/runtime-workspace/tool-detail/tool-detail-model';
import styles from './ToolInlineDetail.module.css';

const LEGACY_COPY = '这条记录来自旧版回放，只有摘要；不会用模型观察内容补全。';
const NO_DIFF_COPY = '这次没有生成逐行 diff，仅显示变更摘要。';
const DIFF_TRUNCATED_COPY = 'diff 可能被截断，仅显示已收到部分；完整文件请下载或在文件库查看。';
const READ_CHANGED_COPY = '文件与上次同范围读取时相同。';
const INLINE_READ_LIMIT = 8;
const INLINE_SEARCH_LIMIT = 3;
const INLINE_HUNK_LIMIT = 2;

function markerOf(line: DiffLine): string {
  if (line.kind === 'add') return '+';
  if (line.kind === 'del') return '-';
  if (line.kind === 'meta') return '\\';
  return ' ';
}

function hostnameFromUrl(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url.startsWith('http') ? url : `https://${url}`);
    return parsed.hostname.replace(/^www\./, '') || undefined;
  } catch {
    return url.replace(/^https?:\/\//i, '').split('/')[0] || undefined;
  }
}

function readPreviewLines(content: string): string[] {
  const lines = content.split(/\r?\n/u);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

interface InlineHunkEntry {
  key: string;
  filePath?: string;
  hunk: DiffHunk;
}

function parseEditDiff(files: ToolDetailFileDiff[], fallbackDiff?: string) {
  const rawFiles = files.filter((file) => Boolean(file.diff?.trim()));
  if (rawFiles.length === 0 && fallbackDiff?.trim()) rawFiles.push({ diff: fallbackDiff });
  const entries: InlineHunkEntry[] = [];
  let added = 0;
  let removed = 0;
  let truncated = false;
  let count = 0;
  rawFiles.forEach((file, fileIndex) => {
    const parsed = parseUnifiedDiff(file.diff ?? '');
    added += parsed.added;
    removed += parsed.removed;
    truncated = truncated || parsed.truncated;
    parsed.files.forEach((diffFile, diffIndex) => {
      diffFile.hunks.forEach((hunk, hunkIndex) => {
        entries.push({
          key: `${fileIndex}:${diffIndex}:${hunkIndex}`,
          filePath: file.path ?? (diffFile.path !== '未命名文件' ? diffFile.path : undefined),
          hunk,
        });
      });
    });
  });
  count = entries.length;
  return { entries, added, removed, truncated, count };
}

function InlineDiffPreview({ files, fallbackDiff, operationId, diffTruncated }: {
  files: ToolDetailFileDiff[]; fallbackDiff?: string; operationId: string; diffTruncated?: boolean;
}) {
  const parsed = useMemo(() => parseEditDiff(files, fallbackDiff), [files, fallbackDiff]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [copyState, setCopyState] = useState<'IDLE' | 'OK' | 'FAIL'>('IDLE');
  const timerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => { if (timerRef.current !== undefined) window.clearTimeout(timerRef.current); }, []);

  const toggleHunk = (key: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const fullDiff = files.filter((file) => Boolean(file.diff?.trim())).map((file) => file.diff!.trimEnd()).join('\n');
  const copyDiff = async () => {
    const ok = await copyText(fullDiff || fallbackDiff || '');
    setCopyState(ok ? 'OK' : 'FAIL');
    if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopyState('IDLE'), 1600);
  };

  if (parsed.count === 0) {
    return <div className={styles.emptyBlock} role="status">
      <strong>这次没有可展示的 diff 行。</strong>
      <p>仅显示工具返回的变更摘要。</p>
    </div>;
  }
  const shown = parsed.entries.slice(0, INLINE_HUNK_LIMIT);
  const multipleFiles = new Set(shown.map((entry) => entry.filePath).filter(Boolean)).size > 1;
  return <>
    <div className={styles.diffBox}>
      <div className={styles.diffToolbar}>
        <span className={styles.diffSummary}>
          {parsed.added > 0 || parsed.removed > 0
            ? <><span className={styles.statAdd}>+{parsed.added}</span><span className={styles.statDel}>−{parsed.removed}</span></>
            : null}
          <span>{parsed.count} 个 hunk</span>
        </span>
        <button type="button" className={styles.toolbarButton} aria-label="复制 diff"
          onClick={() => { void copyDiff(); }}>
          {copyState === 'OK' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {copyState === 'OK' ? '已复制' : copyState === 'FAIL' ? '复制失败' : '复制 diff'}
        </button>
      </div>
      <div className={styles.diffScroll} role="region" aria-label="diff 片段内容" tabIndex={0}
        data-testid={`tool-inline-diff-${operationId}`} data-diff-truncated={diffTruncated || parsed.truncated ? 'true' : undefined}>
        {shown.map(({ key, filePath, hunk }, index) => {
          const open = !collapsed.has(key);
          const headerId = `inline-hunk-${operationId}-${index}`;
          return <section className={styles.diffHunk} key={key}>
            <button type="button" className={styles.hunkToggle} aria-expanded={open}
              aria-controls={open ? headerId : undefined} aria-label={`${open ? '收起' : '展开'} diff 第 ${index + 1} 段 ${hunk.header}`}
              onClick={() => toggleHunk(key)}>
              <span className={styles.hunkChevron} aria-hidden="true">{open ? '▾' : '▸'}</span>
              {multipleFiles && filePath && <span className={styles.hunkFile}>{displayFileName(filePath)}</span>}
              <code>{hunk.header}</code>
            </button>
            {open && <div id={headerId}>
              {hunk.lines.map((line, lineIndex) => <div key={lineIndex} className={`${styles.diffLine} ${styles[line.kind]}`}>
                <span className={styles.lineNo} aria-hidden="true">{line.oldLine ?? ''}</span>
                <span className={styles.lineNo} aria-hidden="true">{line.newLine ?? ''}</span>
                <span className={styles.marker} aria-hidden="true">{markerOf(line)}</span>
                <code className={styles.diffText}>{line.text === '' ? ' ' : line.text}</code>
              </div>)}
            </div>}
          </section>;
        })}
      </div>
    </div>
    {parsed.count > INLINE_HUNK_LIMIT && <p className={styles.notice}>
      diff 较长，主对话仅显示前 {INLINE_HUNK_LIMIT} 段；完整 diff 在检查器中查看。
    </p>}
    {(diffTruncated || parsed.truncated) && <p className={styles.notice}>{DIFF_TRUNCATED_COPY}</p>}
  </>;
}

function ErrorBlock({ operation }: { operation: RuntimeOperation }) {
  const copy = buildToolFailureCopy(operation);
  return <section className={styles.errorBlock} role="alert">
    <CircleAlert size={16} aria-hidden="true" />
    <div>
      <strong>为什么失败</strong>
      <p>{copy.message}</p>
      <p className={styles.nextStep}>{copy.nextStep}</p>
    </div>
  </section>;
}

function EmptyBlock({ strong, children, role }: { strong: string; children?: ReactNode; role?: 'status' }) {
  return <div className={styles.emptyBlock} role={role}>
    <strong>{strong}</strong>
    {children}
  </div>;
}

function LegacyBlock() {
  return <EmptyBlock strong="无详细结果" role="status"><p>{LEGACY_COPY}</p></EmptyBlock>;
}

function EditInline({ operation }: { operation: RuntimeOperation }) {
  const model = useMemo(() => buildToolDetailModel(operation), [operation]);
  const edit = model.edit;
  if (!edit) return null;
  const parsed = parseEditDiff(edit.files, edit.diff);
  const hasDiff = parsed.entries.length > 0;
  const added = edit.addedLines ?? (hasDiff ? parsed.added : undefined);
  const removed = edit.removedLines ?? (hasDiff ? parsed.removed : undefined);
  const showStats = (edit.addedLines !== undefined || edit.removedLines !== undefined)
    || (hasDiff && (parsed.added > 0 || parsed.removed > 0));
  const pathLabel = displayFileName(edit.path ?? edit.files.find((file) => file.path)?.path);
  const summaryParts: string[] = [];
  if (edit.changeType === 'created') summaryParts.push('新建文件');
  if (edit.contentSummary?.lines !== undefined) summaryParts.push(`${edit.contentSummary.lines} 行`);
  const bytes = edit.bytes ?? edit.contentSummary?.bytes;
  if (bytes !== undefined && edit.changeType === 'created') summaryParts.push(`${bytes} 字节`);
  if (edit.changeType === 'unchanged') summaryParts.splice(0, summaryParts.length);
  if (edit.replacements !== undefined) summaryParts.push(`替换 ${edit.replacements} 处`);
  if (edit.charsBefore !== undefined || edit.charsAfter !== undefined) {
    summaryParts.push(`字符 ${edit.charsBefore ?? '?'} → ${edit.charsAfter ?? '?'}`);
  }
  const hasSummary = summaryParts.length > 0;
  return <>
    <div className={styles.detailMeta}>
      <span className={styles.filePill}>
        <FileText size={14} aria-hidden="true" />
        <span>{pathLabel}</span>
      </span>
      {showStats && added !== undefined && <span className={styles.statAdd}>+{added}</span>}
      {showStats && removed !== undefined && <span className={styles.statDel}>−{removed}</span>}
      {edit.replacements !== undefined && <span>替换 {edit.replacements} 处</span>}
      {edit.changeType === 'created' && <span>{summaryParts.filter((part) => part !== '新建文件' && !part.startsWith('替换')).join(' · ') || '新建文件'}</span>}
    </div>
    {hasDiff
      ? <>
        <InlineDiffPreview files={edit.files} fallbackDiff={edit.diff} operationId={operation.operationId}
          diffTruncated={edit.diffTruncated} />
        {(edit.charsBefore !== undefined || edit.charsAfter !== undefined)
          && <p className={styles.mutedLine}>字符 {edit.charsBefore ?? '?'} → {edit.charsAfter ?? '?'}</p>}
      </>
      : edit.changeType === 'unchanged'
        ? <EmptyBlock strong="内容未变化" role="status">
          <p>这次写入与已有文件相同，没有生成 diff。</p>
        </EmptyBlock>
        : <EmptyBlock strong={NO_DIFF_COPY} role="status">
          <p>{hasSummary ? summaryParts.join(' · ') : '工具结果没有包含 diff 字段。'}</p>
        </EmptyBlock>}
  </>;
}

function ReadInline({ operation }: { operation: RuntimeOperation }) {
  const model = useMemo(() => buildToolDetailModel(operation), [operation]);
  const read = model.read;
  if (!read) return null;
  const lines = read.content ? readPreviewLines(read.content) : [];
  const shown = lines.slice(0, INLINE_READ_LIMIT);
  const lineCount = read.lineCount ?? (lines.length > 0 ? lines.length : undefined);
  return <>
    <dl className={styles.facts}>
      <div><dt>文件</dt><dd>{displayFileName(read.path)}</dd></div>
      {read.startLine !== undefined && <div><dt>起点</dt><dd>第 {read.startLine} 行</dd></div>}
      {lineCount !== undefined && <div><dt>读取行数</dt><dd>{lineCount} 行</dd></div>}
    </dl>
    {read.unchanged
      ? <EmptyBlock strong={READ_CHANGED_COPY} role="status"><p>不重复展示正文。</p></EmptyBlock>
      : shown.length === 0
        ? <EmptyBlock strong="无详细结果" role="status"><p>这次读取没有返回可展示的正文。</p></EmptyBlock>
        : <div className={styles.codeView} role="region" aria-label="读取预览" tabIndex={0}
          data-testid={`tool-inline-read-${operation.operationId}`}>
          {shown.map((line, index) => {
            const match = /^(\d+)\s*\|\s?(.*)$/u.exec(line);
            const lineNo = match ? match[1] : String((read.startLine ?? 1) + index);
            const text = match ? match[2] : line;
            return <div className={styles.codeLine} key={`${lineNo}-${index}`}>
              <span className={styles.lineNo} aria-hidden="true">{lineNo}</span>
              <code className={styles.diffText}>{text === '' ? ' ' : text}</code>
            </div>;
          })}
        </div>}
    {read.truncated && read.nextLine !== undefined && read.nextLine > 0
      && <p className={styles.notice}>结果已截断；续读从第 {read.nextLine} 行开始。</p>}
    {lines.length > INLINE_READ_LIMIT
      && <p className={styles.notice}>仅显示前 {INLINE_READ_LIMIT} 行；完整读取结果在检查器中查看。</p>}
  </>;
}

function hitLabel(hit: ToolDetailHit): string {
  if (hit.title) return hit.title;
  if (hit.url) return hostnameFromUrl(hit.url) ?? hit.url;
  if (hit.path) return displayFileName(hit.path);
  return '命中';
}

function SearchInline({ operation }: { operation: RuntimeOperation }) {
  const model = useMemo(() => buildToolDetailModel(operation), [operation]);
  const search = model.search;
  if (!search) return null;
  const query = search.pattern ?? toolInputCopy(operation) ?? model.goal;
  const hits = search.hits;
  const count = search.count ?? (hits.length > 0 ? hits.length : undefined);
  if (search.deepSearch) {
    return <>
      <div className={styles.detailMeta}>
        {query && <span className={styles.filePill}><span>{query}</span></span>}
        {search.deepSearch.sourceCount !== undefined && <span>{search.deepSearch.sourceCount} 个来源</span>}
      </div>
      {search.deepSearch.summary && <div className={styles.searchScroll} role="region" aria-label="研究摘要" tabIndex={0}>
        <SafeMarkdown content={search.deepSearch.summary} variant="answer" />
      </div>}
      <dl className={styles.facts}>
        {search.deepSearch.sourceCount !== undefined && <div><dt>来源</dt><dd>{search.deepSearch.sourceCount} 个</dd></div>}
        {search.deepSearch.evidenceCount !== undefined && <div><dt>证据</dt><dd>{search.deepSearch.evidenceCount} 条</dd></div>}
      </dl>
      {search.deepSearch.artifacts.length > 0 && <div className={styles.generated}>
        <strong>产物</strong>
        <ul>{search.deepSearch.artifacts.map((artifact) => <li key={artifact}>{displayFileName(artifact)}</li>)}</ul>
      </div>}
      {search.skippedFiles !== undefined && search.skippedFiles > 0
        && <p className={styles.notice}>跳过 {search.skippedFiles} 个二进制/超限文件。</p>}
      {search.truncated && <p className={styles.notice}>结果已截断，命中可能不完整。</p>}
      <p className={styles.notice}>完整研究详情在检查器中查看。</p>
    </>;
  }
  if (search.globFiles !== undefined) {
    const files = search.globFiles;
    const shown = files.slice(0, INLINE_SEARCH_LIMIT);
    return <>
      <div className={styles.detailMeta}>
        {query && <span className={styles.filePill}><span>{query}</span></span>}
        <span>{files.length === 0 ? '未找到匹配' : `${files.length} 个`}</span>
      </div>
      {files.length === 0
        ? <EmptyBlock strong="未找到匹配" role="status"><p>可以调整模式或搜索范围后重试。</p></EmptyBlock>
        : <ul className={styles.fileList} data-testid={`tool-inline-glob-${operation.operationId}`}>
          {shown.map((file) => <li key={file}>{displayFileName(file)}</li>)}
        </ul>}
      {files.length > INLINE_SEARCH_LIMIT
        && <p className={styles.notice}>仅显示前 {INLINE_SEARCH_LIMIT} 个文件；完整列表在检查器中查看。</p>}
      {search.truncated && <p className={styles.notice}>结果已截断，命中可能不完整。</p>}
    </>;
  }
  const shown = hits.slice(0, INLINE_SEARCH_LIMIT);
  return <>
    <div className={styles.detailMeta}>
      {query && <span className={styles.filePill}><span>{query}</span></span>}
      <span>{hits.length === 0 ? '未找到匹配' : count !== undefined ? `${count} 处` : `${hits.length} 处`}</span>
    </div>
    {shown.length === 0
      ? <EmptyBlock strong="未找到匹配" role="status"><p>可以调整关键词或搜索范围后重试。</p></EmptyBlock>
      : <div className={styles.hitScroll} role="region" aria-label="搜索结果预览" tabIndex={0}
        data-testid={`tool-inline-search-${operation.operationId}`}>
        <ul className={styles.hitList}>
          {shown.map((hit, index) => {
            const host = hostnameFromUrl(hit.url);
            const pathLabel = hit.path ? displayFileName(hit.path) : undefined;
            const title = hitLabel(hit);
            return <li key={`${title}-${index}`} className={styles.hitItem}>
              <div className={styles.hitHead}>
                <strong>{title}</strong>
                {hit.line !== undefined && <span className={styles.hitLine}>第 {hit.line} 行</span>}
              </div>
              {hit.snippet && <div className={styles.hitSnippet}><SafeMarkdown content={hit.snippet} variant="compact" /></div>}
              {hit.url
                ? <a className={styles.hitLink} href={hit.url} target="_blank" rel="noopener noreferrer"
                  aria-label={host ? `在新窗口打开 ${host}` : '在新窗口打开链接'}>
                  <span>{host ?? hit.url}</span><ExternalLink size={12} aria-hidden="true" />
                </a>
                : pathLabel && pathLabel !== title ? <small>{pathLabel}</small> : null}
            </li>;
          })}
        </ul>
      </div>}
    {hits.length > INLINE_SEARCH_LIMIT
      && <p className={styles.notice}>仅显示前 {INLINE_SEARCH_LIMIT} 处；全部 {count ?? hits.length} 处命中在检查器中查看。</p>}
    {search.skippedFiles !== undefined && search.skippedFiles > 0
      && <p className={styles.notice}>跳过 {search.skippedFiles} 个二进制/超限文件。</p>}
    {search.truncated && <p className={styles.notice}>结果已截断，命中可能不完整。</p>}
  </>;
}

function McpFacts({ operation }: { operation: RuntimeOperation }) {
  const model = useMemo(() => buildToolDetailModel(operation), [operation]);
  const identity = parseMcpIdentity(operation.toolName);
  const param = mcpParameterSummary(operation);
  return <dl className={styles.facts}>
    <div><dt>服务</dt><dd>{identity.server ?? '未记录'}</dd></div>
    <div><dt>工具</dt><dd>{identity.tool ?? '未记录'}</dd></div>
    {param && <div><dt>参数摘要</dt><dd>{param}</dd></div>}
    {model.resultSummary && <div><dt>结果摘要</dt><dd>{model.resultSummary}</dd></div>}
  </dl>;
}

export interface ToolInlineDetailProps {
  operation: RuntimeOperation;
  actionLabel: string;
  questionStopped?: boolean;
  runId: string;
  id: string;
  historical?: boolean;
  reconnecting?: boolean;
  onOpenInspector(target: RuntimeWorkspaceTarget): void;
  /** Esc 收内联并回焦点到工具行按钮。 */
  onRequestClose(): void;
}

/**
 * T-20261215-236 方向 A：工具行下方内联详情（有限预览）。
 * 完整内容在唯一检查器中查看；只读 toolResult/presentation，不读取 observation，不伪造 diff。
 */
export function ToolInlineDetail({
  operation, actionLabel, runId, id, questionStopped = false, historical = false, reconnecting = false, onOpenInspector, onRequestClose,
}: ToolInlineDetailProps) {
  const model = useMemo(() => buildToolDetailModel(operation), [operation]);
  const cancelled = questionStopped || operation.state === 'FAILED'
    && (/RUN_CANCELLED/i.test(operation.errorCode ?? '') || /RUN_CANCELLED|cancelled|canceled|已停止|取消/iu.test(operation.errorMessage ?? ''));
  const failed = operation.state === 'FAILED' && !cancelled;
  const partial = operation.state === 'PARTIAL_SUCCESS';
  const running = !cancelled && operation.state === 'RUNNING';
  const hasRaw = Boolean(model.rawResult && model.rawResult.trim());
  const family = model.family;
  const noResult = !hasRaw && !operation.presentation && !model.hasVisibleStructured;
  const showLegacy = historical && noResult && !running;
  const showHistoricalIncomplete = historical && running && noResult;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    onRequestClose();
  };

  let content: ReactNode;
  if (failed) {
    content = <ErrorBlock operation={operation} />;
  } else if (showHistoricalIncomplete) {
    content = <section className={styles.runningBlock} role="status">
      <p>运行结束前这个工具还没有返回结果。</p>
    </section>;
  } else if (showLegacy) {
    content = <LegacyBlock />;
  } else if (running) {
    content = <>
      {(family === 'mcp' || family === 'generic') && (family === 'mcp'
        ? <McpFacts operation={operation} />
        : <dl className={styles.facts}>
          {model.goal && <div><dt>参数摘要</dt><dd>{model.goal}</dd></div>}
          {model.resultSummary && <div><dt>结果摘要</dt><dd>{model.resultSummary}</dd></div>}
        </dl>)}
      <section className={styles.runningBlock} role="status">
        <p>运行中…完成后显示结果。</p>
        {reconnecting && <p className={styles.runningSub}>连接中断，正在重连…结果到达后会更新。</p>}
      </section>
    </>;
  } else {
    content = <>
      {cancelled && <section className={styles.cancelledBlock} role="status">
        <Square size={16} aria-hidden="true" />
        <div><strong>已停止</strong><p>运行已停止，已收到结果已保留。</p></div>
      </section>}
      {partial && <section className={styles.warningBlock} role="status">
        <AlertTriangle size={16} aria-hidden="true" />
        <p>工具部分完成；已成功的内容保留，未完成项见下方说明。</p>
      </section>}
      {family === 'read' && model.hasVisibleStructured && model.read && <ReadInline operation={operation} />}
      {family === 'edit' && model.hasVisibleStructured && model.edit && <EditInline operation={operation} />}
      {family === 'search' && model.hasVisibleStructured && model.search && <SearchInline operation={operation} />}
      {family === 'ask-user' && (
        model.askUser
          ? <dl className={styles.facts}>
            <div><dt>问题</dt><dd>{model.askUser.questions[0]?.question ?? '没有可展示的问题结构。'}</dd></div>
            {model.askUser.questions[0]?.options.length
              ? <div><dt>选项</dt><dd>{model.askUser.questions[0].options.map((option) => option.label).join('、')}</dd></div>
              : null}
          </dl>
          : <EmptyBlock strong="无详细结果" role="status"><p>没有可展示的问题结构。</p></EmptyBlock>
      )}
      {(family === 'mcp' || family === 'generic') && <>
        {family === 'mcp'
          ? <McpFacts operation={operation} />
          : <dl className={styles.facts}>
            {model.goal && <div><dt>参数摘要</dt><dd>{model.goal}</dd></div>}
            {model.resultSummary && <div><dt>结果摘要</dt><dd>{model.resultSummary}</dd></div>}
          </dl>}
        {hasRaw
          ? <p className={styles.notice}>完整参数与原始结果在检查器中查看。</p>
          : <EmptyBlock strong="这次没有返回内容。" role="status">
            <p>{family === 'mcp' ? '没有可展示的 MCP 结果。' : '这次没有可展示的结构化内容。'}</p>
          </EmptyBlock>}
      </>}
      {family !== 'read' && family !== 'edit' && family !== 'search' && family !== 'ask-user'
        && family !== 'mcp' && family !== 'generic' && (
        <>
          {model.hasVisibleStructured && model.code && <dl className={styles.facts}>
            {model.code.command && <div><dt>命令</dt><dd><code>{model.code.command}</code></dd></div>}
            {model.code.exitCode !== undefined && <div><dt>退出码</dt><dd>{model.code.exitCode}</dd></div>}
            {model.resultSummary && <div><dt>结果摘要</dt><dd>{model.resultSummary}</dd></div>}
          </dl>}
          {model.hasVisibleStructured && !model.code && model.resultSummary
            && <dl className={styles.facts}><div><dt>结果摘要</dt><dd>{model.resultSummary}</dd></div></dl>}
          {model.hasVisibleStructured
            ? <p className={styles.notice}>完整内容在检查器中查看。</p>
            : hasRaw
              ? <EmptyBlock strong="无详细结果" role="status"><p>这次没有可展示的结构化内容。</p></EmptyBlock>
              : <EmptyBlock strong="这次没有返回内容。" role="status"><p>没有可展示的结果。</p></EmptyBlock>}
        </>
      )}
      {operation.toolResultTruncated && <p className={styles.notice}>结果较长，已显示前 16K 字符；完整内容见文件或账本</p>}
    </>;
  }

  return <div id={id} className={styles.inlineDetail} role="region" aria-label={`${actionLabel}详情`}
    data-testid={`tool-inline-detail-${operation.operationId}`} onKeyDown={onKeyDown}>
    <div className={styles.body}>{content}</div>
    <div className={styles.footer}>
      <button type="button" className={styles.inspectorButton}
        onClick={() => onOpenInspector({ kind: 'operation', runId, operationId: operation.operationId })}>
        <PanelRight size={14} aria-hidden="true" />
        <span>在检查器中查看完整详情</span>
      </button>
    </div>
  </div>;
}
