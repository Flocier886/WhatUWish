import { Check, Copy, WrapText } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { copyText } from '../clipboard';
import type { CodeToken } from './codeHighlight';
import type { ArtifactRendererProps } from './MarkdownArtifactRenderer';
import { previewCodeLanguage } from '../preview/previewKindCatalog';
import styles from './CodeArtifactRenderer.module.css';

type Tokens = CodeToken[][];

function fallbackLines(content: string): Tokens {
  return content.split('\n').map((line) => [{ text: line, type: 'plain' as const }]);
}

/** 行号 + 换行开关 + 复制 + 按语言懒加载高亮；高亮模块不进首屏。 */
export function CodeArtifactRenderer({
  preview, descriptor, wrap = false, onWrapChange,
}: ArtifactRendererProps) {
  const content = preview.kind === 'text' ? preview.content : '';
  const language = previewCodeLanguage(descriptor);
  const [tokens, setTokens] = useState<Tokens>(() => fallbackLines(content));
  const [copied, setCopied] = useState<'IDLE' | 'OK' | 'FAIL'>('IDLE');

  useEffect(() => {
    let cancelled = false;
    setTokens(fallbackLines(content));
    void import('./codeHighlight')
      .then((module) => {
        if (!cancelled) setTokens(module.highlightLines(content, language));
      })
      .catch(() => { /* 高亮失败退回纯文本，不影响阅读。 */ });
    return () => { cancelled = true; };
  }, [content, language]);

  const lines = useMemo(() => tokens.length > 0 ? tokens : fallbackLines(content), [content, tokens]);

  const copy = async () => {
    setCopied(await copyText(content) ? 'OK' : 'FAIL');
    window.setTimeout(() => setCopied('IDLE'), 1800);
  };

  if (content.trim() === '') return <div className={styles.state} role="status">这个文件没有可显示的内容。</div>;

  return <div className={styles.layout} data-wrap={wrap ? 'true' : 'false'}>
    <div className={styles.bar}>
      <span className={styles.language}>{language || 'code'}</span>
      <div className={styles.actions}>
        <button type="button" aria-pressed={wrap} onClick={() => onWrapChange?.(!wrap)}>
          <WrapText size={14} />{wrap ? '取消换行' : '自动换行'}
        </button>
        <button type="button" onClick={() => { void copy(); }}>
          {copied === 'OK' ? <Check size={14} /> : <Copy size={14} />}
          {copied === 'OK' ? '已复制' : copied === 'FAIL' ? '复制失败' : '复制'}
        </button>
      </div>
    </div>
    <div className={styles.scroll} role="region" aria-label="代码内容" tabIndex={0}>
      <ol className={styles.lines}>
        {lines.map((line, index) => <li key={index} className={styles.line}>
          <span className={styles.lineNo} aria-hidden="true">{index + 1}</span>
          <code className={styles.code}>
            {line.length === 0 ? ' ' : line.map((token, tokenIndex) =>
              <span key={tokenIndex} className={styles[token.type]}>{token.text}</span>)}
          </code>
        </li>)}
      </ol>
    </div>
  </div>;
}
