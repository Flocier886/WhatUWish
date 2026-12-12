import { Check, Copy, Download, WrapText } from 'lucide-react';
import { useMemo, useState } from 'react';
import { copyText } from '../clipboard';
import { formatByteSize, previewCodeLanguage } from '../preview/previewKindCatalog';
import { CodeContent } from './CodeContent';
import type { ArtifactRendererProps } from './MarkdownArtifactRenderer';
import styles from './CodeArtifactRenderer.module.css';

/** 与任务卡一致：≥256KB 关闭高亮，只保留纯文本 + 下载出口。 */
export const HIGHLIGHT_LIMIT_BYTES = 256 * 1024;

/** 行号 + 换行开关 + 复制 + 大小/截断提示；高亮按语言懒加载，不进首屏。 */
export function CodeArtifactRenderer({
  preview, descriptor, wrap = false, onWrapChange, onDownload, size,
}: ArtifactRendererProps) {
  const content = preview.kind === 'text' ? preview.content : '';
  const language = previewCodeLanguage(descriptor);
  const [copied, setCopied] = useState<'IDLE' | 'OK' | 'FAIL'>('IDLE');
  const contentBytes = useMemo(() => new TextEncoder().encode(content).length, [content]);
  const effectiveSize = size ?? contentBytes;
  const lineCount = useMemo(() => content.split('\n').length, [content]);
  const highlightEnabled = effectiveSize < HIGHLIGHT_LIMIT_BYTES;
  const truncated = size !== undefined && size > contentBytes;

  const copy = async () => {
    setCopied(await copyText(content) ? 'OK' : 'FAIL');
    window.setTimeout(() => setCopied('IDLE'), 1800);
  };

  if (content.trim() === '') return <div className={styles.state} role="status">这个文件没有可显示的内容。</div>;

  return <div className={styles.layout} data-testid="code-renderer">
    <div className={styles.bar}>
      <span className={styles.meta}>
        <span className={styles.language}>{language || 'code'}</span>
        <span>{lineCount} 行</span>
        <span>{formatByteSize(effectiveSize)}</span>
      </span>
      <div className={styles.actions}>
        <button type="button" aria-pressed={wrap} onClick={() => onWrapChange?.(!wrap)}>
          <WrapText size={14} />{wrap ? '取消换行' : '自动换行'}
        </button>
        <button type="button" onClick={() => { void copy(); }}>
          {copied === 'OK' ? <Check size={14} /> : <Copy size={14} />}
          {copied === 'OK' ? '已复制' : copied === 'FAIL' ? '复制失败' : '复制'}
        </button>
        {!highlightEnabled && onDownload && <button type="button" onClick={onDownload}><Download size={14} />下载文件</button>}
      </div>
    </div>
    {!highlightEnabled && <p className={styles.notice} role="status">
      文件较大（{formatByteSize(effectiveSize)}），已关闭语法高亮；可换行阅读或下载完整文件。
    </p>}
    {truncated && <p className={styles.notice} role="status">
      预览已截断：完整文件 {formatByteSize(size)}，当前仅显示前 {formatByteSize(contentBytes)}；请下载后查看剩余内容。
    </p>}
    <CodeContent content={content} language={language} wrap={wrap} highlight={highlightEnabled} ariaLabel="代码内容" />
  </div>;
}
