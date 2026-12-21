import { Check, ChevronDown, ChevronRight, Copy, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { copyText } from '../clipboard';
import {
  JSON_MAX_CHILDREN,
  JSON_MAX_DEPTH,
  collectJsonContainerPaths,
  isJsonContainer,
  jsonContainerDescription,
  jsonContainerSummary,
  jsonObjectEntries,
  parseJsonContent,
  type JsonArray,
  type JsonObject,
  type JsonValue,
} from '../viewer/jsonModel';
import type { ArtifactRendererProps } from './MarkdownArtifactRenderer';
import styles from './JsonArtifactRenderer.module.css';

type EntryKey = string | number;

/**
 * T-20261217-314 R5：深层 JSON 的视觉缩进在上限处停止累计（不无限右推、不裁切 toggle）。
 * 路径完整性仍由 key 文本与 toggle aria-label 提供。
 */
export const JSON_INDENT_MAX_DEPTH = 6;

function jsonChildIndent(depth: number): 'true' | 'false' {
  return depth < JSON_INDENT_MAX_DEPTH ? 'true' : 'false';
}

function keyText(key: EntryKey): string {
  return typeof key === 'number' ? String(key) : JSON.stringify(String(key));
}

function KeyPrefix({ entryKey }: { entryKey: EntryKey }) {
  return <>
    <span className={styles.key}>{keyText(entryKey)}</span>
    <span className={styles.punct}>:</span>
  </>;
}

function JsonPrimitive({ value }: { value: JsonValue }) {
  if (value === null) return <span className={`${styles.value} ${styles.nullValue}`}>null</span>;
  if (typeof value === 'string') return <span className={`${styles.value} ${styles.string}`}>{JSON.stringify(value)}</span>;
  if (typeof value === 'number') return <span className={`${styles.value} ${styles.number}`}>{String(value)}</span>;
  if (typeof value === 'boolean') return <span className={`${styles.value} ${styles.boolean}`}>{String(value)}</span>;
  return <span className={styles.value}>{String(value)}</span>;
}

function JsonChildren({ value, path, depth, expanded, onToggle }: {
  value: JsonObject | JsonArray;
  path: string;
  depth: number;
  expanded: ReadonlySet<string>;
  onToggle: (path: string) => void;
}) {
  const entries: Array<[EntryKey, JsonValue]> = Array.isArray(value)
    ? value.map((item, index) => [index, item as JsonValue])
    : jsonObjectEntries(value);
  const shown = entries.slice(0, JSON_MAX_CHILDREN);
  return <div
    className={styles.children}
    role="group"
    aria-label={`${path} 的子项`}
    data-indent={jsonChildIndent(depth)}
  >
    {entries.length > JSON_MAX_CHILDREN && <p className={styles.note} role="status">仅显示前 {JSON_MAX_CHILDREN} 项，共 {entries.length} 项。</p>}
    {shown.map(([entryKey, child]) => {
      const childPath = typeof entryKey === 'number' ? `${path}[${entryKey}]` : `${path}.${entryKey}`;
      return <JsonEntry
        key={childPath}
        entryKey={entryKey}
        value={child}
        path={childPath}
        depth={depth + 1}
        expanded={expanded}
        onToggle={onToggle}
      />;
    })}
  </div>;
}

function JsonEntry({ entryKey, value, path, depth, expanded, onToggle }: {
  entryKey: EntryKey;
  value: JsonValue;
  path: string;
  depth: number;
  expanded: ReadonlySet<string>;
  onToggle: (path: string) => void;
}) {
  if (depth > JSON_MAX_DEPTH) {
    return <div className={styles.row}>
      <KeyPrefix entryKey={entryKey} />
      <span className={`${styles.value} ${styles.nullValue}`}>…（层级过深，已折叠）</span>
    </div>;
  }

  if (isJsonContainer(value)) {
    const open = expanded.has(path);
    return <div className={styles.node}>
      <div className={styles.row}>
        <KeyPrefix entryKey={entryKey} />
        <button
          type="button"
          className={styles.toggle}
          data-json-toggle={path}
          aria-expanded={open}
          aria-label={`${open ? '折叠' : '展开'} ${path}，${jsonContainerDescription(value)}`}
          onClick={() => onToggle(path)}
        >
          {open ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
          <span className={styles.punct}>{jsonContainerSummary(value)}</span>
        </button>
      </div>
      {open && <JsonChildren value={value} path={path} depth={depth} expanded={expanded} onToggle={onToggle} />}
    </div>;
  }

  return <div className={styles.row}>
    <KeyPrefix entryKey={entryKey} />
    <JsonPrimitive value={value} />
  </div>;
}

function JsonRoot({ value, expanded, onToggle }: {
  value: JsonValue;
  expanded: ReadonlySet<string>;
  onToggle: (path: string) => void;
}) {
  if (!isJsonContainer(value)) {
    return <div className={styles.tree} data-testid="json-tree">
      <div className={styles.row}>
        <span className={styles.path}>$</span>
        <span className={styles.punct}>:</span>
        <JsonPrimitive value={value} />
      </div>
    </div>;
  }

  const open = expanded.has('$');
  return <div className={styles.tree} data-testid="json-tree">
    <div className={styles.node}>
      <div className={styles.row}>
        <button
          type="button"
          className={styles.toggle}
          data-json-toggle="$"
          aria-expanded={open}
          aria-label={`${open ? '折叠' : '展开'} 根节点 $，${jsonContainerDescription(value)}`}
          onClick={() => onToggle('$')}
        >
          {open ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
          <span className={styles.punct}>{jsonContainerSummary(value)}</span>
          <span className={styles.path}>$</span>
        </button>
      </div>
      {open && <JsonChildren value={value} path="$" depth={0} expanded={expanded} onToggle={onToggle} />}
    </div>
  </div>;
}

/** 方向 A JSON 行内嵌套树：全部展开/折叠、复制、非法原文、长 JSON/深度边界；源码模式由工作区统一切换。 */
export function JsonArtifactRenderer({
  preview, expandedPaths, onTogglePath, onExpandedPathsChange, onStatus,
}: ArtifactRendererProps) {
  const content = preview.kind === 'text' ? preview.content : '';
  const [copied, setCopied] = useState<'IDLE' | 'OK' | 'FAIL'>('IDLE');
  const copyTimer = useRef<number | null>(null);
  const parsed = useMemo(() => parseJsonContent(content), [content]);

  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(expandedPaths ?? ['$']));
  const lastControlled = useRef<readonly string[] | undefined>(expandedPaths);
  useEffect(() => {
    if (lastControlled.current !== expandedPaths) {
      lastControlled.current = expandedPaths;
      setExpanded(new Set(expandedPaths ?? ['$']));
    }
  }, [expandedPaths]);

  useEffect(() => () => {
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
  }, []);

  const applyExpanded = (next: Set<string>) => {
    setExpanded(next);
    onExpandedPathsChange?.(Array.from(next));
  };

  const togglePath = (path: string) => {
    const next = new Set(expanded);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    setExpanded(next);
    if (onExpandedPathsChange) onExpandedPathsChange(Array.from(next));
    else onTogglePath?.(path);
  };

  const expandAll = () => {
    if (!parsed.ok) return;
    applyExpanded(new Set(collectJsonContainerPaths(parsed.value)));
  };

  const collapseAll = () => {
    applyExpanded(new Set());
  };

  const copy = async () => {
    const ok = await copyText(content);
    setCopied(ok ? 'OK' : 'FAIL');
    onStatus?.(ok ? '已复制 JSON' : '复制失败，请检查浏览器权限。');
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied('IDLE'), 1800);
  };

  if (content.trim() === '') {
    return <div className={styles.state} role="status">这个 JSON 文件是空的。</div>;
  }

  return <div className={styles.layout} role="region" aria-label="JSON 内容" data-testid="json-viewer">
    <div className={styles.bar}>
      <span className={styles.barLabel}>{parsed.ok ? 'JSON 树' : 'JSON 原文'}</span>
      <div className={styles.barActions}>
        {parsed.ok && <>
          <button type="button" className={styles.barButton} data-action="json-expand-all" onClick={expandAll}>全部展开</button>
          <button type="button" className={styles.barButton} data-action="json-collapse-all" onClick={collapseAll}>全部折叠</button>
        </>}
        <button
          type="button"
          className={`${styles.barButton} ${styles.copyButton}`}
          data-action="json-copy"
          title="复制 JSON"
          onClick={() => { void copy(); }}
        >
          {copied === 'OK' ? <Check size={13} aria-hidden="true" />
            : copied === 'FAIL' ? <X size={13} aria-hidden="true" />
              : <Copy size={13} aria-hidden="true" />}
          <span>{copied === 'OK' ? '已复制' : copied === 'FAIL' ? '复制失败' : '复制'}</span>
        </button>
      </div>
    </div>
    {!parsed.ok
      ? <>
          <p className={styles.notice} role="status">JSON 语法无效，已显示原文。请检查括号、引号或逗号后重试。</p>
          <pre className={styles.source} data-testid="json-raw">{content}</pre>
        </>
      : <JsonRoot value={parsed.value} expanded={expanded} onToggle={togglePath} />}
  </div>;
}
