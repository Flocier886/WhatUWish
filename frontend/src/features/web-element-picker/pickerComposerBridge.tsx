import { createContext, useContext } from 'react';
import type { WebElementAddResult, WebElementAttachment } from '@/features/prompt-contexts/webElementContext';

/**
 * T-20261214-198：ChatPage 持有按会话隔离的网页元素 chips 与三类合计预算。
 * 产物查看器经此上下文校验/加入元素，避免改动 runtime-workspace 组件树。
 */
export interface WebElementPickerBridgeValue {
  sessionId?: string;
  webElements: readonly WebElementAttachment[];
  /** 其他两类上下文/预算变化时的签名，供 dock 重新校验。 */
  contextRevision?: string;
  /** 纯校验：重复/条数/序列化字符超限均返回可读原因，不修改状态。 */
  evaluateWebElement(payload: unknown): WebElementAddResult;
  /** 校验通过后追加到输入框 chips；重复/超限时不修改状态。 */
  addWebElement(payload: unknown): WebElementAddResult;
}

export const WebElementPickerBridgeContext = createContext<WebElementPickerBridgeValue | null>(null);

export function useWebElementPickerBridge(): WebElementPickerBridgeValue | null {
  return useContext(WebElementPickerBridgeContext);
}
