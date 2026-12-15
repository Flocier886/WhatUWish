import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildWebElementPickerBootstrapScript,
  WEB_ELEMENT_PICKER_BOOTSTRAP_MARKER,
} from './bootstrapScript';
import { PICKER_MESSAGE_CANCEL, PICKER_MESSAGE_NOTICE, PICKER_MESSAGE_RESULT, PICKER_MESSAGE_START, PICKER_MESSAGE_VALIDATE, PICKER_MESSAGE_VALIDATION } from './protocol';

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

  it('T-198 keepSelectionOutline：选中后保留描边；validation 校验元素存在/消失；cancel 清理', () => {
    const { postMessage, dispose } = loadBootstrap();
    try {
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: PICKER_MESSAGE_START, nonce: 'nonce-outline', options: { keepSelectionOutline: true } },
        source: window.parent,
      }));
      const target = button();
      target.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

      const overlay = document.querySelector<HTMLElement>('[data-whatuwish-web-element-picker="overlay"]');
      expect(overlay).not.toBeNull();
      expect(overlay?.style.background).toContain('rgba(47, 93, 138');
      expect(overlay?.style.boxShadow).not.toContain('9999px');
      expect(resultCalls(postMessage)).toHaveLength(1);

      postMessage.mockClear();
      // 伪造 nonce 的 validate 不响应。
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: PICKER_MESSAGE_VALIDATE, nonce: 'forged' }, source: window.parent,
      }));
      expect(postMessage).not.toHaveBeenCalled();

      window.dispatchEvent(new MessageEvent('message', {
        data: { type: PICKER_MESSAGE_VALIDATE, nonce: 'nonce-outline' }, source: window.parent,
      }));
      expect(postMessage.mock.calls.at(-1)?.[0]).toEqual({
        type: PICKER_MESSAGE_VALIDATION, nonce: 'nonce-outline', status: 'valid',
      });

      target.remove();
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: PICKER_MESSAGE_VALIDATE, nonce: 'nonce-outline' }, source: window.parent,
      }));
      expect(postMessage.mock.calls.at(-1)?.[0]).toMatchObject({
        type: PICKER_MESSAGE_VALIDATION, nonce: 'nonce-outline', status: 'missing',
      });

      window.dispatchEvent(new MessageEvent('message', {
        data: { type: PICKER_MESSAGE_CANCEL, nonce: 'nonce-outline' }, source: window.parent,
      }));
      expect(document.querySelector('[data-whatuwish-web-element-picker="overlay"]')).toBeNull();
    } finally {
      dispose();
    }
  });

  it('T-198 键盘定位：方向键循环可选元素并播报，Enter 选择当前元素，Esc 取消', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 10, y: 20, left: 10, top: 20, width: 24, height: 24, right: 34, bottom: 44,
      toJSON: () => ({}),
    } as DOMRect);
    const { postMessage, dispose } = loadBootstrap();
    try {
      start('nonce-keyboard');
      const first = button();
      const second = document.createElement('a');
      second.id = 'second';
      second.textContent = '详情';
      document.body.append(second);

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      const live = document.querySelector('[role="status"][aria-live="polite"]');
      expect(live?.textContent).toContain('已定位');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      const results = resultCalls(postMessage);
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({ status: 'selected', nonce: 'nonce-keyboard' });
      expect((results[0]?.element as Record<string, unknown>).selector).toBe('#buy-button');
      expect(first).toBeInTheDocument();
      expect(second).toBeInTheDocument();
      // 旧断言元素仍在 body 中，随后 Esc 进入新一轮并取消。
      start('nonce-keyboard-2');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      expect(resultCalls(postMessage)[1]).toMatchObject({ status: 'cancelled', nonce: 'nonce-keyboard-2' });
    } finally {
      dispose();
    }
  });

  it('T-198 跨源区域：启动/悬停/点击 iframe 发一次非阻塞 notice，仍可继续选择当前页面', () => {
    const { postMessage, dispose } = loadBootstrap();
    try {
      const frame = document.createElement('iframe');
      Object.defineProperty(frame, 'contentDocument', { get: () => null });
      document.body.append(frame);
      start('nonce-cross');
      const notices = postMessage.mock.calls
        .map(([payload]) => payload as Record<string, unknown>)
        .filter((payload) => payload?.type === PICKER_MESSAGE_NOTICE);
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatchObject({ type: PICKER_MESSAGE_NOTICE, nonce: 'nonce-cross' });
      expect(String(notices[0]?.message)).toContain('其他站点');

      frame.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      frame.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      expect(postMessage.mock.calls
        .map(([payload]) => payload as Record<string, unknown>)
        .filter((payload) => payload?.type === PICKER_MESSAGE_NOTICE)).toHaveLength(1);

      const target = button();
      target.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      expect(resultCalls(postMessage)).toHaveLength(1);
      expect(resultCalls(postMessage)[0]).toMatchObject({ status: 'selected', nonce: 'nonce-cross' });
    } finally {
      dispose();
    }
  });
});
