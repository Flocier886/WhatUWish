/**
 * T-20261214-193/198：父窗口侧的网页元素选择器控制器。
 *
 * 与 master `frameExecutor.ts` 的差异：本仓 HTML 预览是隔离 iframe，
 * 父窗口不能读 `contentDocument`，因此通过 `postMessage` 与 srcDoc 内的
 * bootstrap 通信。消息校验只认 `event.source` + 一次性 nonce，不信任 origin。
 *
 * T-20261214-198（A · 拾取后确认）：选中后 frame 可保留选中描边；父窗口可用
 * `validateSelection` 在确认加入前校验元素是否仍在页面中，关闭确认面板/退出时
 * 通过 `clearSelection` 发送 cancel 清理描边与监听。
 */

import {
  createWebElementAttachment,
  type WebElementAttachment,
  type WebElementPayload,
} from '@/features/prompt-contexts/webElementContext';
import {
  createPickerNonce,
  isPickerNoticeMessage,
  isPickerResultMessage,
  isPickerValidationMessage,
  PICKER_DEFAULT_TIMEOUT_MS,
  PICKER_MESSAGE_CANCEL,
  PICKER_MESSAGE_START,
  PICKER_MESSAGE_VALIDATE,
  parsePickerResultElement,
  pickerErrorMessage,
  type WebElementPickerScriptOptions,
} from './protocol';

export type PickerErrorReason = 'not-ready' | 'timeout' | 'frame-error' | 'invalid-result' | 'busy';

export type WebElementPickerOutcome =
  | { status: 'selected'; element: WebElementPayload; attachment: WebElementAttachment }
  | { status: 'cancelled' }
  | { status: 'error'; reason: PickerErrorReason; message: string };

export interface PickerValidationResult {
  ok: boolean;
  message?: string;
}

export const PICKER_ELEMENT_MISSING_MESSAGE = '这个元素已从页面中消失，请重新选择。';

export interface WebElementPickerControllerOptions {
  timeoutMs?: number;
  /** T-20261214-198：选中后确认前校验元素的超时（默认 3s）。 */
  validationTimeoutMs?: number;
  /** 测试注入确定 nonce；默认 `createPickerNonce()`。 */
  nonceFactory?: () => string;
  scriptOptions?: WebElementPickerScriptOptions;
  /** 期间收到同 source+nonce 的非阻塞提示（如跨源区域不可选）。 */
  onNotice?: (message: string) => void;
}

export interface WebElementPickerController {
  /** 开始一次选择；同一时刻只允许一个会话。 */
  start(): Promise<WebElementPickerOutcome>;
  /** 通知 frame 取消并清理监听/定时器（幂等）。 */
  cancel(): void;
  /** 选中后关闭确认面板/退出：向 frame 发送 cancel 清理保留描边与监听。 */
  clearSelection(): void;
  /** A 模式确认加入前校验保留的元素是否仍存在。 */
  validateSelection(): Promise<PickerValidationResult>;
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

interface PendingValidation {
  resolve: (result: PickerValidationResult) => void;
  timer: number;
}

interface RetainedSession {
  nonce: string;
  targetWindow: Window;
  listener: (event: MessageEvent) => void;
  pending: PendingValidation[];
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
  let retained: RetainedSession | null = null;

  const resolveRetainedPending = (session: RetainedSession, result: PickerValidationResult) => {
    const pending = session.pending.splice(0);
    for (const entry of pending) {
      window.clearTimeout(entry.timer);
      entry.resolve(result);
    }
  };

  const clearRetained = (notifyFrame: boolean) => {
    const session = retained;
    if (!session) return;
    retained = null;
    window.removeEventListener('message', session.listener);
    resolveRetainedPending(session, { ok: false, message: PICKER_ELEMENT_MISSING_MESSAGE });
    if (notifyFrame) {
      postMessage(session.targetWindow, { type: PICKER_MESSAGE_CANCEL, nonce: session.nonce });
    }
  };

  const setupRetained = (nonce: string, targetWindow: Window) => {
    clearRetained(false);
    const listener = (event: MessageEvent) => {
      if (event.source !== targetWindow) return;
      const data: unknown = event.data;
      if (isPickerNoticeMessage(data)) {
        if (data.nonce !== nonce) return;
        options.onNotice?.(data.message);
        return;
      }
      if (!isPickerValidationMessage(data) || data.nonce !== nonce) return;
      const session = retained;
      if (!session || session.nonce !== nonce) return;
      if (data.status === 'valid') {
        resolveRetainedPending(session, { ok: true });
      } else {
        resolveRetainedPending(session, {
          ok: false,
          message: pickerErrorMessage(data.message, PICKER_ELEMENT_MISSING_MESSAGE),
        });
      }
    };
    retained = { nonce, targetWindow, listener, pending: [] };
    window.addEventListener('message', listener);
  };

  const finish = (outcome: WebElementPickerOutcome, retainWindow?: Window) => {
    const session = active;
    if (!session) return;
    active = null;
    if (session.timer !== undefined) window.clearTimeout(session.timer);
    window.removeEventListener('message', session.listener);
    if (retainWindow && outcome.status === 'selected') {
      setupRetained(session.nonce, retainWindow);
    }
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

    // 新一轮开始前清理上一次保留的选中描边；frame 也会在新 start 时取消旧实例。
    clearRetained(true);

    const nonceFactory = options.nonceFactory ?? createPickerNonce;
    const nonce = nonceFactory();
    const timeoutMs = options.timeoutMs ?? PICKER_DEFAULT_TIMEOUT_MS;
    const sourceWindow = targetWindow;

    return new Promise<WebElementPickerOutcome>((resolve) => {
      const listener = (event: MessageEvent) => {
        // 不信任 origin；只接受当前 iframe 窗口的消息。
        if (event.source !== sourceWindow) return;
        const data: unknown = event.data;
        if (isPickerNoticeMessage(data)) {
          if (data.nonce !== nonce) return;
          options.onNotice?.(data.message);
          return;
        }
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
        }, sourceWindow);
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
    if (session) {
      postMessage(session.targetWindow, { type: PICKER_MESSAGE_CANCEL, nonce: session.nonce });
      finish({ status: 'cancelled' });
      return;
    }
    clearRetained(true);
  };

  const clearSelection = () => {
    if (active) {
      cancel();
      return;
    }
    clearRetained(true);
  };

  const validateSelection = (): Promise<PickerValidationResult> => {
    const session = retained;
    if (!session) {
      return Promise.resolve({ ok: false, message: PICKER_ELEMENT_MISSING_MESSAGE });
    }
    const posted = postMessage(session.targetWindow, {
      type: PICKER_MESSAGE_VALIDATE,
      nonce: session.nonce,
    });
    if (!posted) {
      return Promise.resolve({ ok: false, message: PICKER_ELEMENT_MISSING_MESSAGE });
    }
    const validationTimeoutMs = options.validationTimeoutMs ?? 3_000;
    return new Promise<PickerValidationResult>((resolve) => {
      const entry: PendingValidation = {
        resolve,
        timer: window.setTimeout(() => {
          const index = session.pending.indexOf(entry);
          if (index >= 0) session.pending.splice(index, 1);
          resolve({ ok: false, message: PICKER_ELEMENT_MISSING_MESSAGE });
        }, validationTimeoutMs),
      };
      session.pending.push(entry);
    });
  };

  const dispose = () => {
    if (active) cancel();
    clearRetained(true);
  };

  return {
    start,
    cancel,
    clearSelection,
    validateSelection,
    dispose,
    isActive: () => active !== null,
  };
}
