import { Check, Copy, Download, MessageSquare, WrapText, X } from 'lucide-react';
import {
  useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode,
} from 'react';
import { copyText } from '../clipboard';
import { formatByteSize, previewCodeLanguage } from '../preview/previewKindCatalog';
import { CodeContent, type CodeLineRange } from './CodeContent';
import type { ArtifactRendererProps } from './MarkdownArtifactRenderer';
import {
  formatCodeLineRange, sourceTitleFromPath, type CodeCommentAttachment,
} from '@/features/prompt-contexts/codeCommentContext';
import { useCodeCommentWorkspace } from '@/features/prompt-contexts/codeCommentBridge';
import styles from './CodeArtifactRenderer.module.css';

/** 与任务卡一致：≥256KB 关闭高亮/行评论，只保留纯文本 + 下载出口。 */
export const HIGHLIGHT_LIMIT_BYTES = 256 * 1024;

const QUOTE_MAX_LINES = 6;
const COMMENT_COLLAPSE_CHARS = 180;
const COMMENT_COLLAPSE_LINES = 6;

interface DraftState {
  mode: 'new' | 'edit';
  commentId?: string;
  range: CodeLineRange;
  selectedText: string;
  text: string;
}

type FocusTarget = 'add' | 'region' | `edit:${string}` | `delete:${string}`;

/** 行号 + 换行开关 + 复制 + 大小/截断提示；高亮按语言懒加载，不进首屏。 */
export function CodeArtifactRenderer({
  preview, descriptor, wrap = false, onWrapChange, onDownload, size, fileName, relativePath,
}: ArtifactRendererProps) {
  const content = preview.kind === 'text' ? preview.content : '';
  const language = previewCodeLanguage(descriptor);
  const workspace = useCodeCommentWorkspace();
  const [copied, setCopied] = useState<'IDLE' | 'OK' | 'FAIL'>('IDLE');
  const [selection, setSelection] = useState<CodeLineRange | null>(null);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [draftError, setDraftError] = useState<string>();
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [live, setLive] = useState<{ id: number; text: string }>({ id: 0, text: '' });
  /** W5-P2-1 / W5-r2：拖动期间冻结拖动前的动作条锚点，避免动作条显隐改变后续行几何位置。 */
  const [draggingSelection, setDraggingSelection] = useState(false);
  const [dragActionRange, setDragActionRange] = useState<CodeLineRange | null>(null);
  const layoutRef = useRef<HTMLDivElement>(null);
  const regionRef = useRef<HTMLDivElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const draftTextareaRef = useRef<HTMLTextAreaElement>(null);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  const pendingFocusRef = useRef<FocusTarget | null>(null);
  const handleEscapeRef = useRef<() => void>(() => {});
  const helpId = useId();
  const draftTitleId = useId();
  const draftTextareaId = useId();

  const contentBytes = useMemo(() => new TextEncoder().encode(content).length, [content]);
  const effectiveSize = size ?? contentBytes;
  const lineCount = useMemo(() => content.split('\n').length, [content]);
  const lineTexts = useMemo(() => content.split('\n'), [content]);
  const highlightEnabled = effectiveSize < HIGHLIGHT_LIMIT_BYTES;
  const truncated = size !== undefined && size > contentBytes;

  const sourcePath = relativePath?.trim() ?? '';
  const sourceTitle = fileName?.trim() || (sourcePath ? sourceTitleFromPath(sourcePath) : '');
  const kindEligible = !descriptor || descriptor.kind === 'code' || descriptor.kind === 'text';
  const canComment = Boolean(
    kindEligible && preview.kind === 'text' && content.trim() !== ''
    && highlightEnabled && sourcePath && workspace && sourceTitle,
  );
  const visibleComments = useMemo(() => {
    if (!workspace || !sourcePath) return [];
    return workspace.comments
      .filter((comment) => comment.sourcePath === sourcePath)
      .slice()
      .sort((left, right) => left.endLine - right.endLine
        || left.startLine - right.startLine
        || left.id.localeCompare(right.id));
  }, [sourcePath, workspace]);

  const announce = (text: string) => setLive((current) => ({ id: current.id + 1, text }));

  const draftFocusKey = draft
    ? `${draft.mode}:${draft.commentId ?? 'new'}:${draft.range.startLine}-${draft.range.endLine}`
    : '';

  useLayoutEffect(() => {
    if (!draftFocusKey) return;
    draftTextareaRef.current?.focus();
  }, [draftFocusKey]);

  useEffect(() => {
    if (deleteConfirmId) cancelDeleteRef.current?.focus();
  }, [deleteConfirmId]);

  /**
   * W5-P1-1：Radix Dialog 在 document 的 capture 阶段监听 Escape，查看器根节点的
   * React capture 处理晚于它，拦不住关闭。window capture 一定先于 document capture，
   * 因此仅在有本地层（草稿/删除确认/行选择）且焦点或事件目标在查看器内时接管 Esc：
   * 阻止宿主关闭检查器，再执行本地取消。
   */
  useLayoutEffect(() => {
    if (!draft && !deleteConfirmId && !selection) return;
    const viewerRoot = layoutRef.current;
    if (!viewerRoot) return;
    const handleEscapeCapture = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const targetInside = event.target instanceof Node && viewerRoot.contains(event.target);
      const focus = document.activeElement;
      const focusInside = focus instanceof Node && viewerRoot.contains(focus);
      if (!targetInside && !focusInside) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      handleEscapeRef.current();
    };
    window.addEventListener('keydown', handleEscapeCapture, { capture: true });
    return () => window.removeEventListener('keydown', handleEscapeCapture, { capture: true });
  }, [draft, deleteConfirmId, selection]);

  useLayoutEffect(() => {
    const target = pendingFocusRef.current;
    if (!target) return;
    pendingFocusRef.current = null;
    if (target === 'add') {
      (addButtonRef.current ?? regionRef.current)?.focus();
      return;
    }
    if (target === 'region') {
      regionRef.current?.focus();
      return;
    }
    if (target.startsWith('edit:')) {
      const element = document.getElementById(`edit-comment-${target.slice(5)}`);
      (element ?? regionRef.current)?.focus();
      return;
    }
    if (target.startsWith('delete:')) {
      const element = document.getElementById(`delete-comment-${target.slice(7)}`);
      (element ?? regionRef.current)?.focus();
    }
  }, [draft, selection, deleteConfirmId, visibleComments]);

  const copy = async () => {
    setCopied(await copyText(content) ? 'OK' : 'FAIL');
    window.setTimeout(() => setCopied('IDLE'), 1800);
  };

  if (content.trim() === '') {
    return <div className={styles.state} role="status">
      <p>这个文件没有可显示的内容。</p>
      <p>换一个文件，或重新运行生成内容。</p>
    </div>;
  }

  const handleSelectLines = (range: CodeLineRange) => {
    setDeleteConfirmId(null);
    setSelection(range);
    const count = range.endLine - range.startLine + 1;
    announce(`已选择第 ${formatCodeLineRange(range)} 行，共 ${count} 行。按 Enter 添加评论。`);
  };

  const handleDraggingChange = (dragging: boolean) => {
    if (dragging) {
      // 冻结按下瞬间的动作条范围；拖动期间即使选区变化也按旧锚点渲染，保持行位置稳定。
      setDragActionRange(selection ? { ...selection } : null);
      setDraggingSelection(true);
      return;
    }
    setDraggingSelection(false);
    setDragActionRange(null);
  };

  const openNewDraft = () => {
    if (!canComment || !selection || draft) return;
    const start = Math.max(1, Math.min(selection.startLine, selection.endLine));
    const end = Math.max(start, Math.max(selection.startLine, selection.endLine));
    const selectedText = lineTexts.slice(start - 1, end).join('\n').trim();
    setDraft({ mode: 'new', range: { startLine: start, endLine: end }, selectedText, text: '' });
    setDraftError(undefined);
    setDeleteConfirmId(null);
  };

  const openEditDraft = (comment: CodeCommentAttachment) => {
    setDraft({
      mode: 'edit',
      commentId: comment.id,
      range: { startLine: comment.startLine, endLine: comment.endLine },
      selectedText: comment.selectedText,
      text: comment.comment,
    });
    setDraftError(undefined);
    setDeleteConfirmId(null);
  };

  const cancelDraft = () => {
    if (!draft) return;
    const closing = draft;
    setDraft(null);
    setDraftError(undefined);
    pendingFocusRef.current = closing.mode === 'edit' && closing.commentId
      ? `edit:${closing.commentId}`
      : 'add';
  };

  const submitDraft = () => {
    if (!draft) return;
    const text = draft.text.trim();
    if (!text) {
      announce('请先写下评论。');
      return;
    }
    if (draft.mode === 'new') {
      if (!workspace) return;
      const result = workspace.addComment({
        sourcePath,
        sourceTitle,
        startLine: draft.range.startLine,
        endLine: draft.range.endLine,
        selectedText: draft.selectedText,
        comment: draft.text,
      });
      if (!result.ok) {
        setDraftError(result.message ?? '添加评论失败，请重试。');
        return;
      }
      const label = formatCodeLineRange(draft.range);
      setDraft(null);
      setDraftError(undefined);
      setSelection(null);
      pendingFocusRef.current = 'region';
      announce(result.message
        ? `评论已保存到代码区，但未加入输入框：${result.message}`
        : `已添加代码评论：${sourceTitle} 第 ${label} 行。`);
      return;
    }
    if (!workspace || !draft.commentId) return;
    const commentId = draft.commentId;
    const result = workspace.updateComment(commentId, draft.text);
    if (!result.ok) {
      setDraftError(result.message ?? '保存评论失败，请重试。');
      return;
    }
    const label = formatCodeLineRange(draft.range);
    setDraft(null);
    setDraftError(undefined);
    pendingFocusRef.current = `edit:${commentId}`;
    announce(`已保存第 ${label} 行的评论修改。`);
  };

  const handleDraftKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancelDraft();
      return;
    }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      submitDraft();
    }
  };

  const handleEscape = () => {
    if (deleteConfirmId) {
      const id = deleteConfirmId;
      setDeleteConfirmId(null);
      pendingFocusRef.current = `delete:${id}`;
      return;
    }
    if (draft) {
      cancelDraft();
      return;
    }
    if (selection) {
      setSelection(null);
      // T-20261214-186 P3：清选择后覆盖上一条“已选择第 N 行…”播报，避免 live region 残留旧状态。
      announce('已清除行选择。');
    }
  };
  handleEscapeRef.current = handleEscape;

  const handleLayoutKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    handleEscape();
  };

  const cancelDelete = (id: string) => {
    setDeleteConfirmId(null);
    pendingFocusRef.current = `delete:${id}`;
  };

  const confirmDelete = (comment: CodeCommentAttachment) => {
    const index = visibleComments.findIndex((item) => item.id === comment.id);
    const fallback = visibleComments[index + 1] ?? visibleComments[index - 1];
    workspace?.removeComment(comment.id);
    setDeleteConfirmId(null);
    setExpandedIds((current) => {
      if (!current.has(comment.id)) return current;
      const next = new Set(current);
      next.delete(comment.id);
      return next;
    });
    pendingFocusRef.current = fallback ? `edit:${fallback.id}` : 'region';
    announce(`已删除第 ${formatCodeLineRange(comment)} 行的评论，并移除输入框中的引用。`);
  };

  const addToComposer = (comment: CodeCommentAttachment) => {
    if (!workspace) return;
    const result = workspace.setInComposer(comment.id, true);
    if (!result.ok) {
      announce(result.message ?? '无法加入输入框。');
      return;
    }
    announce(`已加入输入框：${sourceTitle} 第 ${formatCodeLineRange(comment)} 行。`);
  };

  const toggleExpanded = (id: string) => {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const focusCommentCard = (id: string) => {
    const element = document.getElementById(`code-comment-${id}`);
    if (!element) return;
    if (typeof element.scrollIntoView === 'function') {
      element.scrollIntoView({
        block: 'center',
        behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      });
    }
    element.focus({ preventScroll: true });
  };

  const startDelete = (event: ReactMouseEvent<HTMLButtonElement>, id: string) => {
    event.currentTarget.focus();
    setDeleteConfirmId(id);
  };

  const renderDraft = (current: DraftState): ReactNode => {
    const quoteLines = current.selectedText.split('\n');
    const shownLines = quoteLines.slice(0, QUOTE_MAX_LINES);
    const remaining = quoteLines.length - shownLines.length;
    const isEdit = current.mode === 'edit';
    const label = formatCodeLineRange(current.range);
    return <div className={styles.draft} role="group" aria-labelledby={draftTitleId}>
      <div className={styles.cardHeader}>
        <strong id={draftTitleId} className={styles.cardTitle}>
          {isEdit ? '编辑评论' : '新评论'} · 第 {label} 行
        </strong>
        <button type="button" className={styles.iconButton} aria-label="取消评论草稿" title="取消"
          onClick={cancelDraft}><X size={14} aria-hidden="true" /></button>
      </div>
      <div className={styles.quoteBlock}>
        <pre className={styles.quote}>{shownLines.join('\n')}</pre>
        {remaining > 0 && <p className={styles.moreLines}>还有 {remaining} 行</p>}
      </div>
      <label className="sr-only" htmlFor={draftTextareaId}>评论内容</label>
      <textarea ref={draftTextareaRef} id={draftTextareaId} className={styles.draftInput}
        placeholder="写下这里要怎么改" value={current.text}
        aria-keyshortcuts="Control+Enter Meta+Enter"
        onChange={(event) => { setDraft({ ...current, text: event.target.value }); setDraftError(undefined); }}
        onKeyDown={handleDraftKeyDown} />
      <p className={styles.hint}>Ctrl/⌘ + Enter 提交 · Esc 取消</p>
      {draftError && <p className={styles.draftError} role="alert">{draftError}</p>}
      <div className={styles.cardActions}>
        <button type="button" className={styles.secondaryButton} onClick={cancelDraft}>取消</button>
        <button type="button" className={styles.primaryButton} disabled={!current.text.trim()}
          onClick={submitDraft}>{isEdit ? '保存修改' : '提交评论'}</button>
      </div>
    </div>;
  };

  const renderComment = (comment: CodeCommentAttachment): ReactNode => {
    const label = formatCodeLineRange(comment);
    const isEditing = draft?.mode === 'edit' && draft.commentId === comment.id;
    if (isEditing) return null;
    const expanded = expandedIds.has(comment.id);
    const isLong = comment.comment.length > COMMENT_COLLAPSE_CHARS
      || comment.comment.split('\n').length > COMMENT_COLLAPSE_LINES;
    const confirming = deleteConfirmId === comment.id;
    return <section key={comment.id} id={`code-comment-${comment.id}`} className={styles.annotation}
      role="group" aria-label={`代码评论，第 ${label} 行`} tabIndex={-1}>
      <div className={styles.cardHeader}>
        <span className={styles.range}>第 {label} 行</span>
        <div className={styles.cardActions}>
          {comment.inComposer === false && <button type="button" className={styles.textButton}
            onClick={() => addToComposer(comment)}>加入输入框</button>}
          <button type="button" id={`edit-comment-${comment.id}`} className={styles.textButton}
            onClick={() => openEditDraft(comment)}>编辑</button>
          <button type="button" id={`delete-comment-${comment.id}`} className={styles.textButton}
            onClick={(event) => startDelete(event, comment.id)}>删除</button>
        </div>
      </div>
      <p className={`${styles.commentBody} ${isLong && !expanded ? styles.commentCollapsed : ''}`}>
        {comment.comment}
      </p>
      {isLong && <button type="button" className={styles.textButton}
        onClick={() => toggleExpanded(comment.id)}>{expanded ? '收起' : '展开全文'}</button>}
      {confirming && <div className={styles.confirm} role="alert"
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          cancelDelete(comment.id);
        }}>
        <p>删除这条评论？输入框中的引用会一起移除。</p>
        <div className={styles.cardActions}>
          <button ref={cancelDeleteRef} type="button" className={styles.secondaryButton}
            onClick={() => cancelDelete(comment.id)}>取消</button>
          <button type="button" className={styles.dangerButton}
            onClick={() => confirmDelete(comment)}>删除</button>
        </div>
      </div>}
    </section>;
  };

  const renderAfterLine = (lineNumber: number): ReactNode => {
    const nodes: ReactNode[] = [];
    const actionRange = draggingSelection ? dragActionRange : selection;
    if (canComment && actionRange && !draft && actionRange.endLine === lineNumber) {
      nodes.push(<div key="add-action" className={styles.inlineAction}>
        <button ref={addButtonRef} id="addComment" type="button" className={styles.primaryButton}
          aria-label={`添加评论，第 ${formatCodeLineRange(actionRange)} 行`} onClick={openNewDraft}>
          <MessageSquare size={13} aria-hidden="true" />添加评论
        </button>
      </div>);
    }
    if (draft && draft.range.endLine === lineNumber) {
      nodes.push(<div key="draft" className={styles.inlineCard}>{renderDraft(draft)}</div>);
    }
    for (const comment of visibleComments) {
      if (comment.endLine !== lineNumber) continue;
      nodes.push(<div key={comment.id} className={styles.inlineCard}>{renderComment(comment)}</div>);
    }
    return nodes.length > 0 ? nodes : null;
  };

  const missingPathNotice = kindEligible && preview.kind === 'text' && highlightEnabled
    && content.trim() !== '' && !sourcePath;
  const missingWorkspaceNotice = kindEligible && preview.kind === 'text' && highlightEnabled
    && content.trim() !== '' && Boolean(sourcePath) && !workspace;

  return <div ref={layoutRef} className={styles.layout} data-testid="code-renderer" onKeyDown={handleLayoutKeyDown}>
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
      文件较大（{formatByteSize(effectiveSize)}），已关闭行评论与语法高亮。可下载后查看完整文件。
    </p>}
    {missingPathNotice && <p className={styles.notice} role="status">
      这个文件没有源路径，无法添加代码评论。
    </p>}
    {missingWorkspaceNotice && <p className={styles.notice} role="status" data-testid="code-comment-workspace-notice">
      代码行评论需在带输入框的会话产物查看器中打开；请从对应会话打开此产物。
    </p>}
    {truncated && <p className={styles.notice} role="status">
      预览已截断：完整文件 {formatByteSize(size)}，当前仅显示前 {formatByteSize(contentBytes)}；请下载后查看剩余内容。
    </p>}
    {canComment && <p id={helpId} className="sr-only">
      使用上下方向键选择行，Shift 加方向键扩展选择；按 Enter 添加评论，按 Esc 清除选择。
    </p>}
    <CodeContent
      content={content}
      language={language}
      wrap={wrap}
      highlight={highlightEnabled}
      ariaLabel="代码内容"
      ariaDescribedBy={canComment ? helpId : undefined}
      rootRef={regionRef}
      interactive={canComment}
      selectedLines={selection}
      commentedRanges={visibleComments}
      commentMarkers={visibleComments}
      onSelectLines={handleSelectLines}
      onOpenDraft={openNewDraft}
      onEscape={handleEscape}
      onDraggingChange={handleDraggingChange}
      onCommentMarkerClick={focusCommentCard}
      renderAfterLine={canComment ? renderAfterLine : undefined}
    />
    <p className="sr-only" aria-live="polite" aria-atomic="true"><span key={live.id}>{live.text}</span></p>
  </div>;
}
