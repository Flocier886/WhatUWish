/**
 * T-20261214-193：网页元素选择器 postMessage 协议。
 *
 * 设计约束（D-082）：
 * - HTML 预览保持 `sandbox="allow-scripts"` 隔离，不加 `allow-same-origin`；
 * - 父窗口只信任 `event.source === iframe.contentWindow` + 一次性 nonce；
 * - **不信任 `event.origin`**（sandbox 下为 `null`）；
 * - 120s 超时；取消/销毁必须清理监听与定时器；
 * - 协议只承载选择结果，不新增请求字段。
 */

import {
  sanitizeWebElementPayload,
  type WebElementPayload,
} from '@/features/prompt-contexts/webElementContext';

export const PICKER_MESSAGE_START = 'cute-picker:start';
export const PICKER_MESSAGE_CANCEL = 'cute-picker:cancel';
export const PICKER_MESSAGE_RESULT = 'cute-picker:result';
export const PICKER_DEFAULT_TIMEOUT_MS = 120_000;

export interface WebElementPickerScriptLabels {
  background: string;
  color: string;
  font: string;
}

export interface WebElementPickerScriptOptions {
  maxTextChars?: number;
  maxHtmlChars?: number;
  maxAttributeChars?: number;
  labels?: Partial<WebElementPickerScriptLabels>;
}

export interface PickerStartMessage {
  type: typeof PICKER_MESSAGE_START;
  nonce: string;
  options?: WebElementPickerScriptOptions;
}

export interface PickerCancelMessage {
  type: typeof PICKER_MESSAGE_CANCEL;
  nonce: string;
}

export interface PickerResultMessage {
  type: typeof PICKER_MESSAGE_RESULT;
  nonce: string;
  status: 'selected' | 'cancelled' | 'error';
  element?: unknown;
  message?: string;
}

export type PickerStatus = PickerResultMessage['status'];

/** 一次性 nonce：优先 crypto.randomUUID，回退时间戳 + 随机数。 */
export function createPickerNonce(): string {
  const cryptoApi = globalThis.crypto as Crypto | undefined;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return `picker-${cryptoApi.randomUUID()}`;
  }
  return `picker-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isPickerStartMessage(value: unknown): value is PickerStartMessage {
  return isRecord(value)
    && value.type === PICKER_MESSAGE_START
    && typeof value.nonce === 'string'
    && value.nonce.length > 0;
}

export function isPickerCancelMessage(value: unknown): value is PickerCancelMessage {
  return isRecord(value)
    && value.type === PICKER_MESSAGE_CANCEL
    && typeof value.nonce === 'string'
    && value.nonce.length > 0;
}

export function isPickerResultMessage(value: unknown): value is PickerResultMessage {
  if (!isRecord(value) || value.type !== PICKER_MESSAGE_RESULT) return false;
  if (typeof value.nonce !== 'string' || value.nonce.length === 0) return false;
  if (value.status !== 'selected' && value.status !== 'cancelled' && value.status !== 'error') return false;
  return value.message === undefined || typeof value.message === 'string';
}

/**
 * 父窗口侧对 frame 回传元素的独立清洗；结构不完整返回 null。
 * 即使 frame 声称已清洗，这里也不信任其字段与长度。
 */
export function parsePickerResultElement(value: unknown): WebElementPayload | null {
  return sanitizeWebElementPayload(value);
}

export function pickerErrorMessage(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}
