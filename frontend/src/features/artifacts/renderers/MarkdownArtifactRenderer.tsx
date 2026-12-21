import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { SafeMarkdown } from '@/components/shared/SafeMarkdown';
import styles from './MarkdownArtifactRenderer.module.css';
import type { ArtifactPreviewDescriptorWithParams } from '../preview/previewKindCatalog';
import type { ArtifactPreviewValue } from '../useArtifactPreview';

export interface ArtifactRendererProps {
  preview: ArtifactPreviewValue;
  scrollRootRef: RefObject<HTMLDivElement | null>;
  onDownload?: () => void;
  /** T-134：受控 preview 描述符，供 code 语言等参数读取；renderer 仍按 kind 解析。 */
  descriptor?: ArtifactPreviewDescriptorWithParams;
  /** 图片/SVG 的缩放（1 = 100%）。 */
  zoom?: number;
  /** 图片/SVG 适应容器宽度。 */
  fitWidth?: boolean;
  /** JSON 展开路径（受控，由工作区按 tab 保存）。 */
  expandedPaths?: readonly string[];
  onTogglePath?: (path: string) => void;
  /** T-20261216-267：JSON 全部展开/折叠后的完整展开集合（受控持久化）。 */
  onExpandedPathsChange?: (paths: string[]) => void;
  /** T-20261216-267：renderer 内反馈（复制 JSON 等）上报查看器统一 role=status 状态行。 */
  onStatus?: (message: string) => void;
  /** T-20261216-267：宿主查看器工具栏上下文插槽；PDF/PPTX 通过 portal 注入专属控件。 */
  toolbarSlot?: HTMLElement | null;
  /** 代码换行开关。 */
  wrap?: boolean;
  onWrapChange?: (wrap: boolean) => void;
  /** 媒体/渲染失败后的重试（重新拉取受控 blob）。 */
  onRetry?: () => void;
  /** 可访问名称/alt 使用真实文件名，不用固定文案。 */
  fileName?: string;
  /** T-20261214-185：产物相对路径；代码查看器用作评论协议 File: 与注释锚定。 */
  relativePath?: string;
  /** 账本文件大小；用于大文件阈值与截断提示，不参与正文读取。 */
  size?: number;
}

interface HeadingEntry {
  id: string;
  label: string;
  level: number;
  element: HTMLHeadingElement;
}

function decodeFragment(fragment: string): string {
  try { return decodeURIComponent(fragment); } catch { return fragment; }
}

function scrollHeading(root: HTMLDivElement, heading: HTMLHeadingElement): void {
  const top = heading.offsetTop - 18;
  const behavior = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  if (typeof root.scrollTo === 'function') root.scrollTo({ top, behavior });
  else root.scrollTop = top;
}

export function MarkdownArtifactRenderer({ preview, scrollRootRef }: ArtifactRendererProps) {
  const content = preview.kind === 'text' ? preview.content : '';
  const documentRef = useRef<HTMLDivElement>(null);
  const [headings, setHeadings] = useState<HeadingEntry[]>([]);
  const [activeId, setActiveId] = useState<string>();
  const [mobileTocOpen, setMobileTocOpen] = useState(false);

  useLayoutEffect(() => {
    const entries = Array.from(documentRef.current?.querySelectorAll<HTMLHeadingElement>('h1[id], h2[id], h3[id]') ?? []).map((element) => ({
      id: element.id,
      label: element.textContent?.trim() || element.id,
      level: Number(element.tagName.slice(1)),
      element,
    }));
    setHeadings(entries);
    setActiveId(entries[0]?.id);
  }, [content]);

  useEffect(() => {
    const root = scrollRootRef.current;
    if (!root || headings.length === 0 || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting).sort((left, right) => left.boundingClientRect.top - right.boundingClientRect.top)[0];
      if (visible?.target.id) setActiveId(visible.target.id);
    }, { root, rootMargin: '-12% 0px -72% 0px', threshold: [0, 1] });
    headings.forEach(({ element }) => observer.observe(element));
    return () => observer.disconnect();
  }, [headings, scrollRootRef]);

  const navigate = (fragment: string) => {
    const id = decodeFragment(fragment);
    const target = headings.find((heading) => heading.id === id)?.element
      ?? Array.from(documentRef.current?.querySelectorAll<HTMLElement>('[id]') ?? []).find((element) => element.id === id);
    const root = scrollRootRef.current;
    if (!root || !target) return;
    scrollHeading(root, target as HTMLHeadingElement);
    setActiveId(id);
  };

  return <div className={styles.layout}>
    {headings.length >= 3 && <aside className={styles.toc}>
      <button type="button" className={styles.tocToggle} aria-expanded={mobileTocOpen} onClick={() => setMobileTocOpen((current) => !current)}>
        {mobileTocOpen ? '收起文档目录' : '打开文档目录'}
      </button>
      <nav className={`${styles.tocNav} ${mobileTocOpen ? styles.tocNavOpen : ''}`} aria-label="文档目录">
        {headings.map((heading) => <button
          type="button"
          key={heading.id}
          className={`${styles.tocItem} ${activeId === heading.id ? styles.tocItemActive : ''}`}
          aria-current={activeId === heading.id ? 'location' : undefined}
          style={{ paddingLeft: `${10 + (heading.level - 1) * 12}px` }}
          onClick={() => navigate(heading.id)}
        >{heading.label}</button>)}
      </nav>
    </aside>}
    <div ref={documentRef} className={styles.document}>
      <SafeMarkdown content={content} variant="document" onFragmentNavigate={navigate} />
    </div>
  </div>;
}
