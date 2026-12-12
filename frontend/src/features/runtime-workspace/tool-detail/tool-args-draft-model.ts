import type { ToolArgsDraft } from '@/domain/runtime/types';

/** 检查器内展开参数的显示上限；reducer 已按 16K 截断，这里只做二次兜底。 */
export const TOOL_ARGS_DISPLAY_LIMIT = 12000;
const INLINE_PREVIEW_LENGTH = 88;

// 敏感键值对：键名单独处理，值统一隐藏；不整段删除，保留 JSON 可读性。
const SENSITIVE_PAIR = /(?<![A-Za-z0-9_])(?:"?(?:storageKey|storageRef|apiKey|api_key|authorization|password|secret|accessToken|refreshToken|access_token|refresh_token|token|bearer)"?\s*[:=]\s*)("(?:[^"\\]|\\.)*"|[^,}\s]+)/giu;
const STORAGE_TOKEN = /(?<![A-Za-z0-9_])(?:storageKey|storageRef)(?![A-Za-z0-9_])/giu;
const BEARER_TOKEN = /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/giu;
const API_KEY_TOKEN = /\b(?:sk|pk)-[A-Za-z0-9_-]{6,}/giu;

/**
 * 显示层二次脱敏：后端已脱敏，这里再兜底 storageKey/storageRef、Bearer、sk-/pk-。
 * 只影响预览，不改草稿原文。
 */
export function sanitizeToolArgsDisplay(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(SENSITIVE_PAIR, (match, value: string) => {
      // 只替换值，保留键名上下文；键名随后统一归一，避免直接出现 storageKey 字样。
      return `${match.slice(0, match.length - value.length)}"[已隐藏]"`;
    })
    .replace(STORAGE_TOKEN, 'storage')
    .replace(BEARER_TOKEN, 'Bearer [已隐藏]')
    .replace(API_KEY_TOKEN, '[已隐藏]');
}

function truncateByCodePoint(value: string, limit: number): { text: string; truncated: boolean } {
  const characters = Array.from(value);
  if (characters.length <= limit) return { text: value, truncated: false };
  return { text: characters.slice(0, limit).join(''), truncated: true };
}

export interface ToolArgsDraftModel {
  title: string;
  /** 部分参数可继续增长；invalid 才显示错误，不显示成功。 */
  statusLabel: '参数中' | '参数已就绪' | '参数不完整或格式错误';
  preview: string;
  displayText: string;
  truncated: boolean;
  invalid: boolean;
}

/**
 * 工具行与检查器共用同一份参数展示模型：
 * - 标题“准备调用 {name}”；
 * - 折叠行只显示一行脱敏预览；
 * - 展开显示脱敏后的完整已收文本（二次截断）。
 */
export function buildToolArgsDraftModel(draft: ToolArgsDraft): ToolArgsDraftModel {
  const sanitized = sanitizeToolArgsDisplay(draft.argsText);
  const limited = truncateByCodePoint(sanitized, TOOL_ARGS_DISPLAY_LIMIT);
  const singleLine = limited.text.replace(/\s+/gu, ' ').trim();
  const preview = singleLine.length > INLINE_PREVIEW_LENGTH
    ? `${Array.from(singleLine).slice(0, INLINE_PREVIEW_LENGTH).join('')}…`
    : singleLine;
  const invalid = draft.parse === 'invalid';
  return {
    title: `准备调用 ${draft.toolName}`,
    statusLabel: invalid ? '参数不完整或格式错误' : draft.parse === 'ready' ? '参数已就绪' : '参数中',
    preview,
    displayText: limited.text,
    truncated: draft.truncated || limited.truncated,
    invalid,
  };
}
