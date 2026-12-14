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

export const MAX_PROMPT_CONTEXT_COUNT = 24;
export const MAX_PROMPT_CONTEXT_TOTAL_CHARS = 24_000;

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
 * T-20261214-184：展示层统一读取 `run.task` 的可见正文。
 *
 * `# userselect:` 尾块只用于发送给模型，不进入轮次导航、检查器分组等可见面；
 * 解析失败时回退原文（与 `parsePromptConversationSelections` 一致）。
 */
export function visibleRunTask(task: string): { text: string; referenceCount: number } {
  const { visibleContent, references } = parsePromptConversationSelections(task);
  return { text: visibleContent.trim(), referenceCount: references.length };
}

/**
 * 追加一段引用：去重、24 条/24k 字符上限拒绝（不截断、不静默丢）。
 * 来源标签同一化后参与去重，保证“同一回答同一段文本”只出现一次。
 */
export function addConversationSelection(
  current: readonly ConversationSelectionAttachment[],
  input: ConversationSelectionInput,
): ConversationSelectionAddResult {
  const text = input.text.trim();
  if (!text) return { ok: false, message: '选中的内容为空，无法引用。' };
  const sourceLabel = input.sourceLabel?.trim() || undefined;
  const normalized = normalizeForCompare(text);
  const duplicate = current.some((item) => normalizeForCompare(item.text) === normalized
    && item.sourceLabel === sourceLabel);
  if (duplicate) return { ok: true, duplicate: true };

  if (current.length >= MAX_PROMPT_CONTEXT_COUNT) {
    return { ok: false, message: `最多引用 ${MAX_PROMPT_CONTEXT_COUNT} 段对话，请先删除已引用的内容。` };
  }
  const totalChars = current.reduce((sum, item) => sum + item.text.length, 0);
  if (totalChars + text.length > MAX_PROMPT_CONTEXT_TOTAL_CHARS) {
    return {
      ok: false,
      message: `引用的对话内容合计不能超过 ${MAX_PROMPT_CONTEXT_TOTAL_CHARS.toLocaleString()} 字符，请减少后再试。`,
    };
  }

  const path = input.path?.trim();
  return {
    ok: true,
    attachment: {
      id: createSelectionId(),
      text,
      ...(path ? { path } : {}),
      ...(sourceLabel ? { sourceLabel } : {}),
    },
  };
}

export function removeConversationSelection(
  current: readonly ConversationSelectionAttachment[],
  id: string,
): ConversationSelectionAttachment[] {
  return current.filter((item) => item.id !== id);
}
