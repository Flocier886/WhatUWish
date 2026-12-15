/**
 * T-20261214-198：网页元素选择入口的可用性与文案（spec §3.3 / §6）。
 * 只负责纯函数判断，不读 DB/storageKey/正文以外的内容。
 */

export const HTML_PICKER_MAX_CONTENT_BYTES = 2 * 1024 * 1024;

export const PICKER_ENTRY_LABEL = '选择元素';
export const PICKER_ENTRY_ACTIVE_LABEL = '取消选择';

export const PICKER_BANNER_PICKING_TEXT = '选择网页元素 · 点击页面里的元素，确认后加入对话。Esc 取消。';
export const PICKER_BANNER_CONFIRM_TEXT = '已选 1 个元素 · 确认后加入对话，或重新选择。Esc 取消。';

export const PICKER_REASON_SOURCE = '源码模式下不能选择网页元素；切回预览即可继续。';
export const PICKER_REASON_HISTORY = '正在查看历史版本，切回当前版本再选择网页元素。';
export const PICKER_REASON_UNSUPPORTED = '先打开 HTML 预览，才能选择网页元素。';
export const PICKER_REASON_BRIDGE = '这个预览不允许注入选择脚本，无法选择元素。可以下载后在浏览器中查看。';
export const PICKER_REASON_OVERSIZE = '页面较大，已关闭元素选择。可下载后在浏览器中打开。';
export const PICKER_REASON_NOT_READY = '预览尚未就绪，请稍后再试。';
export const PICKER_REASON_UNSAFE = '这个预览的隔离设置不安全，无法选择元素。可以下载后在浏览器中查看。';

export function isHtmlPreviewKind(kind?: string | null): boolean {
  return kind === 'html' || kind === 'html-slides';
}

/** 与 SandboxedHtmlArtifactRenderer 保持一致：有 allow-scripts 且必须没有 allow-same-origin。 */
export function isSafePickerSandbox(iframe: HTMLIFrameElement | null | undefined): boolean {
  if (!iframe || typeof iframe.getAttribute !== 'function') return false;
  const sandbox = iframe.getAttribute('sandbox');
  if (sandbox === null) return false;
  const tokens = sandbox.split(/\s+/u).filter(Boolean);
  return tokens.includes('allow-scripts') && !tokens.includes('allow-same-origin');
}

export function isWebElementPickerBridgeAvailable(): boolean {
  return typeof window !== 'undefined'
    && typeof window.postMessage === 'function'
    && typeof HTMLIFrameElement !== 'undefined';
}

export function textByteLength(content: string): number {
  try {
    return new Blob([content]).size;
  } catch {
    return content.length;
  }
}

export function isPickerContentOversize(contentBytes: number): boolean {
  return Number.isFinite(contentBytes) && contentBytes > HTML_PICKER_MAX_CONTENT_BYTES;
}
