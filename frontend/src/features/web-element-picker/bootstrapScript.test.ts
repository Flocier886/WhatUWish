import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildWebElementPickerBootstrapScript,
  WEB_ELEMENT_PICKER_BOOTSTRAP_MARKER,
} from './bootstrapScript';
import { PICKER_MESSAGE_CANCEL, PICKER_MESSAGE_RESULT, PICKER_MESSAGE_START } from './protocol';

function loadBootstrap() {
  const postMessage = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
  const added: EventListener[] = [];
  const originalAdd = window.addEventListener.bind(window);
  const addSpy = vi.spyOn(window, 'addEventListener').mockImplementation(
    (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
      if (type === 'message') added.push(listener as EventListener);
      originalAdd(type, listener, options);
    },
  );
  new Function(buildWebElementPickerBootstrapScript())();
  addSpy.mockRestore();
  return {
    postMessage,
    dispose: () => {
      for (const listener of added) window.removeEventListener('message', listener);
    },
  };
}

function start(nonce: string, source: MessageEventSource | null = window.parent): void {
  window.dispatchEvent(new MessageEvent('message', {
    data: { type: PICKER_MESSAGE_START, nonce },
    source,
  }));
}

function resultCalls(postMessage: ReturnType<typeof loadBootstrap>['postMessage']) {
  return postMessage.mock.calls
    .map(([payload]) => payload as Record<string, unknown>)
    .filter((payload) => payload?.type === PICKER_MESSAGE_RESULT);
}

function button(): HTMLButtonElement {
  const element = document.createElement('button');
  element.id = 'buy-button';
  element.className = 'shop-btn';
  element.textContent = '加入购物车';
  document.body.append(element);
  return element;
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('web element picker bootstrap', () => {
  it('bootstrap 脚本包含挂载标记与协议常量（供 srcDoc 注入断言）', () => {
    const script = buildWebElementPickerBootstrapScript();
    expect(script).toContain('whatuwish-web-element-picker-bootstrap');
    expect(script).toContain(PICKER_MESSAGE_START);
    expect(script).toContain(PICKER_MESSAGE_CANCEL);
    expect(script).toContain(PICKER_MESSAGE_RESULT);
    expect(WEB_ELEMENT_PICKER_BOOTSTRAP_MARKER).toBe('data-whatuwish-picker-bootstrap');
  });

  it('只接受父窗口的 start；悬停后点击回传 selected 并清理 overlay', () => {
    const { postMessage, dispose } = loadBootstrap();
    try {
      // 伪造 source 不启动。
      start('forged', null);
      expect(document.querySelector('[data-whatuwish-web-element-picker="overlay"]')).toBeNull();

      start('nonce-selected');
      expect(document.querySelector('[data-whatuwish-web-element-picker="overlay"]')).not.toBeNull();

      const target = button();
      target.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

      const results = resultCalls(postMessage);
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({
        type: PICKER_MESSAGE_RESULT,
        nonce: 'nonce-selected',
        status: 'selected',
        element: expect.objectContaining({
          tagName: 'button',
          selector: '#buy-button',
          text: '加入购物车',
          pageUrl: expect.any(String),
        }),
      });
      expect((results[0]?.element as Record<string, unknown>).attributes).toEqual({
        id: 'buy-button', class: 'shop-btn',
      });
      expect(document.querySelector('[data-whatuwish-web-element-picker="overlay"]')).toBeNull();
    } finally {
      dispose();
    }
  });

  it('点击无悬停目标不产生选择；Esc 回传 cancelled 并清理监听', () => {
    const { postMessage, dispose } = loadBootstrap();
    try {
      start('nonce-cancel');
      const target = button();
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      expect(resultCalls(postMessage)).toHaveLength(0);

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const results = resultCalls(postMessage);
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({
        type: PICKER_MESSAGE_RESULT, nonce: 'nonce-cancel', status: 'cancelled',
      });
      expect(document.querySelector('[data-whatuwish-web-element-picker="overlay"]')).toBeNull();
    } finally {
      dispose();
    }
  });

  it('父窗口 cancel 带同 nonce 时回传 cancelled；不同 nonce 不响应', () => {
    const { postMessage, dispose } = loadBootstrap();
    try {
      start('nonce-live');
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: PICKER_MESSAGE_CANCEL, nonce: 'other' }, source: window.parent,
      }));
      expect(resultCalls(postMessage)).toHaveLength(0);

      window.dispatchEvent(new MessageEvent('message', {
        data: { type: PICKER_MESSAGE_CANCEL, nonce: 'nonce-live' }, source: window.parent,
      }));
      expect(resultCalls(postMessage)).toHaveLength(1);
      expect(resultCalls(postMessage)[0]).toMatchObject({ status: 'cancelled', nonce: 'nonce-live' });
    } finally {
      dispose();
    }
  });
});
