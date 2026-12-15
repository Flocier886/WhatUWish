import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Crosshair, MessageSquare, Quote, X } from 'lucide-react';
import type { ConversationSelectionAttachment } from './conversationSelectionContext';
import { formatCodeLineRange, sourceTitleFromPath, type CodeCommentAttachment } from './codeCommentContext';
import type { WebElementAttachment } from './webElementContext';
import styles from './PromptContextChips.module.css';

function excerpt(text: string, max = 80): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  return normalized.length > max ? `${normalized.slice(0, max)}…` : normalized;
}

function webElementTitle(element: WebElementAttachment): string {
  const name = element.accessibleName?.trim() || element.selector?.trim() || element.tagName;
  return `${element.tagName} · ${name}`;
}

/** T-20261215-221 D5：优先显示可读 pageTitle；缺失时不展示 about:srcdoc 等技术值。 */
function webElementPageLabel(element: WebElementAttachment): string {
  const title = element.pageTitle?.trim();
  if (title) return title;
  const url = element.pageUrl?.trim() || '';
  if (url && !/^about:/iu.test(url)) {
    return url.length > 80 ? `${url.slice(0, 80)}…` : url;
  }
  return '当前页面';
}

function webElementMeta(element: WebElementAttachment): string {
  const frame = element.sourceFrameLabel?.trim() || '主页面';
  return `${frame} · ${element.selector?.trim() || element.tagName}`;
}

/**
 * 输入框上下文 chips：对话选段 + 代码评论 + 网页元素共用同一容器与视觉语言。
 * 完整引文在 title 中；删除是独立原生按钮，键盘可达并归还焦点。
 */
export function PromptContextChips({
  selections = [],
  codeComments = [],
  webElements = [],
  onRemove,
  onRemoveCodeComment,
  onRemoveWebElement,
}: {
  selections?: readonly ConversationSelectionAttachment[];
  codeComments?: readonly CodeCommentAttachment[];
  webElements?: readonly WebElementAttachment[];
  onRemove?: (id: string) => void;
  onRemoveCodeComment?: (id: string) => void;
  onRemoveWebElement?: (id: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const [pendingFocusIndex, setPendingFocusIndex] = useState<number | null>(null);
  const [live, setLive] = useState({ id: 0, text: '' });
  const [detailId, setDetailId] = useState<string | null>(null);
  const detailTarget = detailId ? webElements.find((element) => element.id === detailId) : undefined;

  // W5-P2-2：等父层状态提交、DOM 更新后再归还焦点，避免读到已移除的按钮或落到 body。
  useLayoutEffect(() => {
    if (pendingFocusIndex === null) return;
    setPendingFocusIndex(null);
    const buttons = containerRef.current
      ? Array.from(containerRef.current.querySelectorAll<HTMLButtonElement>('[data-context-remove]'))
      : [];
    const next = buttons[pendingFocusIndex];
    if (next) next.focus();
    else document.getElementById('task-input')?.focus();
  }, [pendingFocusIndex, selections, codeComments, webElements]);

  // T-20261214-198：chip 详情打开时同步聚焦面板；元素被移除后自动收起。
  useLayoutEffect(() => {
    if (!detailId) return;
    if (detailTarget) detailRef.current?.focus();
  }, [detailId, detailTarget]);
  useEffect(() => {
    if (detailId && !webElements.some((element) => element.id === detailId)) setDetailId(null);
  }, [detailId, webElements]);

  const closeDetail = () => {
    setDetailId(null);
    document.getElementById('task-input')?.focus();
  };

  /**
   * T-20261215-221 D1：Radix Dialog 在 document capture（window capture 之后）监听 Escape。
   * 详情打开且焦点/事件在面板内时，必须在 window capture 接管，只关闭详情、不关闭检查器/URL，
   * 并把焦点归还输入框；详情关闭后不拦截，390/无检查器行为保持不变。
   */
  useEffect(() => {
    if (!detailTarget) return;
    const handleEscapeCapture = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      const panel = detailRef.current;
      const active = document.activeElement;
      const targetInside = panel !== null && event.target instanceof Node && panel.contains(event.target);
      const focusInside = panel !== null && active instanceof Node && panel.contains(active);
      if (!targetInside && !focusInside) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      setDetailId(null);
      document.getElementById('task-input')?.focus();
    };
    window.addEventListener('keydown', handleEscapeCapture, { capture: true });
    return () => window.removeEventListener('keydown', handleEscapeCapture, { capture: true });
  }, [detailTarget]);

  const removeDetailElement = (element: WebElementAttachment) => {
    const primary = webElementTitle(element);
    onRemoveWebElement?.(element.id);
    setDetailId(null);
    setLive((current) => ({ id: current.id + 1, text: `已移除网页元素：${primary}。` }));
    document.getElementById('task-input')?.focus();
  };

  const hasChips = selections.length > 0 || codeComments.length > 0 || webElements.length > 0;
  if (!hasChips && !live.text) return null;
  const contextTypeCount = Number(selections.length > 0)
    + Number(codeComments.length > 0)
    + Number(webElements.length > 0);
  const label = codeComments.length > 0 || contextTypeCount > 1
    ? '输入框上下文'
    : webElements.length > 0 ? '引用的网页元素' : '引用的对话片段';

  const removeCodeComment = (id: string, button: HTMLButtonElement) => {
    const container = containerRef.current;
    const buttons = container
      ? Array.from(container.querySelectorAll<HTMLButtonElement>('[data-context-remove]'))
      : [];
    const index = Math.max(0, buttons.indexOf(button));
    onRemoveCodeComment?.(id);
    setLive((current) => ({
      id: current.id + 1,
      text: '已从输入框移除代码评论，评论仍保留在代码中。',
    }));
    setPendingFocusIndex(index);
  };

  const removeWebElement = (id: string, button: HTMLButtonElement) => {
    const container = containerRef.current;
    const buttons = container
      ? Array.from(container.querySelectorAll<HTMLButtonElement>('[data-context-remove]'))
      : [];
    const index = Math.max(0, buttons.indexOf(button));
    if (detailId === id) setDetailId(null);
    onRemoveWebElement?.(id);
    setLive((current) => ({
      id: current.id + 1,
      text: '已从输入框移除网页元素。',
    }));
    setPendingFocusIndex(index);
  };

  return <>
    {hasChips && <div ref={containerRef} className={styles.chips} role="group" aria-label={label}>
    {selections.map((selection) => {
      const source = selection.sourceLabel ?? '对话引用';
      return <div className={styles.chip} key={selection.id} title={`${source}\n${selection.text}`}>
        <Quote className={styles.quote} size={13} aria-hidden="true" />
        <span className={styles.copy}>
          <strong className={styles.source}>{source}</strong>
          <small className={styles.excerpt}>{excerpt(selection.text)}</small>
        </span>
        {onRemove && <button type="button" className={styles.remove} data-context-remove
          aria-label={`移除引用：${excerpt(selection.text, 24)}`} title="移除引用"
          onClick={() => onRemove(selection.id)}>
          <X size={13} aria-hidden="true" />
        </button>}
      </div>;
    })}
    {codeComments.map((comment) => {
      const title = comment.sourceTitle?.trim() || sourceTitleFromPath(comment.sourcePath);
      const range = formatCodeLineRange(comment);
      return <div className={styles.chip} key={comment.id}
        title={`${comment.comment}\n\n选中的代码：\n${comment.selectedText}`}>
        <MessageSquare className={styles.quote} size={13} aria-hidden="true" />
        <span className={styles.copy}>
          <strong className={styles.source}>{title} · 第 {range} 行</strong>
          <small className={styles.excerpt}>{excerpt(comment.comment)}</small>
        </span>
        {onRemoveCodeComment && <button type="button" className={styles.remove} data-context-remove
          aria-label={`移除代码评论：${title} 第 ${range} 行`} title="移除代码评论"
          onClick={(event) => removeCodeComment(comment.id, event.currentTarget)}>
          <X size={13} aria-hidden="true" />
        </button>}
      </div>;
    })}
    {webElements.map((element) => {
      const primary = webElementTitle(element);
      return <div className={styles.chip} key={element.id}>
        <button type="button" className={styles.chipBody}
          title={`${webElementPageLabel(element)}\n${element.selector ?? element.tagName}\n${element.text ?? ''}`}
          onClick={() => setDetailId(element.id)}>
          <Crosshair className={styles.quote} size={13} aria-hidden="true" />
          <span className={styles.copy}>
            <strong className={styles.source}>{primary}</strong>
            <small className={styles.excerpt}>{webElementMeta(element)}</small>
          </span>
        </button>
        {onRemoveWebElement && <button type="button" className={styles.remove} data-context-remove
          aria-label={`移除网页元素：${primary}`} title="移除网页元素"
          onClick={(event) => removeWebElement(element.id, event.currentTarget)}>
          <X size={13} aria-hidden="true" />
        </button>}
      </div>;
    })}
    </div>}
    {/* 常驻 live region：从有 chip 的渲染开始就存在，移除时才改变文本，确保可播报。 */}
    <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
      <span key={live.id}>{live.text}</span>
    </p>
    {detailTarget && <div
      ref={detailRef}
      className={styles.detailPanel}
      role="region"
      aria-label="网页元素详情"
      tabIndex={-1}
      data-testid="web-element-chip-detail"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        closeDetail();
      }}
    >
      <header className={styles.detailHeader}>
        <strong className={styles.detailTitle}>{webElementTitle(detailTarget)}</strong>
        <button type="button" className={styles.detailClose} aria-label="关闭网页元素详情" title="关闭网页元素详情"
          onClick={closeDetail}>
          <X size={14} aria-hidden="true" />
        </button>
      </header>
      <p className={styles.detailMeta}>
        {`${detailTarget.sourceFrameLabel?.trim() || '主页面'} · ${webElementPageLabel(detailTarget)}`}
      </p>
      <dl className={styles.detailFields}>
        <div><dt>标签</dt><dd>{detailTarget.tagName}</dd></div>
        <div><dt>角色</dt><dd>{detailTarget.role?.trim() || '（无显式角色）'}</dd></div>
        <div><dt>选择器</dt><dd className={styles.detailMono}>{detailTarget.selector?.trim() || '（无选择器）'}</dd></div>
        <div><dt>页面</dt><dd>{webElementPageLabel(detailTarget)}</dd></div>
        <div><dt>框架</dt><dd>{detailTarget.sourceFrameLabel?.trim() || '主页面'}</dd></div>
      </dl>
      <div className={styles.detailText}>
        <span className={styles.detailTextLabel}>文本摘要：</span>
        {excerpt(detailTarget.text || '（无文本内容）', 220)}
      </div>
      {onRemoveWebElement && <div className={styles.detailActions}>
        <button type="button" className={styles.detailRemove} onClick={() => removeDetailElement(detailTarget)}>移除元素</button>
      </div>}
    </div>}
  </>;
}
