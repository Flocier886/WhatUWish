/**
 * T-20261214-181：对话 Markdown 选段上下文。
 *
 * 协议与 master `ui/src/lib/promptContexts/conversationSelectionContext.ts` 保持一致：
 * 只序列化成 prompt 尾部 JSON 代码块，后端只看到纯文本 prompt，不新增请求字段。
 *
 * ```
 * # userselect:
 * ```userselect
 * [{"text":"选中一段正文"}]
 * ```
 * ```
 */

import { parsePromptCodeComments } from './codeCommentTail';
import {
  parsePromptWebElementContexts,
  WEB_ELEMENT_CHARS_LIMIT_MESSAGE,
  WEB_ELEMENT_COUNT_LIMIT_MESSAGE,
  type WebElementAttachment,
} from './webElementContext';
import { MAX_PROMPT_CONTEXT_COUNT, MAX_PROMPT_CONTEXT_TOTAL_CHARS } from './promptContextLimits';

export { MAX_PROMPT_CONTEXT_COUNT, MAX_PROMPT_CONTEXT_TOTAL_CHARS } from './promptContextLimits';
export const PROMPT_CONTEXT_COUNT_LIMIT_MESSAGE = `代码评论和对话引用合计最多 ${MAX_PROMPT_CONTEXT_COUNT} 条，请先移除一条引用。`;
export const PROMPT_CONTEXT_CHARS_LIMIT_MESSAGE = `代码评论和对话引用合计不能超过 ${MAX_PROMPT_CONTEXT_TOTAL_CHARS.toLocaleString('en-US')} 字符，请缩短评论后再试。`;

const BLOCK_TITLE = '# userselect:';
const BLOCK_FENCE = 'userselect';
const BLOCK_PATTERN = /(?:\n\n)?# userselect:\n```userselect\n([\s\S]*?)\n```\s*$/;

export interface ConversationSelectionText {
  text: string;
  path?: string;
}

export interface ConversationSelectionAttachment extends ConversationSelectionText {
  id: string;
  /** UI-only 来源标签（第 N 轮/助手回答）；不进入序列化尾块。 */
  sourceLabel?: string;
}

export interface ConversationSelectionInput {
  text: string;
  sourceLabel?: string;
  path?: string;
}

export interface ConversationSelectionAddResult {
  ok: boolean;
  message?: string;
  duplicate?: boolean;
  attachment?: ConversationSelectionAttachment;
}

export interface ParsedConversationSelectionPrompt {
  visibleContent: string;
  references: ConversationSelectionAttachment[];
}

let selectionSequence = 0;

function createSelectionId(): string {
  selectionSequence += 1;
  return `selection-${Date.now().toString(36)}-${selectionSequence}`;
}

function normalizeForCompare(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function buildPromptWithConversationSelections(
  visibleContent: string,
  references: readonly ConversationSelectionAttachment[],
): string {
  if (references.length === 0) return visibleContent;

  const block = [
    BLOCK_TITLE,
    `\`\`\`${BLOCK_FENCE}`,
    JSON.stringify(references.map(({ text, path }) => (path?.trim() ? { path, text } : { text }))),
    '```',
  ].join('\n');

  return visibleContent ? `${visibleContent}\n\n${block}` : block;
}

/** 解析失败（非数组/缺 text/JSON 坏）时整体回退原文，不吞用户内容。 */
export function parsePromptConversationSelections(text: string): ParsedConversationSelectionPrompt {
  const match = text.match(BLOCK_PATTERN);
  if (!match) return { visibleContent: text, references: [] };

  try {
    const parsed: unknown = JSON.parse(match[1] ?? '[]');
    if (!Array.isArray(parsed)) return { visibleContent: text, references: [] };
    const references: ConversationSelectionAttachment[] = [];
    for (const [index, value] of parsed.entries()) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return { visibleContent: text, references: [] };
      }
      const candidate = value as Partial<ConversationSelectionText>;
      if (typeof candidate.text !== 'string') return { visibleContent: text, references: [] };
      const path = typeof candidate.path === 'string' && candidate.path.trim() ? candidate.path : undefined;
      references.push({
        id: `parsed-selection-${index + 1}`,
        text: candidate.text,
        ...(path ? { path } : {}),
      });
    }
    return { visibleContent: text.slice(0, match.index).trimEnd(), references };
  } catch {
    return { visibleContent: text, references: [] };
  }
}

/**
 * T-20261214-184/185/193：展示层统一读取 `run.task` 的可见正文。
 *
 * 剥除 `# Web page elements:`、`# Code comments:` 与 `# userselect:` 三类尾块
 * （只发给模型，不进入轮次导航、检查器分组等可见面）。解析失败时回退原文。
 *
 * 兼容现有调用方（只读 `text`/`referenceCount`）：当正文为空且存在上下文尾块时，
 * 把可读计数占位放进 `text`（如 `引用 2 段对话 · 1 条代码评论 · 1 个网页元素`）；
 * 仅对话选段时保留 `text=''`，由调用方按 `referenceCount` 显示“引用 N 段对话”。
 * `webElementCount` 为新增只读字段，供后续气泡计数接线使用。
 */
export function visibleRunTask(task: string): { text: string; referenceCount: number; webElementCount: number } {
  const web = parsePromptWebElementContexts(task);
  const code = parsePromptCodeComments(web.visibleContent);
  const { visibleContent, references } = parsePromptConversationSelections(code.visibleContent);
  const text = visibleContent.trim();
  const referenceCount = references.length;
  const codeCommentCount = code.codeCommentAttachments.length;
  const webElementCount = web.webElementContexts.length;
  if (text) return { text, referenceCount, webElementCount };
  if (codeCommentCount > 0 || webElementCount > 0) {
    const counts: string[] = [];
    if (referenceCount > 0) counts.push(`引用 ${referenceCount} 段对话`);
    if (codeCommentCount > 0) counts.push(`${codeCommentCount} 条代码评论`);
    if (webElementCount > 0) counts.push(`${webElementCount} 个网页元素`);
    return { text: counts.join(' · '), referenceCount, webElementCount };
  }
  return { text: '', referenceCount, webElementCount };
}

/**
 * T-20261214-185：聚合预算口径与 master `types.ts` 对齐。
 *
 * 条数：对话选段 + 代码评论合计 ≤24；
 * 字符：按**序列化尾块（空正文）长度**计算，不是原始文本长度求和。
 */
export interface PromptContextBudgetOptions {
  /** 其他类型上下文（代码评论）当前在输入框中的条数。 */
  otherContextCount?: number;
  /** T-20261214-198：当前输入框中的网页元素；计入三类合计条数与序列化预算。 */
  webElements?: readonly WebElementAttachment[];
  /** 用完整上下文序列化长度重算预算；缺省只按对话选段尾块计算。 */
  measureSerializedLength?: (selections: readonly ConversationSelectionAttachment[]) => number;
}

export function serializedConversationSelectionLength(
  selections: readonly ConversationSelectionAttachment[],
): number {
  return buildPromptWithConversationSelections('', selections).length;
}

/**
 * 追加一段引用：去重、24 条/24k 字符上限拒绝（不截断、不静默丢）。
 * 来源标签同一化后参与去重，保证“同一回答同一段文本”只出现一次。
 */
export function addConversationSelection(
  current: readonly ConversationSelectionAttachment[],
  input: ConversationSelectionInput,
  budget: PromptContextBudgetOptions = {},
): ConversationSelectionAddResult {
  const text = input.text.trim();
  if (!text) return { ok: false, message: '选中的内容为空，无法引用。' };
  const sourceLabel = input.sourceLabel?.trim() || undefined;
  const normalized = normalizeForCompare(text);
  const duplicate = current.some((item) => normalizeForCompare(item.text) === normalized
    && item.sourceLabel === sourceLabel);
  if (duplicate) return { ok: true, duplicate: true };

  const webElements = budget.webElements ?? [];
  const hasWebElements = webElements.length > 0;
  if (current.length + (budget.otherContextCount ?? 0) + webElements.length >= MAX_PROMPT_CONTEXT_COUNT) {
    return {
      ok: false,
      message: hasWebElements ? WEB_ELEMENT_COUNT_LIMIT_MESSAGE : PROMPT_CONTEXT_COUNT_LIMIT_MESSAGE,
    };
  }

  const path = input.path?.trim();
  const candidate: ConversationSelectionAttachment = {
    id: createSelectionId(),
    text,
    ...(path ? { path } : {}),
    ...(sourceLabel ? { sourceLabel } : {}),
  };
  const next = [...current, candidate];
  const serializedLength = budget.measureSerializedLength
    ? budget.measureSerializedLength(next)
    : serializedConversationSelectionLength(next);
  if (serializedLength > MAX_PROMPT_CONTEXT_TOTAL_CHARS) {
    return {
      ok: false,
      message: hasWebElements ? WEB_ELEMENT_CHARS_LIMIT_MESSAGE : PROMPT_CONTEXT_CHARS_LIMIT_MESSAGE,
    };
  }

  return { ok: true, attachment: candidate };
}

export function removeConversationSelection(
  current: readonly ConversationSelectionAttachment[],
  id: string,
): ConversationSelectionAttachment[] {
  return current.filter((item) => item.id !== id);
}
