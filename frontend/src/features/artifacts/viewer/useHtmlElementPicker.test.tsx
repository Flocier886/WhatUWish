import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addWebElementContext,
  createWebElementAttachment,
  type WebElementAttachment,
  type WebElementBudgetOptions,
  type WebElementPayload,
} from '@/features/prompt-contexts/webElementContext';
import {
  WebElementPickerBridgeContext,
  type WebElementPickerBridgeValue,
} from '@/features/web-element-picker/pickerComposerBridge';
import {
  PICKER_REASON_HISTORY,
  PICKER_REASON_OVERSIZE,
  PICKER_REASON_SOURCE,
  PICKER_REASON_UNSAFE,
} from '@/features/web-element-picker/pickerAvailability';
import {
  PICKER_MESSAGE_CANCEL,
  PICKER_MESSAGE_NOTICE,
  PICKER_MESSAGE_RESULT,
  PICKER_MESSAGE_START,
  PICKER_MESSAGE_VALIDATE,
  PICKER_MESSAGE_VALIDATION,
} from '@/features/web-element-picker/protocol';
import { useHtmlElementPicker, type UseHtmlElementPickerInput } from './useHtmlElementPicker';

const baseInput: UseHtmlElementPickerInput = {
  artifactId: 'art-html',
  previewKind: 'html',
  accessAvailable: true,
  historySelected: false,
  viewMode: 'preview',
  previewReady: true,
  contentBytes: 512,
};

function elementPayload(overrides: Partial<WebElementPayload> = {}): WebElementPayload {
  return {
    pageUrl: 'https://shop.example.com/autumn',
    pageTitle: '纸白咖啡',
    tagName: 'button',
    role: 'button',
    accessibleName: '加入购物车',
    selector: '#buy-button',
    text: '加入购物车',
    htmlExcerpt: '<button id="buy-button">加入购物车</button>',
    rect: { x: 10, y: 20, width: 96, height: 38 },
    capturedAt: 1_766_000_000_000,
    ...overrides,
  };
}

function makeFrame(options: { sandbox?: string; connected?: boolean } = {}) {
  const { sandbox = 'allow-scripts', connected = true } = options;
  const postMessage = vi.fn();
  const target = { postMessage } as unknown as Window;
  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', sandbox);
  Object.defineProperty(iframe, 'contentWindow', { value: target, configurable: true });
  if (connected) document.body.append(iframe);
  return { iframe, target, postMessage };
}

interface BridgeHarnessProps {
  initial?: WebElementAttachment[];
  otherContextCount?: number;
  maxSerializedLength?: number;
  children: ReactNode;
  onBridge?: (bridge: WebElementPickerBridgeValue) => void;
}

function BridgeHarness({ initial = [], otherContextCount = 0, maxSerializedLength, children, onBridge }: BridgeHarnessProps) {
  const [elements, setElements] = useState<WebElementAttachment[]>(initial);
  const elementsRef = useRef(elements);
  elementsRef.current = elements;
  const budget = useMemo<WebElementBudgetOptions>(() => ({
    otherContextCount,
    ...(maxSerializedLength === undefined
      ? {}
      : { measureSerializedLength: (next: readonly WebElementAttachment[]) => next.length * maxSerializedLength }),
  }), [maxSerializedLength, otherContextCount]);
  const bridge = useMemo<WebElementPickerBridgeValue>(() => ({
    sessionId: 'session-1',
    webElements: elements,
    evaluateWebElement: (payload) => addWebElementContext(elementsRef.current, payload, budget),
    addWebElement: (payload) => {
      const result = addWebElementContext(elementsRef.current, payload, budget);
      if (result.ok && !result.duplicate && result.attachment) {
        const next = [...elementsRef.current, result.attachment];
        elementsRef.current = next;
        setElements(next);
      }
      return result;
    },
  }), [budget, elements]);
  onBridge?.(bridge);
  return <WebElementPickerBridgeContext.Provider value={bridge}>{children}</WebElementPickerBridgeContext.Provider>;
}

function Harness({
  input = {}, frame,
}: {
  input?: Partial<UseHtmlElementPickerInput>;
  frame?: HTMLIFrameElement | null;
}) {
  const view = useHtmlElementPicker({ ...baseInput, ...input });
  const mount = view.mount;
  useEffect(() => {
    const callback = mount?.onIframeReady;
    if (!callback || !frame) return;
    callback(frame);
    return () => callback(null);
  }, [frame, mount]);
  return <div>
    <div data-testid="actions">{view.entry}</div>
    <div data-testid="preview-mount">{mount ? 'mounted' : 'not-mounted'}</div>
    {view.banner}
    {view.notice}
    {view.reasonBar}
    <div data-testid="dock-host">{view.dock}</div>
    {view.live}
  </div>;
}

function renderPicker({
  input = {}, frame, bridge, provider = true,
}: {
  input?: Partial<UseHtmlElementPickerInput>;
  frame?: HTMLIFrameElement | null;
  bridge?: Omit<BridgeHarnessProps, 'children'>;
  provider?: boolean;
}) {
  const content = <Harness input={input} frame={frame} />;
  return render(provider
    ? <BridgeHarness {...bridge}>{content}</BridgeHarness>
    : content);
}

async function pickElement(frame: ReturnType<typeof makeFrame>, payload = elementPayload()) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: '选择元素' }));
  const startCall = frame.postMessage.mock.calls
    .map(([value]) => value as Record<string, unknown>)
    .find((value) => value?.type === PICKER_MESSAGE_START);
  expect(startCall).toBeTruthy();
  const nonce = String(startCall?.nonce);
  act(() => {
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: PICKER_MESSAGE_RESULT, nonce, status: 'selected', element: payload },
      source: frame.target,
    }));
  });
  await waitFor(() => expect(screen.getByTestId('web-element-picker-dock')).toBeInTheDocument());
  return nonce;
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('useHtmlElementPicker 入口可用性', () => {
  it('非 HTML/非预览/历史版本/未就绪不渲染入口或挂载点', () => {
    renderPicker({ input: { previewKind: 'markdown' } });
    expect(screen.queryByRole('button', { name: /选择元素/ })).not.toBeInTheDocument();
    expect(screen.getByTestId('preview-mount')).toHaveTextContent('not-mounted');
    cleanup();

    renderPicker({ input: { viewMode: 'source' } });
    expect(screen.queryByRole('button', { name: /选择元素/ })).not.toBeInTheDocument();
    expect(screen.getByTestId('web-element-picker-reason')).toHaveTextContent(PICKER_REASON_SOURCE);
    expect(screen.getByTestId('preview-mount')).toHaveTextContent('not-mounted');
    cleanup();

    renderPicker({ input: { historySelected: true } });
    expect(screen.queryByRole('button', { name: /选择元素/ })).not.toBeInTheDocument();
    expect(screen.getByTestId('web-element-picker-reason')).toHaveTextContent(PICKER_REASON_HISTORY);
    cleanup();

    renderPicker({ input: { previewReady: false } });
    expect(screen.queryByRole('button', { name: /选择元素/ })).not.toBeInTheDocument();
  });

  it('无 ChatPage 桥时 HTML 预览不显示入口也不注入 bootstrap', () => {
    renderPicker({ provider: false, input: { previewKind: 'html-slides' } });
    expect(screen.queryByRole('button', { name: /选择元素/ })).not.toBeInTheDocument();
    expect(screen.getByTestId('preview-mount')).toHaveTextContent('not-mounted');
  });

  it('bridge 不可用时入口 disabled + 可读原因（可下载查看）', () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'postMessage');
    Object.defineProperty(window, 'postMessage', { value: undefined, configurable: true });
    try {
      renderPicker({});
      const entry = screen.getByRole('button', { name: '选择元素' });
      expect(entry).toBeDisabled();
      expect(entry).toHaveAttribute('title', expect.stringContaining('不允许注入选择脚本'));
      expect(screen.getByTestId('web-element-picker-reason')).toHaveTextContent('不允许注入选择脚本');
      expect(screen.getByTestId('preview-mount')).toHaveTextContent('not-mounted');
    } finally {
      if (descriptor) Object.defineProperty(window, 'postMessage', descriptor);
    }
  });

  it('sandbox 含 allow-same-origin 时 disabled + 原因，不将其视为安全预览', async () => {
    const { iframe } = makeFrame({ sandbox: 'allow-scripts allow-same-origin' });
    renderPicker({ frame: iframe });
    const entry = screen.getByRole('button', { name: '选择元素' });
    await waitFor(() => expect(entry).toBeDisabled());
    expect(entry).toHaveAttribute('title', PICKER_REASON_UNSAFE);
    expect(screen.getByTestId('web-element-picker-reason')).toHaveTextContent(PICKER_REASON_UNSAFE);
  });

  it('HTML 超过 2MB 时 disabled + 原因且不挂载 bootstrap', () => {
    renderPicker({ input: { contentBytes: 2 * 1024 * 1024 + 1 } });
    const entry = screen.getByRole('button', { name: '选择元素' });
    expect(entry).toBeDisabled();
    expect(entry).toHaveAttribute('title', PICKER_REASON_OVERSIZE);
    expect(screen.getByTestId('web-element-picker-reason')).toHaveTextContent(PICKER_REASON_OVERSIZE);
    expect(screen.getByTestId('preview-mount')).toHaveTextContent('not-mounted');
  });

  it('合法 HTML 预览在 header action slot 渲染唯一入口并请求 bootstrap 挂载', async () => {
    const { iframe } = makeFrame();
    renderPicker({ frame: iframe });
    const entry = screen.getByRole('button', { name: '选择元素' });
    await waitFor(() => expect(entry).toBeEnabled());
    expect(entry).toHaveAttribute('aria-pressed', 'false');
    expect(entry).toHaveAttribute('data-picker-entry', 'true');
    expect(screen.getByTestId('preview-mount')).toHaveTextContent('mounted');
    expect(screen.queryByTestId('web-element-picker-reason')).not.toBeInTheDocument();
  });
});

describe('useHtmlElementPicker 拾取、确认与错误分层', () => {
  it('进入拾取：banner/aria-pressed/start 带一次性 nonce 与保留描边选项；伪造 source/nonce 结果被忽略', async () => {
    const { iframe, target, postMessage } = makeFrame();
    renderPicker({ frame: iframe });
    const entry = screen.getByRole('button', { name: '选择元素' });
    await waitFor(() => expect(entry).toBeEnabled());

    await userEvent.setup().click(entry);
    expect(screen.getByTestId('web-element-picker-banner')).toHaveTextContent('选择网页元素');
    const activeEntry = screen.getByRole('button', { name: '取消选择' });
    expect(activeEntry).toHaveAttribute('aria-pressed', 'true');
    const start = postMessage.mock.calls
      .map(([value]) => value as Record<string, unknown>)
      .find((value) => value?.type === PICKER_MESSAGE_START);
    expect(start).toMatchObject({
      type: PICKER_MESSAGE_START,
      options: { keepSelectionOutline: true },
    });
    const nonce = String(start?.nonce);
    expect(nonce).toMatch(/^picker-/u);

    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: PICKER_MESSAGE_RESULT, nonce, status: 'selected', element: elementPayload() },
        source: window,
      }));
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: PICKER_MESSAGE_RESULT, nonce: 'forged', status: 'selected', element: elementPayload() },
        source: target,
      }));
    });
    expect(screen.queryByTestId('web-element-picker-dock')).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: PICKER_MESSAGE_RESULT, nonce, status: 'selected', element: elementPayload() },
        source: target,
      }));
    });
    const dock = await screen.findByTestId('web-element-picker-dock');
    expect(dock).toHaveTextContent('已选网页元素');
    expect(dock).toHaveTextContent('纸白咖啡');
    expect(dock).toHaveTextContent('#buy-button');
    expect(dock).toHaveTextContent('96×38');
    expect(dock).toHaveTextContent('加入购物车');
    // HTML 摘要默认折叠，不展开占版面；payload 仍保留 htmlExcerpt。
    const details = dock.querySelector('details');
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute('open');
    expect(details).toHaveTextContent('<button id="buy-button">加入购物车</button>');
    expect(screen.getByRole('button', { name: '加入对话' })).toHaveFocus();
    expect(screen.getByTestId('web-element-picker-banner')).toHaveTextContent('已选 1 个元素');
  });

  it('Esc 分层：dock 打开先回拾取（旧选中清理+新 start），再按 Esc 退出并归还焦点；IME 组合不劫持', async () => {
    const frame = makeFrame();
    renderPicker({ frame: frame.iframe });
    const entry = screen.getByRole('button', { name: '选择元素' });
    await waitFor(() => expect(entry).toBeEnabled());
    const firstNonce = await pickElement(frame);
    const beforeEsc = frame.postMessage.mock.calls.length;

    // IME 组合中的 Esc 不关闭 dock。
    act(() => { fireEvent.keyDown(window, { key: 'Escape', isComposing: true }); });
    expect(screen.getByTestId('web-element-picker-dock')).toBeInTheDocument();

    act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    await waitFor(() => expect(screen.queryByTestId('web-element-picker-dock')).not.toBeInTheDocument());
    expect(screen.getByTestId('web-element-picker-banner')).toHaveTextContent('选择网页元素');
    const callsAfterFirstEsc = frame.postMessage.mock.calls
      .slice(beforeEsc)
      .map(([value]) => value as Record<string, unknown>);
    expect(callsAfterFirstEsc[0]).toEqual({ type: PICKER_MESSAGE_CANCEL, nonce: firstNonce });
    expect(callsAfterFirstEsc[1]).toMatchObject({ type: PICKER_MESSAGE_START });
    expect(callsAfterFirstEsc[1]?.nonce).not.toBe(firstNonce);

    act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    await waitFor(() => expect(screen.queryByTestId('web-element-picker-banner')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: '选择元素' })).toHaveFocus();
  });

  it('重新选择发送旧 cancel + 新 start；取消关闭全部 UI 并归还焦点', async () => {
    const frame = makeFrame();
    renderPicker({ frame: frame.iframe });
    const entry = screen.getByRole('button', { name: '选择元素' });
    await waitFor(() => expect(entry).toBeEnabled());
    const firstNonce = await pickElement(frame);
    const user = userEvent.setup();
    const beforeReselect = frame.postMessage.mock.calls.length;
    await user.click(screen.getByRole('button', { name: '重新选择' }));
    const afterReselect = frame.postMessage.mock.calls
      .slice(beforeReselect)
      .map(([value]) => value as Record<string, unknown>);
    expect(afterReselect[0]).toEqual({ type: PICKER_MESSAGE_CANCEL, nonce: firstNonce });
    expect(afterReselect[1]).toMatchObject({ type: PICKER_MESSAGE_START });
    expect(screen.queryByTestId('web-element-picker-dock')).not.toBeInTheDocument();
    expect(screen.getByTestId('web-element-picker-banner')).toHaveTextContent('选择网页元素');

    await user.click(screen.getByRole('button', { name: '退出' }));
    expect(screen.queryByTestId('web-element-picker-banner')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '选择元素' })).toHaveFocus();
  });

  it('跨源提示只接受同 source+nonce，显示可读说明且不结算拾取；frame error 退出并聚焦入口', async () => {
    const frame = makeFrame();
    renderPicker({ frame: frame.iframe });
    const entry = screen.getByRole('button', { name: '选择元素' });
    await waitFor(() => expect(entry).toBeEnabled());
    await userEvent.setup().click(entry);
    const start = frame.postMessage.mock.calls
      .map(([value]) => value as Record<string, unknown>)
      .find((value) => value?.type === PICKER_MESSAGE_START);
    const nonce = String(start?.nonce);

    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: PICKER_MESSAGE_NOTICE, nonce, message: '这个页面区域来自其他站点，无法选择；可以继续选择当前页面。' },
        source: window,
      }));
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: PICKER_MESSAGE_NOTICE, nonce: 'forged', message: '伪造提示' },
        source: frame.target,
      }));
    });
    expect(screen.queryByTestId('web-element-picker-notice')).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: PICKER_MESSAGE_NOTICE, nonce, message: '这个页面区域来自其他站点，无法选择；可以继续选择当前页面。' },
        source: frame.target,
      }));
    });
    expect(screen.getByTestId('web-element-picker-notice')).toHaveTextContent('来自其他站点');
    expect(screen.getByTestId('web-element-picker-banner')).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: PICKER_MESSAGE_RESULT, nonce, status: 'error', message: '预览页面脚本被禁用，无法选择。' },
        source: frame.target,
      }));
    });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('脚本被禁用'));
    expect(screen.queryByTestId('web-element-picker-banner')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '选择元素' })).toHaveFocus();
  });
});

describe('useHtmlElementPicker 确认与统一预算', () => {
  it('重复元素：dock 显示禁用原因、加入对话禁用并聚焦 dock 容器', async () => {
    const existing = createWebElementAttachment(elementPayload(), { inComposer: true });
    const frame = makeFrame();
    renderPicker({ frame: frame.iframe, bridge: { initial: [existing] } });
    await waitFor(() => expect(screen.getByRole('button', { name: '选择元素' })).toBeEnabled());
    await pickElement(frame);

    const warning = screen.getByRole('alert');
    expect(warning).toHaveTextContent('这个元素已经在输入框里');
    expect(screen.getByRole('button', { name: '加入对话' })).toBeDisabled();
    expect(screen.getByTestId('web-element-picker-dock')).toHaveFocus();
  });

  it('24 条总数上限：其他上下文占满时禁用加入并说明合计上限', async () => {
    const frame = makeFrame();
    renderPicker({ frame: frame.iframe, bridge: { otherContextCount: 24 } });
    await waitFor(() => expect(screen.getByRole('button', { name: '选择元素' })).toBeEnabled());
    await pickElement(frame);

    expect(screen.getByRole('alert')).toHaveTextContent('合计最多 24 条');
    expect(screen.getByRole('button', { name: '加入对话' })).toBeDisabled();
    expect(screen.getByTestId('web-element-picker-dock')).toHaveFocus();
  });

  it('24,000 字符序列化上限：禁用加入并说明字符上限', async () => {
    const frame = makeFrame();
    const existing = createWebElementAttachment(elementPayload({ selector: '#existing' }), { inComposer: true });
    renderPicker({
      frame: frame.iframe,
      bridge: { initial: [existing], maxSerializedLength: 13_000 },
    });
    await waitFor(() => expect(screen.getByRole('button', { name: '选择元素' })).toBeEnabled());
    await pickElement(frame);

    // 新元素加入后 2 * 13000 > 24000（已有 1 条 + 新 1 条）。
    expect(screen.getByRole('alert')).toHaveTextContent('24,000 字符');
    expect(screen.getByRole('button', { name: '加入对话' })).toBeDisabled();
    expect(screen.getByTestId('web-element-picker-dock')).toHaveFocus();
  });

  it('不暴露或存储正文/storageKey/token 到浏览器存储', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const frame = makeFrame();
    renderPicker({ frame: frame.iframe });
    await waitFor(() => expect(screen.getByRole('button', { name: '选择元素' })).toBeEnabled());
    await pickElement(frame, elementPayload({ pageUrl: 'https://shop.example.com/a?token=secret#frag' }));
    const validationPromise = userEvent.setup().click(screen.getByRole('button', { name: '加入对话' }));
    await waitFor(() => expect(frame.postMessage.mock.calls
      .some(([value]) => (value as Record<string, unknown>)?.type === PICKER_MESSAGE_VALIDATE)).toBe(true));
    const validate = frame.postMessage.mock.calls
      .map(([value]) => value as Record<string, unknown>)
      .find((value) => value?.type === PICKER_MESSAGE_VALIDATE);
    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: PICKER_MESSAGE_VALIDATION, nonce: String(validate?.nonce), status: 'valid' },
        source: frame.target,
      }));
    });
    await validationPromise;
    await waitFor(() => expect(screen.queryByTestId('web-element-picker-dock')).not.toBeInTheDocument());
    expect(setItem).not.toHaveBeenCalled();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it('加入前校验元素是否仍在页面：校验 missing 时显示原因、不加入、不关闭 dock', async () => {
    const frame = makeFrame();
    const addSpy = vi.fn();
    const initial = createWebElementAttachment(elementPayload({ selector: '#other' }), { inComposer: true });
    render(
      <WebElementPickerBridgeContext.Provider value={{
        webElements: [],
        evaluateWebElement: (payload) => addWebElementContext([initial], payload),
        addWebElement: (payload) => {
          addSpy();
          return addWebElementContext([initial], payload);
        },
      }}>
        <Harness input={{}} frame={frame.iframe} />
      </WebElementPickerBridgeContext.Provider>,
    );
    await waitFor(() => expect(screen.getByRole('button', { name: '选择元素' })).toBeEnabled());
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '选择元素' }));
    const start = frame.postMessage.mock.calls
      .map(([value]) => value as Record<string, unknown>)
      .find((value) => value?.type === PICKER_MESSAGE_START);
    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: PICKER_MESSAGE_RESULT, nonce: String(start?.nonce), status: 'selected', element: elementPayload() },
        source: frame.target,
      }));
    });
    await screen.findByTestId('web-element-picker-dock');
    await user.click(screen.getByRole('button', { name: '加入对话' }));
    await waitFor(() => expect(frame.postMessage.mock.calls
      .some(([value]) => (value as Record<string, unknown>)?.type === PICKER_MESSAGE_VALIDATE)).toBe(true));
    const validate = frame.postMessage.mock.calls
      .map(([value]) => value as Record<string, unknown>)
      .find((value) => value?.type === PICKER_MESSAGE_VALIDATE);
    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        data: {
          type: PICKER_MESSAGE_VALIDATION, nonce: String(validate?.nonce), status: 'missing',
          message: '这个元素已从页面中消失，请重新选择。',
        },
        source: frame.target,
      }));
    });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('这个元素已从页面中消失'));
    expect(addSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId('web-element-picker-dock')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '加入对话' })).toBeDisabled();
  });

  it('校验通过后加入成功：关闭 dock、清描边、播报并归还焦点到入口', async () => {
    const frame = makeFrame();
    let bridge: WebElementPickerBridgeValue | undefined;
    render(
      <BridgeHarness onBridge={(value) => { bridge = value; }}>
        <Harness input={{}} frame={frame.iframe} />
      </BridgeHarness>,
    );
    await waitFor(() => expect(screen.getByRole('button', { name: '选择元素' })).toBeEnabled());
    await pickElement(frame);
    const user = userEvent.setup();
    const beforeAdd = frame.postMessage.mock.calls.length;
    await user.click(screen.getByRole('button', { name: '加入对话' }));
    await waitFor(() => expect(frame.postMessage.mock.calls.slice(beforeAdd)
      .some(([value]) => (value as Record<string, unknown>)?.type === PICKER_MESSAGE_VALIDATE)).toBe(true));
    const validate = frame.postMessage.mock.calls.slice(beforeAdd)
      .map(([value]) => value as Record<string, unknown>)
      .find((value) => value?.type === PICKER_MESSAGE_VALIDATE);
    act(() => {
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: PICKER_MESSAGE_VALIDATION, nonce: String(validate?.nonce), status: 'valid' },
        source: frame.target,
      }));
    });
    await waitFor(() => expect(screen.queryByTestId('web-element-picker-dock')).not.toBeInTheDocument());
    expect(bridge?.webElements).toHaveLength(1);
    expect(bridge?.webElements[0]?.selector).toBe('#buy-button');
    expect(bridge?.webElements[0]?.inComposer).toBe(true);
    expect(frame.postMessage.mock.calls.slice(beforeAdd)
      .some(([value]) => (value as Record<string, unknown>)?.type === PICKER_MESSAGE_CANCEL)).toBe(true);
    expect(screen.getByRole('button', { name: '选择元素' })).toHaveFocus();
    expect(document.body.textContent).toContain('已加入 1 个网页元素：button 加入购物车。');
    expect(screen.queryByTestId('web-element-picker-banner')).not.toBeInTheDocument();
  });
});

describe('T-20261215-221 D2/D4/D5 修正', () => {
  it('D2：长文本摘要可键盘聚焦（tabIndex=0 + 可访问名称），不破坏初始“加入对话”焦点与 dock Esc', async () => {
    const frame = makeFrame();
    renderPicker({ frame: frame.iframe });
    await waitFor(() => expect(screen.getByRole('button', { name: '选择元素' })).toBeEnabled());
    const longText = `长文本开头 ${'段'.repeat(3_900)} 结尾`;
    await pickElement(frame, elementPayload({ text: longText }));

    const summary = screen.getByRole('group', { name: '文本摘要' });
    expect(summary).toHaveAttribute('tabindex', '0');
    expect(summary).toHaveTextContent('长文本开头');
    expect(summary.textContent).toContain('…');
    const addButton = screen.getByRole('button', { name: '加入对话' });
    expect(addButton).toHaveFocus();

    summary.focus();
    expect(summary).toHaveFocus();
    const htmlSummary = screen.getByLabelText('HTML 摘要');
    expect(htmlSummary).toHaveAttribute('tabindex', '0');

    act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    await waitFor(() => expect(screen.queryByTestId('web-element-picker-dock')).not.toBeInTheDocument());
    expect(screen.getByTestId('web-element-picker-banner')).toHaveTextContent('选择网页元素');
  });

  it('D4：dock 打开聚焦“加入对话”使用 preventScroll，避免把宿主/选中元素滚出可视区', async () => {
    const focusCalls: Array<{ element: HTMLElement; options?: FocusOptions }> = [];
    const originalFocus = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function focusSpy(this: HTMLElement, options?: FocusOptions) {
      focusCalls.push({ element: this, options });
      return originalFocus.call(this, options);
    });
    const frame = makeFrame();
    renderPicker({ frame: frame.iframe });
    await waitFor(() => expect(screen.getByRole('button', { name: '选择元素' })).toBeEnabled());
    await pickElement(frame);

    const addButton = screen.getByRole('button', { name: '加入对话' });
    expect(addButton).toHaveFocus();
    const addFocus = focusCalls.find((call) => call.element === addButton);
    expect(addFocus).toBeDefined();
    expect(addFocus?.options).toEqual({ preventScroll: true });
    // 重新选择/取消等焦点归还同样不滚动宿主。
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '取消' }));
    const entry = screen.getByRole('button', { name: '选择元素' });
    expect(entry).toHaveFocus();
    expect(focusCalls.some((call) => call.element.textContent?.includes('选择')
      && call.options?.preventScroll === true)).toBe(true);
  });

  it('D4：阻塞态聚焦 dock 容器同样使用 preventScroll', async () => {
    const focusCalls: Array<{ element: HTMLElement; options?: FocusOptions }> = [];
    const originalFocus = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function focusSpy(this: HTMLElement, options?: FocusOptions) {
      focusCalls.push({ element: this, options });
      return originalFocus.call(this, options);
    });
    const existing = createWebElementAttachment(elementPayload(), { inComposer: true });
    const frame = makeFrame();
    renderPicker({ frame: frame.iframe, bridge: { initial: [existing] } });
    await waitFor(() => expect(screen.getByRole('button', { name: '选择元素' })).toBeEnabled());
    await pickElement(frame);

    const dock = screen.getByTestId('web-element-picker-dock');
    expect(dock).toHaveFocus();
    expect(focusCalls.find((call) => call.element === dock)?.options).toEqual({ preventScroll: true });
  });

  it('D5：dock 页面字段显示 pageTitle；无标题且 about:srcdoc 回退“当前页面”', async () => {
    const frame = makeFrame();
    renderPicker({ frame: frame.iframe });
    await waitFor(() => expect(screen.getByRole('button', { name: '选择元素' })).toBeEnabled());
    await pickElement(frame, elementPayload({
      pageTitle: '纸白咖啡 · 秋日上新',
      pageUrl: 'about:srcdoc',
    }));
    let pageField = screen.getByText('页面').closest('div');
    expect(pageField).toHaveTextContent('纸白咖啡 · 秋日上新');
    expect(pageField?.querySelector('dd')).toHaveAttribute('title', '纸白咖啡 · 秋日上新');
    expect(screen.getByTestId('web-element-picker-dock').textContent).not.toContain('about:srcdoc');

    cleanup();
    const secondFrame = makeFrame();
    renderPicker({ frame: secondFrame.iframe });
    await waitFor(() => expect(screen.getByRole('button', { name: '选择元素' })).toBeEnabled());
    await pickElement(secondFrame, elementPayload({
      pageTitle: '',
      pageUrl: 'about:srcdoc',
    }));
    pageField = screen.getByText('页面').closest('div');
    expect(pageField).toHaveTextContent('当前页面');
    expect(pageField?.querySelector('dd')).toHaveAttribute('title', '当前页面');
    expect(screen.getByTestId('web-element-picker-dock').innerHTML).not.toContain('about:srcdoc');
  });
});

describe('T-20261215-224 D4 可见覆盖层与长名称截断', () => {
  it('D4：工作区 overlay 标记 + 桌面 fixed 覆盖层 CSS；打开不调用滚动宿主 API，焦点落在可见主操作', async () => {
    const scrollIntoView = vi.fn();
    const scrollIntoViewDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      value: scrollIntoView, configurable: true, writable: true,
    });
    const windowScrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const windowScrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    try {
      const frame = makeFrame();
      renderPicker({ frame: frame.iframe, input: { dockOverlay: true } });
      await waitFor(() => expect(screen.getByRole('button', { name: '选择元素' })).toBeEnabled());
      const longName = `超长名称${'甲'.repeat(4000)}`;
      await pickElement(frame, elementPayload({ accessibleName: longName }));

      const dock = screen.getByTestId('web-element-picker-dock');
      expect(dock).toHaveAttribute('data-dock-placement', 'viewport-overlay');
      const addButton = screen.getByRole('button', { name: '加入对话' });
      expect(addButton).toHaveFocus();
      expect(scrollIntoView).not.toHaveBeenCalled();
      expect(windowScrollTo).not.toHaveBeenCalled();
      expect(windowScrollBy).not.toHaveBeenCalled();

      // P2-1：超长名称保留完整 DOM/title，但用 line-clamp 限制视觉高度，不再挤扁摘要或主操作。
      const nameField = screen.getByText('名称').closest('div');
      const nameValue = nameField?.querySelector('dd');
      expect(nameValue?.textContent).toContain('超长名称');
      expect(nameValue?.textContent?.length).toBeGreaterThan(100);
      expect(nameValue).toHaveAttribute('title', nameValue?.textContent ?? '');
      expect(screen.getByRole('group', { name: '文本摘要' })).toBeInTheDocument();

      const css = readFileSync('src/features/web-element-picker/WebElementPickerUi.module.css', 'utf8');
      const desktopStart = css.indexOf('@media (min-width: 641px)');
      const mobileStart = css.indexOf('@media (max-width: 640px)');
      expect(desktopStart).toBeGreaterThan(-1);
      expect(mobileStart).toBeGreaterThan(desktopStart);
      const desktopBlock = css.slice(desktopStart, mobileStart);
      const mobileBlock = css.slice(mobileStart);
      expect(desktopBlock).toMatch(/\.dockOverlay\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?right:\s*19px;[\s\S]*?bottom:\s*18px;[\s\S]*?width:\s*calc\(100cqi - 38px\);[\s\S]*?max-height:\s*min\(44vh, 360px\);/);
      expect(desktopBlock).not.toContain('.dockActions');
      expect(mobileBlock).not.toContain('.dockOverlay');
      expect(mobileBlock).toMatch(/\.dock\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?left:\s*0;[\s\S]*?right:\s*0;[\s\S]*?bottom:\s*0;[\s\S]*?max-height:\s*56vh;/);
      expect(css).toMatch(/\.dockActions\s*\{[\s\S]*?position:\s*sticky;[\s\S]*?bottom:\s*0;[\s\S]*?border-top:\s*1px solid var\(--line\);/);
      expect(css).toMatch(/\.clampedValue\s*\{[\s\S]*?-webkit-line-clamp:\s*2;[\s\S]*?overflow:\s*hidden;/);
      expect(css).toMatch(/\.textSummary\s*\{[\s\S]*?flex:\s*0 0 auto;[\s\S]*?overflow:\s*auto;/);
      expect(css).toMatch(/\.dock:focus\s*\{\s*outline:\s*none;\s*outline-width:\s*0;\s*\}/);
      expect(css).toMatch(/\.dock:focus-visible\s*\{[^}]*outline:\s*none;[^}]*box-shadow:\s*var\(--focus-shadow-inset\);/);
      expect(css).toMatch(/\.secondary:focus-visible\s*\{[^}]*outline:\s*none;[^}]*box-shadow:\s*var\(--focus-shadow\);/);
      expect(css).toMatch(/\.primary:focus-visible\s*\{[^}]*outline:\s*none;[^}]*box-shadow:\s*var\(--focus-shadow-on-fill\);/);
    } finally {
      if (scrollIntoViewDescriptor) {
        Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scrollIntoViewDescriptor);
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
      }
    }
  });

  it('D4：默认 flow 模式（Shell/内嵌）仍可渲染 flow 标记', async () => {
    const frame = makeFrame();
    renderPicker({ frame: frame.iframe });
    await waitFor(() => expect(screen.getByRole('button', { name: '选择元素' })).toBeEnabled());
    await pickElement(frame);
    expect(screen.getByTestId('web-element-picker-dock')).toHaveAttribute('data-dock-placement', 'flow');
  });
});
