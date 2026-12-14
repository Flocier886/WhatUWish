/**
 * T-20261214-193：父窗口侧的网页元素选择器控制器。
 *
 * 与 master `frameExecutor.ts` 的差异：本仓 HTML 预览是隔离 iframe，
 * 父窗口不能读 `contentDocument`，因此通过 `postMessage` 与 srcDoc 内的
 * bootstrap 通信。消息校验只认 `event.source` + 一次性 nonce，不信任 origin。
 */

import {
  createWebElementAttachment,
  type WebElementAttachment,
  type WebElementPayload,
} from '@/features/prompt-contexts/webElementContext';
import {
  createPickerNonce,
  isPickerResultMessage,
  PICKER_DEFAULT_TIMEOUT_MS,
  PICKER_MESSAGE_CANCEL,
  PICKER_MESSAGE_START,
  parsePickerResultElement,
  pickerErrorMessage,
  type WebElementPickerScriptOptions,
} from './protocol';

export type PickerErrorReason = 'not-ready' | 'timeout' | 'frame-error' | 'invalid-result' | 'busy';

export type WebElementPickerOutcome =
  | { status: 'selected'; element: WebElementPayload; attachment: WebElementAttachment }
  | { status: 'cancelled' }
  | { status: 'error'; reason: PickerErrorReason; message: string };

export interface WebElementPickerControllerOptions {
  timeoutMs?: number;
  /** 测试注入确定 nonce；默认 `createPickerNonce()`。 */
  nonceFactory?: () => string;
  scriptOptions?: WebElementPickerScriptOptions;
}

export interface WebElementPickerController {
  /** 开始一次选择；同一时刻只允许一个会话。 */
  start(): Promise<WebElementPickerOutcome>;
  /** 通知 frame 取消并清理监听/定时器（幂等）。 */
  cancel(): void;
  /** 组件卸载/预览切换时调用：取消并清理（幂等）。 */
  dispose(): void;
  isActive(): boolean;
}

interface ActiveSession {
  nonce: string;
  targetWindow: Window;
  resolve: (outcome: WebElementPickerOutcome) => void;
  listener: (event: MessageEvent) => void;
  timer?: number;
}

function postMessage(targetWindow: Window, message: unknown): boolean {
  try {
    // sandbox（无 allow-same-origin）下 iframe origin 为 null，只能用 '*'；
    // 消息只含协议/选项，不含页面内容或凭据。
    targetWindow.postMessage(message, '*');
    return true;
  } catch {
    return false;
  }
}

/**
 * 创建控制器。必须传入 iframe；iframe 重新装载后应重新创建（或复用并重新 start）。
 */
export function createWebElementPickerController(
  iframe: HTMLIFrameElement | null | undefined,
  options: WebElementPickerControllerOptions = {},
): WebElementPickerController {
  let active: ActiveSession | null = null;

  const finish = (outcome: WebElementPickerOutcome) => {
    const session = active;
    if (!session) return;
    active = null;
    if (session.timer !== undefined) window.clearTimeout(session.timer);
    window.removeEventListener('message', session.listener);
    session.resolve(outcome);
  };

  const start = (): Promise<WebElementPickerOutcome> => {
    if (active) {
      return Promise.resolve({
        status: 'error',
        reason: 'busy',
        message: '已有元素选择正在进行中，请先取消。',
      });
    }
    const targetWindow = iframe?.contentWindow ?? null;
    if (!iframe || !targetWindow) {
      return Promise.resolve({
        status: 'error',
        reason: 'not-ready',
        message: '预览尚未就绪，请稍后再试。',
      });
    }

    const nonceFactory = options.nonceFactory ?? createPickerNonce;
    const nonce = nonceFactory();
    const timeoutMs = options.timeoutMs ?? PICKER_DEFAULT_TIMEOUT_MS;
    const sourceWindow = targetWindow;

    return new Promise<WebElementPickerOutcome>((resolve) => {
      const listener = (event: MessageEvent) => {
        // 不信任 origin；只接受当前 iframe 窗口的消息。
        if (event.source !== sourceWindow) return;
        const data: unknown = event.data;
        if (!isPickerResultMessage(data) || data.nonce !== nonce) return;

        if (data.status === 'cancelled') {
          finish({ status: 'cancelled' });
          return;
        }
        if (data.status === 'error') {
          finish({
            status: 'error',
            reason: 'frame-error',
            message: pickerErrorMessage(data.message, '页面元素选择失败，请重试。'),
          });
          return;
        }
        const element = parsePickerResultElement(data.element);
        if (!element) {
          finish({
            status: 'error',
            reason: 'invalid-result',
            message: '页面返回的元素数据不完整，请重新选择。',
          });
          return;
        }
        finish({
          status: 'selected',
          element,
          attachment: createWebElementAttachment(element, { inComposer: true }),
        });
      };

      const session: ActiveSession = { nonce, targetWindow: sourceWindow, resolve, listener };
      active = session;
      window.addEventListener('message', listener);
      session.timer = window.setTimeout(() => {
        finish({
          status: 'error',
          reason: 'timeout',
          message: '元素选择已超时，请重新点“选择元素”。',
        });
      }, timeoutMs);

      const posted = postMessage(sourceWindow, {
        type: PICKER_MESSAGE_START,
        nonce,
        ...(options.scriptOptions ? { options: options.scriptOptions } : {}),
      });
      if (!posted) {
        finish({
          status: 'error',
          reason: 'not-ready',
          message: '无法与预览页面建立选择通道，请重新打开预览。',
        });
      }
    });
  };

  const cancel = () => {
    const session = active;
    if (!session) return;
    postMessage(session.targetWindow, { type: PICKER_MESSAGE_CANCEL, nonce: session.nonce });
    finish({ status: 'cancelled' });
  };

  return {
    start,
    cancel,
    dispose: cancel,
    isActive: () => active !== null,
  };
}
