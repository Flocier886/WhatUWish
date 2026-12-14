import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from 'react';
import { MessageSquare } from 'lucide-react';
import type { CodeToken } from './codeHighlight';
import styles from './CodeContent.module.css';

export type CodeLineTokens = CodeToken[];

export interface CodeLineRange {
  startLine: number;
  endLine: number;
}

export interface CodeLineCommentMarker extends CodeLineRange {
  id: string;
}

/** 纯文本 token 行：高亮模块加载前、加载失败或大文件时使用。 */
export function plainCodeLines(content: string): CodeLineTokens[] {
  return content.split('\n').map((line) => [{ text: line, type: 'plain' }]);
}

/**
 * 按语言懒加载高亮；`enabled=false`（大文件）或加载失败时保留纯文本。
 * tokenizer 只通过动态 import 到达，不进入首屏 chat bundle。
 */
export function useHighlightedCode(content: string, language: string, enabled = true): CodeLineTokens[] {
  const fallback = useMemo(() => plainCodeLines(content), [content]);
  const [lines, setLines] = useState<CodeLineTokens[]>(fallback);

  useEffect(() => {
    setLines(fallback);
    if (!enabled || !language) return;
    let cancelled = false;
    void import('./codeHighlight')
      .then((module) => {
        if (!cancelled) setLines(module.highlightLines(content, language));
      })
      .catch(() => { /* 高亮失败退回纯文本，不阻断阅读。 */ });
    return () => { cancelled = true; };
  }, [content, enabled, fallback, language]);

  return lines;
}

export interface CodeContentProps {
  content: string;
  language?: string;
  wrap?: boolean;
  showLineNumbers?: boolean;
  startLine?: number;
  highlight?: boolean;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  className?: string;
  rootRef?: RefObject<HTMLDivElement | null>;
  /** T-20261214-185：启用行选择（行号是选择手柄；正文仍可选词/复制）。 */
  interactive?: boolean;
  selectedLines?: CodeLineRange | null;
  commentedRanges?: readonly CodeLineRange[];
  commentMarkers?: readonly CodeLineCommentMarker[];
  onSelectLines?: (range: CodeLineRange) => void;
  onOpenDraft?: () => void;
  onEscape?: () => void;
  onCommentMarkerClick?: (id: string) => void;
  /** 拖动选行开始/结束；上层据此暂缓渲染会改变行高的动作条。 */
  onDraggingChange?: (dragging: boolean) => void;
  /** 在第 N 行之后插入行内动作条/草稿/注释卡。 */
  renderAfterLine?: (lineNumber: number) => ReactNode;
}

function rangeLabel(range: CodeLineRange): string {
  return range.startLine === range.endLine ? String(range.startLine) : `${range.startLine}–${range.endLine}`;
}

/** CodeRenderer、Diff 降级与 Markdown fenced code 共用的行模型；T-185 扩展可选行选择层。 */
export function CodeContent({
  content, language = '', wrap = false, showLineNumbers = true, startLine = 1,
  highlight = true, ariaLabel = '代码内容', ariaDescribedBy, className,
  rootRef, interactive = false, selectedLines = null, commentedRanges,
  commentMarkers, onSelectLines, onOpenDraft, onEscape, onCommentMarkerClick,
  onDraggingChange, renderAfterLine,
}: CodeContentProps) {
  const lines = useHighlightedCode(content, language, highlight);
  const fallbackRootRef = useRef<HTMLDivElement>(null);
  const regionRef = rootRef ?? fallbackRootRef;
  const draggingRef = useRef(false);
  const onDraggingChangeRef = useRef(onDraggingChange);
  onDraggingChangeRef.current = onDraggingChange;
  const anchorRef = useRef<number | null>(null);
  const [activeLine, setActiveLine] = useState(startLine);

  useEffect(() => {
    const stop = () => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      onDraggingChangeRef.current?.(false);
    };
    window.addEventListener('mouseup', stop);
    window.addEventListener('pointerup', stop);
    return () => {
      window.removeEventListener('mouseup', stop);
      window.removeEventListener('pointerup', stop);
    };
  }, []);

  const lastLine = startLine + Math.max(lines.length - 1, 0);
  const currentActive = selectedLines?.endLine ?? activeLine;

  const selectRange = (left: number, right: number) => {
    const range = { startLine: Math.min(left, right), endLine: Math.max(left, right) };
    setActiveLine(range.endLine);
    onSelectLines?.(range);
  };

  const handleLineMouseDown = (lineNumber: number, event: ReactMouseEvent<HTMLSpanElement>) => {
    if (!interactive || event.button !== 0) return;
    event.preventDefault();
    // preventDefault 阻止默认聚焦：显式把焦点移入代码区，选行后可直接按 Enter/Esc。
    regionRef.current?.focus({ preventScroll: true });
    const anchor = event.shiftKey
      ? (anchorRef.current ?? selectedLines?.startLine ?? lineNumber)
      : lineNumber;
    anchorRef.current = anchor;
    draggingRef.current = true;
    onDraggingChangeRef.current?.(true);
    selectRange(anchor, lineNumber);
  };

  const handleLineEnter = (lineNumber: number) => {
    if (!interactive || !draggingRef.current || anchorRef.current === null) return;
    selectRange(anchorRef.current, lineNumber);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!interactive || event.target !== event.currentTarget || event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const next = Math.min(lastLine, Math.max(startLine, currentActive + delta));
      if (event.shiftKey) {
        const anchor = anchorRef.current ?? selectedLines?.startLine ?? currentActive;
        anchorRef.current = anchor;
        selectRange(anchor, next);
      } else {
        anchorRef.current = next;
        selectRange(next, next);
      }
      return;
    }
    if (event.key === 'Enter') {
      if (selectedLines && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        onOpenDraft?.();
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      onEscape?.();
    }
  };

  const classes = [
    styles.scroll,
    showLineNumbers ? '' : styles.noNumbers,
    interactive ? styles.interactive : '',
    className,
  ].filter(Boolean).join(' ');

  return <div ref={regionRef} className={classes} data-wrap={wrap ? 'true' : 'false'}
    data-interactive={interactive ? 'true' : undefined}
    role="region" aria-label={ariaLabel} aria-describedby={ariaDescribedBy} tabIndex={0}
    onKeyDown={handleKeyDown}>
    <ol className={styles.lines}>
      {lines.map((line, index) => {
        const lineNumber = startLine + index;
        const selected = Boolean(selectedLines
          && lineNumber >= selectedLines.startLine && lineNumber <= selectedLines.endLine);
        const commented = (commentedRanges ?? []).some((range) =>
          lineNumber >= range.startLine && lineNumber <= range.endLine);
        const markers = (commentMarkers ?? []).filter((marker) => marker.startLine === lineNumber);
        const lineClass = [
          styles.line,
          commented ? styles.commented : '',
          selected ? styles.selected : '',
          interactive && currentActive === lineNumber ? styles.activeLine : '',
        ].filter(Boolean).join(' ');
        const after = renderAfterLine?.(lineNumber);
        return <li key={index} className={styles.lineItem}>
          <div className={lineClass} data-line-number={lineNumber} onMouseEnter={() => handleLineEnter(lineNumber)}>
            <span className={styles.lineNo} aria-hidden={markers.length === 0 ? true : undefined}
              data-line-handle={interactive ? lineNumber : undefined}
              onMouseDown={(event) => handleLineMouseDown(lineNumber, event)}>
              {markers.map((marker) => <button key={marker.id} type="button" className={styles.gutterMarker}
                aria-label={`查看第 ${rangeLabel(marker)} 行的评论`} title="查看代码评论"
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => { event.stopPropagation(); onCommentMarkerClick?.(marker.id); }}>
                <MessageSquare size={12} aria-hidden="true" />
              </button>)}
              <span className={styles.lineNoText}>{lineNumber}</span>
            </span>
            <code className={styles.code}>
              {line.length === 0 ? ' ' : line.map((token, tokenIndex) =>
                <span key={tokenIndex} className={styles[token.type]}>{token.text}</span>)}
            </code>
          </div>
          {after && <div className={styles.afterLine}>{after}</div>}
        </li>;
      })}
    </ol>
  </div>;
}
