import {
  PROMPT_CONTEXT_CHARS_LIMIT_MESSAGE,
  PROMPT_CONTEXT_COUNT_LIMIT_MESSAGE,
  buildPromptWithConversationSelections,
  parsePromptConversationSelections,
  serializedConversationSelectionLength,
  MAX_PROMPT_CONTEXT_COUNT,
  MAX_PROMPT_CONTEXT_TOTAL_CHARS,
  type ConversationSelectionAttachment,
} from './conversationSelectionContext';
import {
  CODE_COMMENT_BLOCK_TITLE,
  codeCommentAnchorKey,
  codeCommentKey,
  formatCodeLineRange,
  parsePromptCodeComments,
  sourceTitleFromPath,
  type CodeCommentAttachment,
  type CodeCommentPayload,
  type CodeCommentRange,
  type ParsedCodeCommentPrompt,
} from './codeCommentTail';
import {
  buildPromptWithWebElementContexts,
  parsePromptWebElementContexts,
  WEB_ELEMENT_CHARS_LIMIT_MESSAGE,
  WEB_ELEMENT_COUNT_LIMIT_MESSAGE,
  type WebElementAttachment,
} from './webElementContext';

export {
  CODE_COMMENT_BLOCK_TITLE,
  codeCommentAnchorKey,
  codeCommentKey,
  formatCodeLineRange,
  parsePromptCodeComments,
  sourceTitleFromPath,
};
export type {
  CodeCommentAttachment,
  CodeCommentPayload,
  CodeCommentRange,
  ParsedCodeCommentPrompt,
};

/**
 * T-20261214-185：代码行评论上下文。
 *
 * 协议与 master `ui/src/lib/promptContexts/codeCommentContext.ts`、`serialize.ts`
 * 逐字节一致：只序列化成 prompt 尾部纯文本，不新增请求字段。
 *
 * ```
 * 正文
 *
 * # userselect:
 * ```userselect
 * [...]
 * ```
 *
 * # Code comments:
 *
 * ## Comment 1
 * File: src/a.ts
 * Side: R
 * Lines: 12-15
 * Selected text:
 * ```
 * <selected text, trim>
 * ```
 * Comment:
 * <comment, trim>
 * ```
 *
 * 序列化顺序：正文 → 对话选段 → 代码评论 → 网页元素；解析顺序相反。
 * `Lines:` 单行写 `12`，多行写 `12-15`；块之间空行分隔。
 */

export interface ParsedPromptContexts {
  visibleContent: string;
  conversationSelections: ConversationSelectionAttachment[];
  codeCommentAttachments: CodeCommentAttachment[];
  /** T-193：网页元素尾块解析结果（无 web 块时为空数组）。 */
  webElementAttachments: WebElementAttachment[];
}

export interface CodeCommentDraftInput {
  sourcePath: string;
  sourceTitle?: string;
  startLine: number;
  endLine: number;
  selectedText: string;
  comment: string;
}

export interface CodeCommentMutationResult {
  ok: boolean;
  message?: string;
  attachment?: CodeCommentAttachment;
  inComposer?: boolean;
}

/** T-20261214-198：三类上下文统一预算时把网页元素一并计入。 */
export interface CodeCommentBudgetOptions {
  webElements?: readonly WebElementAttachment[];
}

let codeCommentSequence = 0;

function createCodeCommentId(): string {
  codeCommentSequence += 1;
  return `code-comment-${Date.now().toString(36)}-${codeCommentSequence}`;
}

function normalizeRange(range: CodeCommentRange): CodeCommentRange {
  const start = Math.max(1, Math.floor(Math.min(range.startLine, range.endLine)));
  const end = Math.max(start, Math.floor(Math.max(range.startLine, range.endLine)));
  return { startLine: start, endLine: end };
}

function buildCodeCommentMarkdown(payload: CodeCommentPayload, index: number): string {
  const lineLabel = payload.startLine === payload.endLine
    ? String(payload.startLine)
    : `${payload.startLine}-${payload.endLine}`;
  const path = payload.sourcePath || payload.sourceTitle || '';

  return `## Comment ${index + 1}\nFile: ${path}\nSide: R\nLines: ${lineLabel}\nSelected text:\n\`\`\`\n${payload.selectedText.trim()}\n\`\`\`\nComment:\n${payload.comment.trim()}\n`;
}

function buildCodeCommentsBlock(attachments: readonly CodeCommentAttachment[]): string {
  if (attachments.length === 0) return '';
  return `${CODE_COMMENT_BLOCK_TITLE}\n\n${attachments
    .map((attachment, index) => buildCodeCommentMarkdown(attachment, index))
    .join('\n')}`;
}

/** 正文 + 代码评论尾块；无评论时返回 trim 后正文（与 master 逐字节一致）。 */
export function buildPromptWithCodeComments(
  text: string,
  attachments: readonly CodeCommentAttachment[],
): string {
  const content = text.trimEnd();
  const commentsBlock = buildCodeCommentsBlock(attachments);
  if (!commentsBlock) return content.trim();
  return `${content}${content ? '\n\n' : ''}${commentsBlock}`.trim();
}

/**
 * 完整上下文序列化：正文 → 对话选段 → 代码评论 → 网页元素
 * （master `serialize.ts` 顺序；web 块必须最外层）。
 */
export function serializePromptContexts(
  visibleContent: string,
  selections: readonly ConversationSelectionAttachment[],
  codeComments: readonly CodeCommentAttachment[],
  webElements: readonly WebElementAttachment[] = [],
): string {
  const withSelections = buildPromptWithConversationSelections(visibleContent, selections);
  const withCodeComments = buildPromptWithCodeComments(withSelections, codeComments);
  return buildPromptWithWebElementContexts(withCodeComments, webElements);
}

/** 解析顺序与序列化相反：网页元素 → 代码评论 → 对话选段 → 正文。 */
export function parsePromptContexts(content: string): ParsedPromptContexts {
  const web = parsePromptWebElementContexts(content);
  const code = parsePromptCodeComments(web.visibleContent);
  const selections = parsePromptConversationSelections(code.visibleContent);
  return {
    visibleContent: selections.visibleContent,
    conversationSelections: selections.references,
    codeCommentAttachments: code.codeCommentAttachments,
    webElementAttachments: web.webElementContexts,
  };
}

/** 空正文序列化尾块长度（master `types.ts` 的字符预算口径，三类合计）。 */
export function serializedPromptContextsLength(
  selections: readonly ConversationSelectionAttachment[],
  codeComments: readonly CodeCommentAttachment[],
  webElements: readonly WebElementAttachment[] = [],
): number {
  if (codeComments.length === 0 && webElements.length === 0) {
    return serializedConversationSelectionLength(selections);
  }
  return serializePromptContexts('', selections, codeComments, webElements).length;
}

function composerComments(comments: readonly CodeCommentAttachment[]): CodeCommentAttachment[] {
  return comments.filter((item) => item.inComposer !== false);
}

function normalizeInput(input: CodeCommentDraftInput): CodeCommentDraftInput | null {
  const sourcePath = input.sourcePath.trim();
  const comment = input.comment.trim();
  if (!comment) return null;
  if (!sourcePath) return null;
  const range = normalizeRange(input);
  return {
    sourcePath,
    sourceTitle: input.sourceTitle?.trim() || sourceTitleFromPath(sourcePath),
    startLine: range.startLine,
    endLine: range.endLine,
    selectedText: input.selectedText.trim(),
    comment,
  };
}

function budgetMessage(
  selections: readonly ConversationSelectionAttachment[],
  nextComments: readonly CodeCommentAttachment[],
  webElements: readonly WebElementAttachment[] = [],
): string | undefined {
  const hasWebElements = webElements.length > 0;
  if (selections.length + nextComments.length + webElements.length > MAX_PROMPT_CONTEXT_COUNT) {
    return hasWebElements ? WEB_ELEMENT_COUNT_LIMIT_MESSAGE : PROMPT_CONTEXT_COUNT_LIMIT_MESSAGE;
  }
  if (serializedPromptContextsLength(selections, nextComments, webElements) > MAX_PROMPT_CONTEXT_TOTAL_CHARS) {
    return hasWebElements ? WEB_ELEMENT_CHARS_LIMIT_MESSAGE : PROMPT_CONTEXT_CHARS_LIMIT_MESSAGE;
  }
  return undefined;
}

/**
 * 新增评论：重名/空评论直接拒绝；24 条或 24k 序列化超限时注释仍保存为本地 annotation，
 * 但不加入输入框（`inComposer=false`），并在 `message` 给出可读原因。
 */
export function addCodeComment(
  current: readonly CodeCommentAttachment[],
  selections: readonly ConversationSelectionAttachment[],
  input: CodeCommentDraftInput,
  budget: CodeCommentBudgetOptions = {},
): CodeCommentMutationResult {
  const normalized = normalizeInput(input);
  if (!normalized) {
    return { ok: false, message: '请先写下评论。' };
  }

  const base: CodeCommentAttachment = {
    id: createCodeCommentId(),
    sourcePath: normalized.sourcePath,
    sourceTitle: normalized.sourceTitle ?? sourceTitleFromPath(normalized.sourcePath),
    startLine: normalized.startLine,
    endLine: normalized.endLine,
    selectedText: normalized.selectedText,
    comment: normalized.comment,
    inComposer: false,
  };

  const inComposer = composerComments(current);
  const message = budgetMessage(selections, [...inComposer, base], budget.webElements);
  if (message) {
    return { ok: true, attachment: base, inComposer: false, message };
  }
  const attachment = { ...base, inComposer: true };
  return { ok: true, attachment, inComposer: true };
}

export function updateCodeComment(
  current: readonly CodeCommentAttachment[],
  selections: readonly ConversationSelectionAttachment[],
  id: string,
  comment: string,
  budget: CodeCommentBudgetOptions = {},
): CodeCommentMutationResult {
  const trimmed = comment.trim();
  if (!trimmed) return { ok: false, message: '请先写下评论。' };
  const target = current.find((item) => item.id === id);
  if (!target) return { ok: false, message: '这条评论已不存在。' };
  const updated: CodeCommentAttachment = { ...target, comment: trimmed };
  if (target.inComposer !== false) {
    const nextComposer = composerComments(current).map((item) => item.id === id ? updated : item);
    const message = budgetMessage(selections, nextComposer, budget.webElements);
    if (message) return { ok: false, message };
  }
  return { ok: true, attachment: updated, inComposer: updated.inComposer !== false };
}

export function removeCodeComment(
  current: readonly CodeCommentAttachment[],
  id: string,
): CodeCommentAttachment[] {
  return current.filter((item) => item.id !== id);
}

export function setCodeCommentInComposer(
  current: readonly CodeCommentAttachment[],
  selections: readonly ConversationSelectionAttachment[],
  id: string,
  inComposer: boolean,
  budget: CodeCommentBudgetOptions = {},
): CodeCommentMutationResult {
  const target = current.find((item) => item.id === id);
  if (!target) return { ok: false, message: '这条评论已不存在。' };
  if (!inComposer) {
    const next = { ...target, inComposer: false };
    return { ok: true, attachment: next, inComposer: false };
  }
  if (target.inComposer !== false) {
    return { ok: true, attachment: target, inComposer: true };
  }
  const nextComposer = [...composerComments(current), { ...target, inComposer: true }];
  const message = budgetMessage(selections, nextComposer, budget.webElements);
  if (message) return { ok: false, message };
  return { ok: true, attachment: { ...target, inComposer: true }, inComposer: true };
}

/** 发送成功清空 chips：注释保留，只把 inComposer 置 false。 */
export function clearCodeCommentsFromComposer(
  current: readonly CodeCommentAttachment[],
): CodeCommentAttachment[] {
  return current.map((item) => item.inComposer === false ? item : { ...item, inComposer: false });
}

export interface RunCodeCommentTask {
  runId: string;
  attachments: readonly CodeCommentAttachment[];
  /** 该 Run.task 是否本次新解析/变更；未变化的旧 Run 不会把用户已删的注释加回。缺省 true。 */
  changed?: boolean;
}

/**
 * P1-1 / P2-1：从会话历史 Run 恢复代码区注释。
 *
 * - **runs 必须按时间升序（旧 → 新）传入**，且调用方应排除 `isSuperseded === true`
 *   的已替代 Run（ChatPage 直接传入 `selectSessionRuns` 的结果）。本函数把“后遍历者”
 *   当作最新版本；若调用方传入本页前插的 `runIdsBySession` 原始顺序 [新, 旧]，
 *   旧 Run 会覆盖新 Run 的评论文本。
 * - 同一锚点 `sourcePath + startLine + endLine + selectedText` 只保留最新 Run 的评论文本，
 *   编辑后重发再刷新不会同时恢复编辑前后两条。
 * - 已有本地/远程注释保留其 id 与 inComposer（用户主动加入输入框不丢）；
 *   从历史恢复的新注释 `inComposer=false`，不把旧评论塞回输入框。
 */
export function mergeRestoredCodeComments(
  current: readonly CodeCommentAttachment[],
  runs: readonly RunCodeCommentTask[],
): CodeCommentAttachment[] {
  const latestByAnchor = new Map<string, { attachment: CodeCommentAttachment; runId: string; index: number; changed: boolean }>();
  for (const run of runs) {
    for (const [index, attachment] of run.attachments.entries()) {
      latestByAnchor.set(codeCommentAnchorKey(attachment), {
        attachment, runId: run.runId, index, changed: run.changed !== false,
      });
    }
  }
  if (latestByAnchor.size === 0) return [...current];

  const next: CodeCommentAttachment[] = [];
  const seenAnchors = new Set<string>();
  for (const comment of current) {
    const anchor = codeCommentAnchorKey(comment);
    const latest = latestByAnchor.get(anchor);
    if (!latest) {
      next.push(comment);
      continue;
    }
    if (seenAnchors.has(anchor)) continue;
    seenAnchors.add(anchor);
    const restored = comment.id.startsWith('restored-run-');
    if (!latest.changed && !restored) {
      next.push(comment);
      continue;
    }
    next.push({
      ...latest.attachment,
      id: restored
        ? `restored-run-${latest.runId}-${latest.index}-${latest.attachment.id}`
        : comment.id,
      inComposer: comment.inComposer === true,
    });
  }
  for (const [anchor, latest] of latestByAnchor) {
    if (seenAnchors.has(anchor)) continue;
    if (!latest.changed) continue;
    next.push({
      ...latest.attachment,
      id: `restored-run-${latest.runId}-${latest.index}-${latest.attachment.id}`,
      inComposer: false,
    });
  }
  return next;
}
