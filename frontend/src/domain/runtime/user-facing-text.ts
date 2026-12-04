/**
 * 回放缺失内容时后端会用内部占位文本补位；这些字符串只用于标记 dataIncomplete，
 * 不得作为用户可见的模型正文或最终结论渲染。
 */
const INTERNAL_PLACEHOLDERS = new Set([
  '历史记录未保存可展示的模型文本。',
  '该次执行未记录可读的最终结论。',
  // 后端在 run summary 为空时会用泛化文案补位；它不是模型结论，不得当最终回答展示。
  '运行完成',
]);

export function isInternalPlaceholder(text: string | undefined | null): boolean {
  if (typeof text !== 'string') return false;
  return INTERNAL_PLACEHOLDERS.has(text.trim());
}

/** 返回可展示文本；内部占位一律视为空，避免误导为 Agent 正文。 */
export function userFacingText(text: string | undefined | null): string {
  if (typeof text !== 'string' || isInternalPlaceholder(text)) return '';
  return text;
}
