import { Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';
import { useMemo, useState } from 'react';
import { copyText } from '../clipboard';
import type { ArtifactRendererProps } from './MarkdownArtifactRenderer';
import styles from './JsonArtifactRenderer.module.css';

const MAX_CHILDREN = 300;
const MAX_DEPTH = 40;

function childPath(parent: string, key: string | number): string {
  return typeof key === 'number' ? `${parent}[${key}]` : `${parent}.${key}`;
}

function primitiveText(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  return String(value);
}

function isContainer(value: unknown): value is Record<string, unknown> | unknown[] {
  return value !== null && typeof value === 'object';
}

function JsonNode({ value, path, depth, expanded, onToggle }: {
  value: unknown;
  path: string;
  depth: number;
  expanded: ReadonlySet<string>;
  onToggle: (path: string) => void;
}) {
  if (!isContainer(value)) {
    return <span className={styles.primitive} data-type={value === null ? 'null' : typeof value}>{primitiveText(value)}</span>;
  }
  const isArray = Array.isArray(value);
  const entries = isArray
    ? (value as unknown[]).map((item, index) => [index, item] as const)
    : Object.entries(value as Record<string, unknown>);
  const open = depth < MAX_DEPTH && expanded.has(path);
  const shown = entries.slice(0, MAX_CHILDREN);
  const label = isArray ? `[${entries.length}]` : `{${entries.length}}`;

  if (depth >= MAX_DEPTH) {
    return <span className={styles.muted}>…（层级过深，已折叠）</span>;
  }

  return <div className={styles.node}>
    <button
      type="button"
      className={styles.toggle}
      aria-expanded={open}
      aria-label={`${open ? '折叠' : '展开'} ${path}`}
      onClick={() => onToggle(path)}
    >
      {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
      <span className={styles.bracket}>{label}</span>
      <span className={styles.path}>{path}</span>
    </button>
    {open && <div className={styles.children}>
      {shown.map(([key, child]) => {
        const nextPath = childPath(path, key);
        return <div className={styles.row} key={nextPath}>
          <span className={styles.key}>{isArray ? key : String(key)}</span>
          <span className={styles.colon}>:</span>
          <JsonNode value={child} path={nextPath} depth={depth + 1} expanded={expanded} onToggle={onToggle} />
        </div>;
      })}
      {entries.length > MAX_CHILDREN && <p className={styles.muted}>仅显示前 {MAX_CHILDREN} 项，共 {entries.length} 项。</p>}
    </div>}
  </div>;
}

/** JSON 树形展开/折叠 + 复制；源码模式由工作区统一切换。 */
export function JsonArtifactRenderer({ preview, expandedPaths, onTogglePath }: ArtifactRendererProps) {
  const content = preview.kind === 'text' ? preview.content : '';
  const [copied, setCopied] = useState<'IDLE' | 'OK' | 'FAIL'>('IDLE');
  const parsed = useMemo(() => {
    try {
      return { ok: true as const, value: JSON.parse(content) as unknown };
    } catch {
      return { ok: false as const };
    }
  }, [content]);
  const expanded = useMemo(() => new Set(expandedPaths ?? ['$']), [expandedPaths]);

  const copy = async () => {
    setCopied(await copyText(content) ? 'OK' : 'FAIL');
    window.setTimeout(() => setCopied('IDLE'), 1800);
  };

  if (content.trim() === '') return <div className={styles.state} role="status">这个文件没有可显示的内容。</div>;

  return <div className={styles.layout}>
    <div className={styles.bar}>
      <span>{parsed.ok ? 'JSON 树' : 'JSON 原文'}</span>
      <button type="button" onClick={() => { void copy(); }}>
        {copied === 'OK' ? <Check size={14} /> : <Copy size={14} />}
        {copied === 'OK' ? '已复制' : copied === 'FAIL' ? '复制失败' : '复制'}
      </button>
    </div>
    {!parsed.ok && <p className={styles.notice} role="status">JSON 解析失败，显示原文。</p>}
    {parsed.ok
      ? <div className={styles.tree}>
          <JsonNode value={parsed.value} path="$" depth={0} expanded={expanded}
            onToggle={(path) => onTogglePath?.(path)} />
        </div>
      : <pre className={styles.source}>{content}</pre>}
  </div>;
}
