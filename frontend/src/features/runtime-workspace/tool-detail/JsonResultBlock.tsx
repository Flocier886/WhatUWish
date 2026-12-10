import { Check, Copy } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import styles from './ToolDetailPanel.module.css';

const COLLAPSED_JSON_LINES = 20;
const PREVIEW_JSON_LINES = 8;
const COPY_FEEDBACK_MS = 1600;

/** 折叠态按 operationId + block label 存在模块级 Map，重挂/父级事件更新后仍保留。 */
const expandedByBlock = new Map<string, boolean>();

type JsonTokenKind = 'plain' | 'key' | 'string' | 'number' | 'boolean' | 'null' | 'punct';

interface JsonToken {
  kind: JsonTokenKind;
  text: string;
}

const NUMBER_PATTERN = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/u;

/** 只接受对象/数组；数组在 typeof 下同为 object。 */
export function isJsonObjectText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return false;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return typeof parsed === 'object' && parsed !== null;
  } catch {
    return false;
  }
}

/**
 * 轻量行内 tokenizer：已清洗的 JSON.stringify 输出不会在字符串里带真实换行，
 * 因此逐行切分后再识别 token 是安全的。缩进/空格保留为 plain token。
 */
export function tokenizeJsonLine(line: string): JsonToken[] {
  const tokens: JsonToken[] = [];
  let index = 0;
  while (index < line.length) {
    const rest = line.slice(index);
    const char = line[index];

    if (char === '"') {
      let end = index + 1;
      let escaped = false;
      while (end < line.length) {
        const current = line[end];
        if (escaped) { escaped = false; end += 1; continue; }
        if (current === '\\') { escaped = true; end += 1; continue; }
        if (current === '"') { end += 1; break; }
        end += 1;
      }
      let probe = end;
      while (probe < line.length && /\s/u.test(line[probe])) probe += 1;
      tokens.push({ kind: line[probe] === ':' ? 'key' : 'string', text: line.slice(index, end) });
      index = end;
      continue;
    }

    if (char === '-' || /\d/u.test(char)) {
      const match = NUMBER_PATTERN.exec(rest);
      if (match) {
        tokens.push({ kind: 'number', text: match[0] });
        index += match[0].length;
        continue;
      }
    }

    if (rest.startsWith('true') || rest.startsWith('false')) {
      const word = rest.startsWith('true') ? 'true' : 'false';
      tokens.push({ kind: 'boolean', text: word });
      index += word.length;
      continue;
    }

    if (rest.startsWith('null')) {
      tokens.push({ kind: 'null', text: 'null' });
      index += 4;
      continue;
    }

    const whitespace = /^\s+/u.exec(rest);
    if (whitespace) {
      tokens.push({ kind: 'plain', text: whitespace[0] });
      index += whitespace[0].length;
      continue;
    }

    if ('{}[],:'.includes(char)) {
      let end = index + 1;
      while (end < line.length && '{}[],:'.includes(line[end])) end += 1;
      tokens.push({ kind: 'punct', text: line.slice(index, end) });
      index = end;
      continue;
    }

    tokens.push({ kind: 'plain', text: char });
    index += 1;
  }
  return tokens;
}

function tokenClass(kind: JsonTokenKind): string | undefined {
  switch (kind) {
    case 'key': return styles.jsonKey;
    case 'string': return styles.jsonString;
    case 'number': return styles.jsonNumber;
    case 'boolean': return styles.jsonBoolean;
    case 'null': return styles.jsonNull;
    case 'punct': return styles.jsonPunct;
    default: return undefined;
  }
}

export interface JsonResultBlockProps {
  /** 折叠记忆的归属；与工具 operationId 对应。 */
  operationId: string;
  /** 已清洗的完整文本；复制按钮复制这份文本。 */
  text: string;
  label?: string;
}

export function JsonResultBlock({ operationId, text, label }: JsonResultBlockProps) {
  const lines = useMemo(() => text.split(/\r?\n/u), [text]);
  const lineTokens = useMemo(() => lines.map(tokenizeJsonLine), [lines]);
  const storageKey = `${operationId}\u0000${label ?? 'raw'}`;
  const [expanded, setExpandedState] = useState(() => expandedByBlock.get(storageKey) === true);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    if (copyState === 'idle') return;
    const timeout = window.setTimeout(() => setCopyState('idle'), COPY_FEEDBACK_MS);
    return () => window.clearTimeout(timeout);
  }, [copyState]);

  const collapsible = lines.length > COLLAPSED_JSON_LINES;
  const visibleCount = collapsible && !expanded ? PREVIEW_JSON_LINES : lines.length;
  const toggleExpanded = () => {
    const next = !expanded;
    expandedByBlock.set(storageKey, next);
    setExpandedState(next);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  };

  return <div className={styles.jsonRegion} role="region" aria-label="JSON 结果">
    <div className={styles.jsonToolbar}>
      {label && <span className={styles.blockLabel}>{label}</span>}
      <div className={styles.jsonActions}>
        {copyState !== 'idle' && <span role="status" className={styles.jsonStatus}>
          {copyState === 'copied' ? '已复制' : '复制失败，请检查浏览器权限'}
        </span>}
        <button type="button" className={`${styles.textButton} ${styles.jsonCopy}`}
          aria-label={copyState === 'copied' ? 'JSON 已复制' : '复制 JSON'}
          title={copyState === 'copied' ? 'JSON 已复制' : '复制 JSON'}
          onClick={() => { void copy(); }}>
          {copyState === 'copied' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          <span>复制</span>
        </button>
      </div>
    </div>
    <pre className={`${styles.pre} ${styles.jsonPre}`} tabIndex={0}
      aria-label={label ? `${label} JSON 内容` : 'JSON 内容'}><code>
      {lineTokens.slice(0, visibleCount).map((tokens, lineIndex) => <span key={lineIndex}>
        {tokens.map((token, tokenIndex) => token.kind === 'plain'
          ? <span key={tokenIndex}>{token.text}</span>
          : <span key={tokenIndex} className={tokenClass(token.kind)}>{token.text}</span>)}
        {lineIndex < visibleCount - 1 ? '\n' : ''}
      </span>)}
    </code></pre>
    {collapsible && <button type="button" className={styles.textButton}
      aria-expanded={expanded} onClick={toggleExpanded}>
      {expanded ? '收起' : `展开全部（${lines.length} 行）`}
    </button>}
  </div>;
}
