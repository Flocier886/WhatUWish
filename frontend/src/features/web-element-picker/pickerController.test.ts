import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createWebElementPickerController,
  type WebElementPickerOutcome,
} from './pickerController';
import { PICKER_ELEMENT_MISSING_MESSAGE } from './pickerController';
import {
  PICKER_MESSAGE_CANCEL, PICKER_MESSAGE_NOTICE, PICKER_MESSAGE_RESULT, PICKER_MESSAGE_START,
  PICKER_MESSAGE_VALIDATE, PICKER_MESSAGE_VALIDATION,
} from './protocol';

function fakeFrame(): { iframe: HTMLIFrameElement; target: Window; postMessage: ReturnType<typeof vi.fn> } {
  const postMessage = vi.fn();
  const target = { postMessage } as unknown as Window;
  return { iframe: { contentWindow: target } as unknown as HTMLIFrameElement, target, postMessage };
}

function elementPayload(overrides: Record<string, unknown> = {}) {
  return {
    pageUrl: 'https://shop.example.com/autumn',
    pageTitle: '纸白咖啡',
    tagName: 'button',
    selector: '#buy-button',
    text: '加入购物车',
    capturedAt: 1_766_000_000_000,
    ...overrides,
  };
}

function result(data: unknown, source: Window): MessageEvent {
  return new MessageEvent('message', { data, source });
}

async function settle<T>(promise: Promise<T>): Promise<T | 'pending'> {
  return Promise.race([
    promise,
    new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), 0)),
  ]);
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('WebElementPickerController', () => {
  it('iframe 未就绪时返回可读原因，不挂监听', async () => {
    const controller = createWebElementPickerController(null);
    const outcome = await controller.start();
    expect(outcome).toMatchObject({ status: 'error', reason: 'not-ready' });
  });

  it('start 发送带 nonce 的 start，父窗口只接受正确 source+nonce 的 selected 结果', async () => {
    const { iframe, target, postMessage } = fakeFrame();
    const controller = createWebElementPickerController(iframe, { nonceFactory: () => 'nonce-1' });
    const pending = controller.start();
    expect(postMessage).toHaveBeenCalledWith({ type: PICKER_MESSAGE_START, nonce: 'nonce-1' }, '*');

    // 错误 source、错误 nonce 都不能结算。
    window.dispatchEvent(result({
      type: PICKER_MESSAGE_RESULT, nonce: 'nonce-1', status: 'selected', element: elementPayload(),
    }, window));
    window.dispatchEvent(result({
      type: PICKER_MESSAGE_RESULT, nonce: 'forged', status: 'selected', element: elementPayload(),
    }, target));
    expect(await settle(pending)).toBe('pending');

    window.dispatchEvent(result({
      type: PICKER_MESSAGE_RESULT, nonce: 'nonce-1', status: 'selected',
      element: elementPayload({ attributes: { id: 'buy-button', value: 'secret' } }),
    }, target));

    const outcome = await pending;
    expect(outcome.status).toBe('selected');
    if (outcome.status !== 'selected') return;
    expect(outcome.element.selector).toBe('#buy-button');
    expect(outcome.attachment.id).toMatch(/^web-element-/u);
    expect(outcome.attachment.inComposer).toBe(true);
    expect(outcome.attachment.attributes).toEqual({ id: 'buy-button' });
    expect(controller.isActive()).toBe(false);
  });

  it('重复 result（同一 nonce）只结算一次', async () => {
    const { iframe, target } = fakeFrame();
    const controller = createWebElementPickerController(iframe, { nonceFactory: () => 'nonce-dup' });
    const outcomes: WebElementPickerOutcome[] = [];
    const pending = controller.start().then((value) => { outcomes.push(value); return value; });
    const message = result({
      type: PICKER_MESSAGE_RESULT, nonce: 'nonce-dup', status: 'selected', element: elementPayload(),
    }, target);
    window.dispatchEvent(message);
    window.dispatchEvent(message);
    await pending;
    await Promise.resolve();
    await Promise.resolve();
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]?.status).toBe('selected');
  });

  it('错误 source 的伪造消息不能结算；取消后返回 cancelled', async () => {
    const { iframe } = fakeFrame();
    const controller = createWebElementPickerController(iframe, { nonceFactory: () => 'nonce-2' });
    const pending = controller.start();
    window.dispatchEvent(result({
      type: PICKER_MESSAGE_RESULT, nonce: 'nonce-2', status: 'selected', element: elementPayload(),
    }, window));
    expect(await settle(pending)).toBe('pending');

    controller.cancel();
    const outcome = await pending;
    expect(outcome.status).toBe('cancelled');
    expect(controller.isActive()).toBe(false);
  });

  it('cancel 向 frame 发送同 nonce 的 cancel 并清理监听', async () => {
    const { iframe, target, postMessage } = fakeFrame();
    const controller = createWebElementPickerController(iframe, { nonceFactory: () => 'nonce-3' });
    const pending = controller.start();
    postMessage.mockClear();
    controller.cancel();
    expect(postMessage).toHaveBeenCalledWith({ type: PICKER_MESSAGE_CANCEL, nonce: 'nonce-3' }, '*');
    expect((await pending).status).toBe('cancelled');

    // 监听已移除：取消后的迟到结果不再产生第二次结算。
    window.dispatchEvent(result({
      type: PICKER_MESSAGE_RESULT, nonce: 'nonce-3', status: 'selected', element: elementPayload(),
    }, target));
    expect(controller.isActive()).toBe(false);
  });

  it('120s（可注入）超时返回可读原因并清理监听', async () => {
    vi.useFakeTimers();
    const { iframe, target } = fakeFrame();
    const controller = createWebElementPickerController(iframe, {
      nonceFactory: () => 'nonce-timeout', timeoutMs: 50,
    });
    const pending = controller.start();
    await vi.advanceTimersByTimeAsync(60);
    const outcome = await pending;
    expect(outcome).toMatchObject({ status: 'error', reason: 'timeout' });
    expect(outcome.status === 'error' && outcome.message).toContain('已超时');
    expect(controller.isActive()).toBe(false);

    window.dispatchEvent(result({
      type: PICKER_MESSAGE_RESULT, nonce: 'nonce-timeout', status: 'selected', element: elementPayload(),
    }, target));
  });

  it('frame 返回 error / 不完整元素时给出可读错误', async () => {
    const { iframe, target } = fakeFrame();
    const errorController = createWebElementPickerController(iframe, { nonceFactory: () => 'nonce-e' });
    const errorPending = errorController.start();
    window.dispatchEvent(result({
      type: PICKER_MESSAGE_RESULT, nonce: 'nonce-e', status: 'error', message: '脚本被禁用',
    }, target));
    expect(await errorPending).toEqual({ status: 'error', reason: 'frame-error', message: '脚本被禁用' });

    const badController = createWebElementPickerController(iframe, { nonceFactory: () => 'nonce-b' });
    const badPending = badController.start();
    window.dispatchEvent(result({
      type: PICKER_MESSAGE_RESULT, nonce: 'nonce-b', status: 'selected', element: { pageUrl: '' },
    }, target));
    expect(await badPending).toMatchObject({ status: 'error', reason: 'invalid-result' });
  });

  it('T-198：选中后 validateSelection 只接受同 source+nonce 的 validation 响应；伪造消息忽略', async () => {
    const { iframe, target, postMessage } = fakeFrame();
    const controller = createWebElementPickerController(iframe, {
      nonceFactory: () => 'nonce-validate',
      scriptOptions: { keepSelectionOutline: true },
    });
    const pending = controller.start();
    expect(postMessage).toHaveBeenCalledWith({
      type: PICKER_MESSAGE_START,
      nonce: 'nonce-validate',
      options: { keepSelectionOutline: true },
    }, '*');
    window.dispatchEvent(result({
      type: PICKER_MESSAGE_RESULT, nonce: 'nonce-validate', status: 'selected', element: elementPayload(),
    }, target));
    expect((await pending).status).toBe('selected');
    expect(controller.isActive()).toBe(false);

    postMessage.mockClear();
    const valid = controller.validateSelection();
    expect(postMessage).toHaveBeenCalledWith({
      type: PICKER_MESSAGE_VALIDATE, nonce: 'nonce-validate',
    }, '*');
    // 错误 source / 错误 nonce 的 validation 都不能结算。
    window.dispatchEvent(result({
      type: PICKER_MESSAGE_VALIDATION, nonce: 'nonce-validate', status: 'valid',
    }, window));
    window.dispatchEvent(result({
      type: PICKER_MESSAGE_VALIDATION, nonce: 'forged', status: 'missing', message: '伪造',
    }, target));
    expect(await settle(valid)).toBe('pending');
    window.dispatchEvent(result({
      type: PICKER_MESSAGE_VALIDATION, nonce: 'nonce-validate', status: 'valid',
    }, target));
    expect(await valid).toEqual({ ok: true });

    const missing = controller.validateSelection();
    window.dispatchEvent(result({
      type: PICKER_MESSAGE_VALIDATION, nonce: 'nonce-validate', status: 'missing',
      message: '这个元素已从页面中消失，请重新选择。',
    }, target));
    expect(await missing).toEqual({ ok: false, message: '这个元素已从页面中消失，请重新选择。' });

    postMessage.mockClear();
    controller.clearSelection();
    expect(postMessage).toHaveBeenCalledWith({
      type: PICKER_MESSAGE_CANCEL, nonce: 'nonce-validate',
    }, '*');
  });

  it('T-198：validateSelection 超时按元素消失处理；无保留会话直接返回失败', async () => {
    vi.useFakeTimers();
    const { iframe, target } = fakeFrame();
    const controller = createWebElementPickerController(iframe, {
      nonceFactory: () => 'nonce-v-timeout', validationTimeoutMs: 30,
    });
    expect(await controller.validateSelection()).toEqual({
      ok: false, message: PICKER_ELEMENT_MISSING_MESSAGE,
    });
    const pending = controller.start();
    window.dispatchEvent(result({
      type: PICKER_MESSAGE_RESULT, nonce: 'nonce-v-timeout', status: 'selected', element: elementPayload(),
    }, target));
    await pending;
    const validation = controller.validateSelection();
    await vi.advanceTimersByTimeAsync(40);
    expect(await validation).toEqual({ ok: false, message: PICKER_ELEMENT_MISSING_MESSAGE });

    controller.dispose();
    expect(await controller.validateSelection()).toEqual({
      ok: false, message: PICKER_ELEMENT_MISSING_MESSAGE,
    });
  });

  it('T-198：onNotice 只接受同 source+nonce，且不结算选择结果', async () => {
    const onNotice = vi.fn();
    const { iframe, target } = fakeFrame();
    const controller = createWebElementPickerController(iframe, {
      nonceFactory: () => 'nonce-notice', onNotice,
    });
    const pending = controller.start();
    window.dispatchEvent(result({
      type: PICKER_MESSAGE_NOTICE, nonce: 'nonce-notice', message: '跨源区域不可选',
    }, window));
    window.dispatchEvent(result({
      type: PICKER_MESSAGE_NOTICE, nonce: 'forged', message: '伪造',
    }, target));
    expect(onNotice).not.toHaveBeenCalled();
    expect(await settle(pending)).toBe('pending');

    window.dispatchEvent(result({
      type: PICKER_MESSAGE_NOTICE, nonce: 'nonce-notice', message: '跨源区域不可选',
    }, target));
    expect(onNotice).toHaveBeenCalledWith('跨源区域不可选');
    expect(await settle(pending)).toBe('pending');

    controller.cancel();
    expect((await pending).status).toBe('cancelled');
  });

  it('重复 start 在 active 时返回 busy；dispose 取消并清理', async () => {
    const { iframe, target } = fakeFrame();
    const controller = createWebElementPickerController(iframe, { nonceFactory: () => 'nonce-busy' });
    const pending = controller.start();
    expect(await controller.start()).toMatchObject({ status: 'error', reason: 'busy' });

    controller.dispose();
    expect((await pending).status).toBe('cancelled');
    expect(controller.isActive()).toBe(false);
    window.dispatchEvent(result({
      type: PICKER_MESSAGE_RESULT, nonce: 'nonce-busy', status: 'selected', element: elementPayload(),
    }, target));
  });
});
