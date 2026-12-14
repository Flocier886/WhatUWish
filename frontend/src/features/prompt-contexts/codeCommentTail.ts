/**
 * T-20261214-185：代码行评论尾块的低层解析/类型模块。
 *
 * 刻意不依赖 conversationSelectionContext：conversationSelectionContext 的
 * `visibleRunTask` 需要同时剥除 `userselect` 与 `Code comments` 两类尾块，
 * 而 codeCommentContext 又依赖 conversationSelectionContext 组装完整协议；
 * 把纯解析下沉到这里可避免循环依赖。
 */

export const CODE_COMMENT_BLOCK_TITLE = '# Code comments:';

export interface CodeCommentRange {
  startLine: number;
  endLine: number;
}

export interface CodeCommentPayload extends CodeCommentRange {
  sourcePath: string;
  sourceTitle?: string;
  selectedText: string;
  comment: string;
}

export interface CodeCommentAttachment extends CodeCommentPayload {
  id: string;
  sourceTitle: string;
  /** UI-only：是否在输入框 chips 中；不进入序列化尾块。 */
  inComposer?: boolean;
}

export interface ParsedCodeCommentPrompt {
  visibleContent: string;
  codeCommentAttachments: CodeCommentAttachment[];
}

export function sourceTitleFromPath(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** 行范围展示文案：单行“12”，区间“12–15”。 */
export function formatCodeLineRange(range: CodeCommentRange): string {
  return range.startLine === range.endLine
    ? String(range.startLine)
    : `${range.startLine}–${range.endLine}`;
}

/** 评论协议去重键（含评论正文）；用于输入框恢复时的精确匹配。 */
export function codeCommentKey(comment: Pick<CodeCommentPayload, 'sourcePath' | 'startLine' | 'endLine' | 'selectedText' | 'comment'>): string {
  return [
    comment.sourcePath,
    comment.startLine,
    comment.endLine,
    comment.comment.trim(),
    comment.selectedText.trim(),
  ].join('\u0000');
}

/**
 * 评论锚点键（不含评论正文）：同一文件/行范围/选中原文视为同一评论位置，
 * 用于从会话历史 Run 恢复注释时让最新 Run 的评论文本收敛旧版本。
 */
export function codeCommentAnchorKey(comment: Pick<CodeCommentPayload, 'sourcePath' | 'startLine' | 'endLine' | 'selectedText'>): string {
  return [
    comment.sourcePath,
    comment.startLine,
    comment.endLine,
    comment.selectedText.trim(),
  ].join('\u0000');
}

function parseLineRange(value: string): CodeCommentRange | null {
  const normalized = value.trim().replace(/^L/i, '');
  const match = /^(\d+)(?:\s*-\s*L?(\d+))?$/.exec(normalized);
  if (!match) return null;
  const startLine = Number(match[1]);
  const endLine = Number(match[2] ?? match[1]);
  if (!Number.isFinite(startLine) || !Number.isFinite(endLine) || startLine < 1 || endLine < startLine) {
    return null;
  }
  return { startLine, endLine };
}

function parseCodeCommentItem(rawItem: string, index: number): CodeCommentAttachment | null {
  const fileMatch = /^File:\s*(.+)$/m.exec(rawItem);
  const sideMatch = /^Side:\s*(.+)$/m.exec(rawItem);
  const linesMatch = /^Lines:\s*(.+)$/m.exec(rawItem);
  const selectedTextMatch =
    /Selected text:\s*\n```(?:[^\n`]*)?\n([\s\S]*?)\n```\s*\nComment:\s*\n?([\s\S]*)$/m.exec(rawItem);
  if (!fileMatch || !linesMatch || !selectedTextMatch) return null;
  if (sideMatch && sideMatch[1].trim() !== 'R') return null;

  const filePath = fileMatch[1].trim();
  const lines = linesMatch[1].trim();
  const selectedText = selectedTextMatch[1];
  const rawComment = selectedTextMatch[2];
  if (!filePath || !lines || selectedText === undefined || rawComment === undefined) return null;

  const range = parseLineRange(lines);
  if (!range) return null;

  return {
    id: `parsed-code-comment-${index + 1}-${range.startLine}-${range.endLine}`,
    sourcePath: filePath,
    sourceTitle: sourceTitleFromPath(filePath),
    startLine: range.startLine,
    endLine: range.endLine,
    selectedText: selectedText.trim(),
    comment: rawComment.trim(),
  };
}

/**
 * 解析尾块；任何坏结构（无块、字段缺失、行范围非法、块内条目损坏）整体回退原文，
 * 不吞用户正文。
 */
export function parsePromptCodeComments(content: string): ParsedCodeCommentPrompt {
  // 不能使用 multiline 的 `$`，否则非贪婪匹配会在第一行 `## Comment 1` 后提前停止。
  const blockMatch = /(?:^|\n\n)# Code comments:\s*\n\n([\s\S]*?)\s*$/.exec(content);
  if (!blockMatch || blockMatch.index < 0 || blockMatch[1] === undefined) {
    return { visibleContent: content, codeCommentAttachments: [] };
  }

  const rawBlock = blockMatch[1];
  if (!rawBlock || !/^## Comment(?:\s+\d+)?\n/.test(rawBlock)) {
    return { visibleContent: content, codeCommentAttachments: [] };
  }
  const rawItems = rawBlock
    .split(/\n(?=## Comment(?:\s+\d+)?\n)/)
    .map((item) => item.trim())
    .filter(Boolean);
  if (rawItems.length === 0) {
    return { visibleContent: content, codeCommentAttachments: [] };
  }

  const codeCommentAttachments: CodeCommentAttachment[] = [];
  for (const [index, item] of rawItems.entries()) {
    const parsed = parseCodeCommentItem(item, index);
    if (!parsed) return { visibleContent: content, codeCommentAttachments: [] };
    codeCommentAttachments.push(parsed);
  }

  return {
    visibleContent: content.slice(0, blockMatch.index).trimEnd(),
    codeCommentAttachments,
  };
}
