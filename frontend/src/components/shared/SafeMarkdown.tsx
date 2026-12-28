import { Check, Copy, ImageOff, WrapText } from 'lucide-react';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import rehypeSlug from 'rehype-slug';
import remarkCjkFriendly from 'remark-cjk-friendly/parseOnly';
import remarkGfm from 'remark-gfm';
import { copyText } from '@/features/artifacts/clipboard';
import { CodeContent } from '@/features/artifacts/renderers/CodeContent';
import { MarkdownSelectionMenu } from '@/features/prompt-contexts/MarkdownSelectionMenu';
import styles from './SafeMarkdown.module.css';

export type SafeMarkdownVariant = 'compact' | 'answer' | 'answerFinal' | 'document';

export interface SafeMarkdownSelectionResult {
  ok: boolean;
  message?: string;
  duplicate?: boolean;
}

interface SafeMarkdownProps {
  content: string;
  variant?: SafeMarkdownVariant;
  onFragmentNavigate?: (fragment: string) => void;
  /** T-20261214-181：助手回答内选段菜单的“引用到输入框”；不传则不挂菜单。 */
  onQuoteSelection?: (text: string) => SafeMarkdownSelectionResult | void;
}

function textContent(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textContent).join('');
  if (node && typeof node === 'object' && 'props' in node) return textContent((node as { props: { children?: ReactNode } }).props.children);
  return '';
}

function classNameOf(node: ReactNode): string | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = classNameOf(child);
      if (found) return found;
    }
    return undefined;
  }
  if (node && typeof node === 'object' && 'props' in node) {
    return (node as { props: { className?: string } }).props.className;
  }
  return undefined;
}

function markdownCodeLanguage(children: ReactNode): string {
  const match = /(?:^|\s)language-([\w-]+)/u.exec(classNameOf(children) ?? '');
  return match?.[1]?.toLowerCase() ?? '';
}

/** fenced code 与 CodeRenderer 共用行模型、懒加载高亮、复制与换行。 */
function MarkdownCodeBlock({ children }: { children?: ReactNode }) {
  const content = textContent(children).replace(/\n$/, '');
  const language = markdownCodeLanguage(children);
  const [wrap, setWrap] = useState(false);
  const [copied, setCopied] = useState<'IDLE' | 'OK' | 'FAIL'>('IDLE');
  useEffect(() => {
    if (copied === 'IDLE') return;
    const timeout = window.setTimeout(() => setCopied('IDLE'), 1600);
    return () => window.clearTimeout(timeout);
  }, [copied]);
  const copy = async () => {
    setCopied(await copyText(content) ? 'OK' : 'FAIL');
  };
  return <div className={styles.codeBlock}>
    <div className={styles.codeToolbar}>
      <span className={styles.codeLanguage}>{language || 'code'}</span>
      <div className={styles.codeActions}>
        <button type="button" aria-pressed={wrap} aria-label={wrap ? '取消自动换行' : '自动换行'}
          onClick={() => setWrap((value) => !value)}><WrapText size={14} aria-hidden="true" /></button>
        <button type="button" aria-label={copied === 'OK' ? '代码已复制' : '复制代码'}
          title={copied === 'OK' ? '代码已复制' : '复制代码'} onClick={() => { void copy(); }}>
          {copied === 'OK' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        </button>
      </div>
    </div>
    <CodeContent content={content} language={language} wrap={wrap} showLineNumbers={false} ariaLabel="代码块" />
  </div>;
}

function markdownComponents(variant: SafeMarkdownVariant, onFragmentNavigate?: (fragment: string) => void): Components {
  // T-08b：终答与过程段落都使用完整 Markdown 版式；代码块与宽表格不得只存在于 document。
  const fullTypography = variant !== 'compact';
  const tableLabels = new WeakMap<object, string>();
  let tableCount = 0;
  return {
    a: ({ href, children, ...props }) => {
      const fragment = href?.startsWith('#') ? href.slice(1) : undefined;
      const external = Boolean(href && /^https?:\/\//i.test(href));
      const handleClick = fragment && onFragmentNavigate
        ? (event: MouseEvent<HTMLAnchorElement>) => { event.preventDefault(); onFragmentNavigate(fragment); }
        : undefined;
      return <a {...props} href={href} onClick={handleClick} target={external ? '_blank' : undefined} rel={external ? 'noopener noreferrer' : undefined}>{children}</a>;
    },
    img: ({ src, alt }) => <span className={styles.blockedImage} role="note">
      <ImageOff size={16} aria-hidden="true" />
      <span>远程图片未自动加载{alt ? `：${alt}` : ''}</span>
      {src && /^https?:\/\//i.test(src) ? <a href={src} target="_blank" rel="noopener noreferrer">查看图片地址</a> : null}
    </span>,
    // GFM 任务列表的 disabled checkbox 没有原生 label，读屏会丢任务状态；
    // 只接管 checkbox，其余 input（sanitize 后通常不存在）不渲染。
    // 不展开 rest，避免把 react-markdown 的 node 透传到 DOM。
    input: ({ type, checked }) => {
      if (type !== 'checkbox') return null;
      const done = Boolean(checked);
      return <input type="checkbox" checked={done} disabled readOnly aria-label={done ? '已完成任务' : '未完成任务'} />;
    },
    ...(fullTypography ? {
      pre: MarkdownCodeBlock,
      table: ({ children, node, ...props }) => {
        const key = node && typeof node === 'object' ? node : undefined;
        let label = key ? tableLabels.get(key) : undefined;
        if (!label) {
          tableCount += 1;
          label = `可横向滚动的表格 ${tableCount}`;
          if (key) tableLabels.set(key, label);
        }
        return <div className={styles.tableScroll} role="region" aria-label={label} tabIndex={0}>
          <table {...props}>{children}</table>
        </div>;
      },
    } satisfies Components : {}),
  };
}

export function SafeMarkdown({ content, variant = 'answer', onFragmentNavigate, onQuoteSelection }: SafeMarkdownProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  return <div ref={rootRef} className={`${styles.root} ${styles[variant]}`}>
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkCjkFriendly]}
      rehypePlugins={[rehypeSanitize, rehypeSlug]}
      components={markdownComponents(variant, onFragmentNavigate)}
      urlTransform={defaultUrlTransform}
    >
      {content}
    </ReactMarkdown>
    {onQuoteSelection && <MarkdownSelectionMenu rootRef={rootRef} onQuote={onQuoteSelection} />}
  </div>;
}
