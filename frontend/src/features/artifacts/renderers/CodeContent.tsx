import { useEffect, useMemo, useState } from 'react';
import type { CodeToken } from './codeHighlight';
import styles from './CodeContent.module.css';

export type CodeLineTokens = CodeToken[];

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
  className?: string;
}

/** CodeRenderer、Diff 降级与 Markdown fenced code 共用的行模型。 */
export function CodeContent({
  content, language = '', wrap = false, showLineNumbers = true, startLine = 1,
  highlight = true, ariaLabel = '代码内容', className,
}: CodeContentProps) {
  const lines = useHighlightedCode(content, language, highlight);
  const classes = [styles.scroll, showLineNumbers ? '' : styles.noNumbers, className].filter(Boolean).join(' ');
  return <div className={classes} data-wrap={wrap ? 'true' : 'false'} role="region" aria-label={ariaLabel} tabIndex={0}>
    <ol className={styles.lines}>
      {lines.map((line, index) => <li key={index} className={styles.line}>
        <span className={styles.lineNo} aria-hidden="true">{startLine + index}</span>
        <code className={styles.code}>
          {line.length === 0 ? ' ' : line.map((token, tokenIndex) =>
            <span key={tokenIndex} className={styles[token.type]}>{token.text}</span>)}
        </code>
      </li>)}
    </ol>
  </div>;
}
