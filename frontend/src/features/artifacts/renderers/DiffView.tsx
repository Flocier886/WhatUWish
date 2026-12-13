import { Check, Copy, Download, WrapText } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { copyText } from '../clipboard';
import { CodeContent } from './CodeContent';
import { parseUnifiedDiff, type DiffHunk, type DiffLine } from './diffModel';
import styles from './DiffArtifactRenderer.module.css';

const LARGE_DIFF_LINES = 1200;
const HUNK_PAGE_LINES = 600;
const MAX_FALLBACK_LINES = 4000;
const COPY_FEEDBACK_MS = 1600;

function markerOf(line: DiffLine): string {
  if (line.kind === 'add') return '+';
  if (line.kind === 'del') return '-';
  if (line.kind === 'meta') return '\\';
  return ' ';
}

function HunkLines({ hunk, wrap }: { hunk: DiffHunk; wrap: boolean }) {
  const [visible, setVisible] = useState(() => Math.min(hunk.lines.length, HUNK_PAGE_LINES));
  const remaining = hunk.lines.length - visible;
  return <>
    <div className={styles.codeScroll} data-wrap={wrap ? 'true' : 'false'} role="region" aria-label="diff 片段内容" tabIndex={0}>
      {hunk.lines.slice(0, visible).map((line, index) => <div key={index} className={`${styles.line} ${styles[line.kind]}`}>
        <span className={styles.oldNo} aria-hidden="true">{line.oldLine ?? ''}</span>
        <span className={styles.newNo} aria-hidden="true">{line.newLine ?? ''}</span>
        <span className={styles.marker} aria-hidden="true">{markerOf(line)}</span>
        <code className={styles.text}>{line.text === '' ? ' ' : line.text}</code>
      </div>)}
    </div>
    {remaining > 0 && <button type="button" className={styles.more}
      onClick={() => setVisible((count) => count + HUNK_PAGE_LINES)}>
      继续显示剩余 {remaining} 行
    </button>}
  </>;
}

function HunkSection({ hunk, index, defaultOpen, wrap, fileLabel }: {
  hunk: DiffHunk; index: number; defaultOpen: boolean; wrap: boolean; fileLabel: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const label = `${fileLabel} 第 ${index + 1} 段 ${hunk.header}`;
  return <section className={styles.hunk}>
    <button type="button" className={styles.hunkHeader} aria-expanded={open}
      aria-label={`${open ? '收起' : '展开'} ${label}`} onClick={() => setOpen((value) => !value)}>
      <span className={styles.hunkChevron} aria-hidden="true">{open ? '▾' : '▸'}</span>
      <code>{hunk.header}</code>
    </button>
    {open && <HunkLines hunk={hunk} wrap={wrap} />}
  </section>;
}

export interface DiffViewProps {
  content: string;
  fileName?: string;
  wrap?: boolean;
  onWrapChange?: (wrap: boolean) => void;
  onDownload?: () => void;
  /** 后端或内容长度已确认截断。 */
  truncated?: boolean;
  sizeLabel?: string;
  compact?: boolean;
  /** 工具详情已有文件头/文件名时隐藏 renderer 自己的文件头与导航。 */
  showFileHeader?: boolean;
}

/** 代码/diff 共用的只读视图：不依赖容器外壳，工具详情与产物查看器均可复用。 */
export function DiffView({
  content, fileName, wrap, onWrapChange, onDownload, truncated = false, sizeLabel, compact = false,
  showFileHeader = true,
}: DiffViewProps) {
  const parsed = useMemo(() => parseUnifiedDiff(content), [content]);
  // 库页/对话框不传 onWrapChange（也不传 wrap）时由本地的开关负责；查看器 pane 传回调时受控。
  const controlledWrap = typeof onWrapChange === 'function';
  const [internalWrap, setInternalWrap] = useState(false);
  const [copied, setCopied] = useState<'IDLE' | 'OK' | 'FAIL'>('IDLE');
  const sectionRefs = useRef<Array<HTMLElement | null>>([]);
  const wrapValue = controlledWrap ? wrap === true : internalWrap;
  const toggleWrap = () => {
    if (onWrapChange) onWrapChange(!wrapValue);
    else setInternalWrap((value) => !value);
  };

  const copy = async () => {
    setCopied(await copyText(content) ? 'OK' : 'FAIL');
    window.setTimeout(() => setCopied('IDLE'), COPY_FEEDBACK_MS);
  };

  if (!content.trim()) {
    return <div className={styles.state} role="status">这个文件没有可显示的内容。</div>;
  }

  if (!parsed.valid) {
    const lines = content.split('\n');
    const visible = lines.slice(0, MAX_FALLBACK_LINES).join('\n');
    const clipped = lines.length > MAX_FALLBACK_LINES;
    return <div className={styles.layout} data-compact={compact ? 'true' : 'false'}>
      <div className={styles.fallbackNotice} role="status">
        无法解析为 unified diff，已按文本显示{fileName ? `：${fileName}` : ''}。
      </div>
      <CodeContent content={visible} highlight={false} wrap={wrapValue} ariaLabel="无法解析的 diff 文本" />
      {clipped && <p className={styles.note}>文本较长，仅显示前 {MAX_FALLBACK_LINES} 行；完整内容请下载。</p>}
      <div className={styles.fallbackActions}>
        <button type="button" onClick={() => { void copy(); }}>
          {copied === 'OK' ? <Check size={14} /> : <Copy size={14} />}
          {copied === 'OK' ? '已复制' : copied === 'FAIL' ? '复制失败' : '复制全文'}
        </button>
        {onDownload && <button type="button" onClick={onDownload}><Download size={14} />下载文件</button>}
      </div>
    </div>;
  }

  const large = parsed.totalBodyLines > LARGE_DIFF_LINES;
  const truncatedNotice = truncated || parsed.truncated;

  return <div className={styles.layout} data-compact={compact ? 'true' : 'false'} data-testid="diff-renderer">
    <div className={styles.bar}>
      <span className={styles.summary}>
        {parsed.files.length} 个文件
        <span className={styles.added}>+{parsed.added}</span>
        <span className={styles.removed}>−{parsed.removed}</span>
        {truncatedNotice && <span className={styles.truncatedBadge}>已截断</span>}
      </span>
      <div className={styles.actions}>
        <button type="button" aria-pressed={wrapValue} onClick={toggleWrap}>
          <WrapText size={14} />{wrapValue ? '取消换行' : '自动换行'}
        </button>
        <button type="button" onClick={() => { void copy(); }}>
          {copied === 'OK' ? <Check size={14} /> : <Copy size={14} />}
          {copied === 'OK' ? '已复制' : copied === 'FAIL' ? '复制失败' : '复制 diff'}
        </button>
        {onDownload && <button type="button" aria-label="下载 diff 文件" title="下载 diff 文件" onClick={onDownload}>
          <Download size={14} />
        </button>}
      </div>
    </div>

    {truncatedNotice && <p className={styles.note} role="status">
      diff 可能被截断，仅显示已收到部分{sizeLabel ? `（完整文件 ${sizeLabel}）` : ''}；请下载或查看原文件后再评审。
    </p>}
    {large && <p className={styles.note} role="status">diff 较大，片段默认折叠；展开后按段分段渲染，避免长列表卡顿。</p>}

    {showFileHeader && parsed.files.length > 1 && <nav className={styles.fileNav} aria-label="diff 文件导航">
      {parsed.files.map((file, index) => <button type="button" key={`${file.path}-${index}`}
        onClick={() => sectionRefs.current[index]?.scrollIntoView({ block: 'start' })}>
        <span title={file.path}>{file.path}</span>
        <small><span className={styles.added}>+{file.added}</span> <span className={styles.removed}>−{file.removed}</span></small>
      </button>)}
    </nav>}

    <div className={styles.files}>
      {parsed.files.map((file, fileIndex) => <section key={`${file.path}-${fileIndex}`} className={styles.file}
        ref={(element) => { sectionRefs.current[fileIndex] = element; }}
        aria-label={`diff 文件 ${file.path}`}>
        {showFileHeader && <header className={styles.fileHead}>
          <strong title={file.path}>{file.path}</strong>
          <span><span className={styles.added}>+{file.added}</span> <span className={styles.removed}>−{file.removed}</span></span>
        </header>}
        {!file.binary && file.headerLines.length > 0 && <div className={styles.fileMeta}>
          {file.headerLines.map((line, index) => <code key={index}>{line}</code>)}
        </div>}
        {file.binary
          ? <p className={styles.note} role="status">二进制文件已变更，没有可展开的文本行。</p>
          : file.hunks.length === 0
            ? <p className={styles.note} role="status">这个文件只有文件头，没有可显示的 hunk。</p>
            : file.hunks.map((hunk, hunkIndex) => <HunkSection key={`${hunk.header}-${hunkIndex}`}
                hunk={hunk} index={hunkIndex} defaultOpen={!large} wrap={wrapValue} fileLabel={file.path} />)}
      </section>)}
    </div>
  </div>;
}
