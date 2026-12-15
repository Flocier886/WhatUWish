/**
 * T-20261214-193：注入到隔离 iframe（srcDoc）里的网页元素选择 bootstrap。
 *
 * 与 master `webElementPicker/pickerScript.ts` 的差异：
 * - master 通过 `contentWindow` 桥接；本仓 sandbox 无同源权限，改用 postMessage；
 * - 只接受 `event.source === window.parent` 的消息（不信任 origin，sandbox 下为 null）；
 * - 消息：parent → frame `cute-picker:start` / `cute-picker:cancel`；
 *   frame → parent `cute-picker:result`（携带同一 nonce）；
 * - 一次只允许一个 active picker；取消/完成都清理 overlay、监听与全局状态。
 *
 * ⚠️ 函数会通过 `Function.prototype.toString()` 序列化后注入 iframe，
 * 因此必须自包含：不能引用模块作用域里的变量、常量或类型值。
 */

export const WEB_ELEMENT_PICKER_BOOTSTRAP_MARKER = 'data-whatuwish-picker-bootstrap';
export const WEB_ELEMENT_PICKER_BOOTSTRAP_STATE_KEY = '__whatuwishWebElementPicker';

export interface WebElementPickerBootstrapLabels {
  background: string;
  color: string;
  font: string;
}

export interface WebElementPickerBootstrapOptions {
  maxTextChars?: number;
  maxHtmlChars?: number;
  maxAttributeChars?: number;
  labels?: Partial<WebElementPickerBootstrapLabels>;
}

interface ResolvedWebElementPickerBootstrapOptions {
  maxTextChars: number;
  maxHtmlChars: number;
  maxAttributeChars: number;
  labels: WebElementPickerBootstrapLabels;
}

const DEFAULT_BOOTSTRAP_OPTIONS: ResolvedWebElementPickerBootstrapOptions = {
  maxTextChars: 4_000,
  maxHtmlChars: 6_000,
  maxAttributeChars: 500,
  labels: {
    background: '背景',
    color: '颜色',
    font: '字体',
  },
};

function webElementPickerBootstrap(options: ResolvedWebElementPickerBootstrapOptions) {
  const START = 'cute-picker:start';
  const CANCEL = 'cute-picker:cancel';
  const RESULT = 'cute-picker:result';
  const VALIDATE = 'cute-picker:validate';
  const VALIDATION = 'cute-picker:validation';
  const NOTICE = 'cute-picker:notice';
  const stateKey = '__whatuwishWebElementPicker';
  const stateHost = window as unknown as Record<string, unknown>;
  const previous = stateHost[stateKey] as { cancel?: () => void } | undefined;
  previous?.cancel?.();

  type FinishPayload =
    | { status: 'selected'; element: Record<string, unknown> }
    | { status: 'cancelled' }
    | { status: 'error'; message: string };

  let active: {
    nonce: string;
    cancel: () => void;
    validate?: () => { status: 'valid' | 'missing'; message?: string };
  } | null = null;

  const postRaw = (payload: Record<string, unknown>) => {
    try {
      // sandbox 下 origin 为 null；父窗口只校验 source + nonce。
      window.parent.postMessage(payload, '*');
    } catch {
      // 页面已关闭/无父窗口时静默，父窗口会按超时处理。
    }
  };

  const postResult = (nonce: string, payload: FinishPayload) => {
    postRaw({ type: RESULT, nonce, ...payload });
  };

  function startSession(nonce: string, incoming: unknown) {
    if (active) {
      if (active.nonce === nonce) return;
      active.cancel();
    }

    const incomingOptions = (incoming && typeof incoming === 'object' ? incoming : {}) as Record<string, unknown>;
    const incomingLabels = (
      incomingOptions.labels && typeof incomingOptions.labels === 'object'
        ? incomingOptions.labels
        : {}
    ) as Record<string, unknown>;
    const readNumber = (value: unknown, fallback: number) =>
      typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
    const config = {
      maxTextChars: readNumber(incomingOptions.maxTextChars, options.maxTextChars),
      maxHtmlChars: readNumber(incomingOptions.maxHtmlChars, options.maxHtmlChars),
      maxAttributeChars: readNumber(incomingOptions.maxAttributeChars, options.maxAttributeChars),
      keepSelectionOutline: incomingOptions.keepSelectionOutline === true,
      labels: {
        background: typeof incomingLabels.background === 'string'
          ? incomingLabels.background : options.labels.background,
        color: typeof incomingLabels.color === 'string' ? incomingLabels.color : options.labels.color,
        font: typeof incomingLabels.font === 'string' ? incomingLabels.font : options.labels.font,
      },
    };

    const truncate = (value: string | null | undefined, maxLength: number) => {
      const normalized = (value ?? '').replace(/\s+/g, ' ').trim();
      return normalized.length > maxLength ? `${normalized.slice(0, maxLength)}...` : normalized;
    };

    const clampColorChannel = (value: number) => Math.max(0, Math.min(255, Math.round(value)));

    const toHexColor = (red: number, green: number, blue: number) =>
      `#${[red, green, blue]
        .map((channel) => clampColorChannel(channel).toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase()}`;

    const parseAlpha = (value: string | undefined) => {
      if (!value) return 1;
      if (value.endsWith('%')) return Number(value.slice(0, -1)) / 100;
      return Number(value);
    };

    const formatComputedColor = (value: string) => {
      const normalized = value.trim();
      const match =
        /^rgba?\(\s*([0-9.]+)(?:,|\s)+([0-9.]+)(?:,|\s)+([0-9.]+)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/iu.exec(
          normalized,
        );
      if (!match) return normalized;

      const redValue = match[1];
      const greenValue = match[2];
      const blueValue = match[3];
      if (!redValue || !greenValue || !blueValue) return normalized;

      const red = Number(redValue);
      const green = Number(greenValue);
      const blue = Number(blueValue);
      const alpha = parseAlpha(match[4]);
      if ([red, green, blue, alpha].some((channel) => Number.isNaN(channel))) return normalized;
      if (alpha <= 0) return 'transparent';
      return toHexColor(red, green, blue);
    };

    const readStyleSummary = (element: Element) => {
      const style = window.getComputedStyle(element);
      const backgroundColor = formatComputedColor(style.backgroundColor);
      return {
        ...(backgroundColor !== 'transparent' ? { backgroundColor } : {}),
        color: formatComputedColor(style.color),
        display: style.display,
        fontFamily: truncate(style.fontFamily, 160),
        fontSize: style.fontSize,
        fontWeight: style.fontWeight,
      };
    };

    const formatFont = (style: { fontSize?: string; fontFamily?: string }) =>
      truncate([style.fontSize, style.fontFamily].filter(Boolean).join(' '), 96);

    const hasVisibleBackground = (style: { backgroundColor?: string }) =>
      Boolean(style.backgroundColor
        && style.backgroundColor !== 'transparent'
        && style.backgroundColor !== 'rgba(0, 0, 0, 0)');

    const cssEscape = (value: string) => {
      const escape = (window.CSS as { escape?: (input: string) => string } | undefined)?.escape;
      return escape ? escape(value) : value.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
    };

    const readElementText = (element: Element) => {
      if (element instanceof HTMLInputElement) {
        if (element.type.toLowerCase() === 'password') return '[masked password input]';
        return truncate(
          element.getAttribute('aria-label')
            || element.getAttribute('placeholder')
            || element.name
            || element.type,
          config.maxTextChars,
        );
      }
      if (element instanceof HTMLTextAreaElement) {
        return truncate(
          element.getAttribute('aria-label')
            || element.getAttribute('placeholder')
            || element.name
            || 'textarea',
          config.maxTextChars,
        );
      }
      return truncate(
        (element as HTMLElement).innerText || element.textContent,
        config.maxTextChars,
      );
    };

    const getImplicitRole = (element: Element) => {
      const tagName = element.tagName.toLowerCase();
      if (tagName === 'button') return 'button';
      if (tagName === 'a' && element.hasAttribute('href')) return 'link';
      if (tagName === 'img') return 'img';
      if (tagName === 'input') {
        const type = (element.getAttribute('type') ?? 'text').toLowerCase();
        if (type === 'checkbox') return 'checkbox';
        if (type === 'radio') return 'radio';
        if (type === 'range') return 'slider';
        if (type === 'button' || type === 'submit' || type === 'reset') return 'button';
        return 'textbox';
      }
      if (tagName === 'textarea') return 'textbox';
      if (tagName === 'select') return 'combobox';
      if (tagName === 'nav') return 'navigation';
      if (tagName === 'main') return 'main';
      if (tagName === 'form') return 'form';
      if (/^h[1-6]$/u.test(tagName)) return 'heading';
      return '';
    };

    const getAccessibleName = (element: Element) => {
      const labelledBy = element.getAttribute('aria-labelledby');
      if (labelledBy) {
        const label = labelledBy
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? '')
          .join(' ');
        const normalizedLabel = truncate(label, config.maxTextChars);
        if (normalizedLabel) return normalizedLabel;
      }
      return truncate(
        element.getAttribute('aria-label')
          || element.getAttribute('alt')
          || element.getAttribute('title')
          || element.getAttribute('placeholder')
          || readElementText(element),
        config.maxTextChars,
      );
    };

    const getAttributes = (element: Element) => {
      const attributes: Record<string, string> = {};
      for (const attribute of Array.from(element.attributes)) {
        const name = attribute.name.toLowerCase();
        const allowed = name === 'id'
          || name === 'class'
          || name === 'href'
          || name === 'src'
          || name === 'alt'
          || name === 'title'
          || name === 'name'
          || name === 'type'
          || name === 'placeholder'
          || name.startsWith('aria-');
        // 永不采集 value；其它非白名单属性丢弃。
        if (!allowed || name === 'value') continue;
        attributes[name] = truncate(attribute.value, config.maxAttributeChars);
      }
      return attributes;
    };

    const getSelector = (element: Element) => {
      if (element.id) return `#${cssEscape(element.id)}`;
      const parts: string[] = [];
      let current: Element | null = element;
      while (current && current.nodeType === Node.ELEMENT_NODE && parts.length < 8) {
        const tagName = current.tagName.toLowerCase();
        if (current.id) {
          parts.unshift(`${tagName}#${cssEscape(current.id)}`);
          break;
        }
        const currentTagName = current.tagName;
        const classNames = Array.from(current.classList)
          .filter(Boolean)
          .slice(0, 2)
          .map((className) => `.${cssEscape(className)}`)
          .join('');
        let part = `${tagName}${classNames}`;
        const parentElement: Element | null = current.parentElement;
        if (parentElement) {
          const sameTagSiblings = Array.from(parentElement.children).filter(
            (sibling): sibling is Element => sibling instanceof Element && sibling.tagName === currentTagName,
          );
          if (sameTagSiblings.length > 1) {
            part += `:nth-of-type(${sameTagSiblings.indexOf(current) + 1})`;
          }
        }
        parts.unshift(part);
        current = parentElement;
      }
      return parts.join(' > ');
    };

    const getXPath = (element: Element) => {
      const parts: string[] = [];
      let current: Element | null = element;
      while (current && current.nodeType === Node.ELEMENT_NODE && parts.length < 12) {
        const tagName = current.tagName.toLowerCase();
        const currentTagName = current.tagName;
        const parentElement: Element | null = current.parentElement;
        if (!parentElement) {
          parts.unshift(`/${tagName}`);
          break;
        }
        const sameTagSiblings = Array.from(parentElement.children).filter(
          (sibling): sibling is Element => sibling instanceof Element && sibling.tagName === currentTagName,
        );
        parts.unshift(`${tagName}[${sameTagSiblings.indexOf(current) + 1}]`);
        current = parentElement;
      }
      return `/${parts.join('/')}`.replace(/^\/\//u, '/');
    };

    const getNearbyText = (element: Element) => {
      const container = element.closest('article, section, main, form, li, tr, dialog')
        || element.parentElement
        || element;
      return truncate((container as HTMLElement).innerText || container.textContent, config.maxTextChars);
    };

    const getHtmlExcerpt = (element: Element) => {
      const clone = element.cloneNode(true);
      if (!(clone instanceof Element)) return '';
      clone.querySelectorAll('script, style, noscript, template').forEach((node) => node.remove());
      clone.querySelectorAll('input, textarea').forEach((node) => {
        if (node instanceof HTMLInputElement) {
          node.removeAttribute('value');
        }
        if (node instanceof HTMLTextAreaElement) {
          node.textContent = '';
        }
      });
      return truncate(clone.outerHTML, config.maxHtmlChars);
    };

    const rectToPlainObject = (rect: DOMRect) => ({
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    });

    const overlay = document.createElement('div');
    overlay.setAttribute('data-whatuwish-web-element-picker', 'overlay');
    overlay.setAttribute('aria-hidden', 'true');
    Object.assign(overlay.style, {
      background: 'rgba(47, 93, 138, 0.12)',
      border: '2px solid #2f5d8a',
      borderRadius: '4px',
      boxShadow: '0 0 0 9999px rgba(23, 23, 23, 0.08)',
      boxSizing: 'border-box',
      display: 'none',
      left: '0',
      pointerEvents: 'none',
      position: 'fixed',
      top: '0',
      zIndex: '2147483647',
    });

    const label = document.createElement('div');
    label.setAttribute('aria-hidden', 'true');
    Object.assign(label.style, {
      background: '#1f232b',
      borderRadius: '10px',
      boxSizing: 'border-box',
      color: '#ffffff',
      display: 'none',
      font: '11px/1.45 -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif',
      left: '0',
      maxWidth: 'calc(100vw - 16px)',
      minWidth: '180px',
      padding: '9px 11px',
      pointerEvents: 'none',
      position: 'fixed',
      top: '0',
      width: 'min(300px, calc(100vw - 16px))',
      zIndex: '2147483647',
    });

    const liveRegion = document.createElement('div');
    liveRegion.setAttribute('role', 'status');
    liveRegion.setAttribute('aria-live', 'polite');
    Object.assign(liveRegion.style, {
      border: '0',
      clip: 'rect(0 0 0 0)',
      height: '1px',
      margin: '-1px',
      overflow: 'hidden',
      padding: '0',
      position: 'fixed',
      whiteSpace: 'nowrap',
      width: '1px',
    });

    document.documentElement.append(overlay, label, liveRegion);

    let hoveredElement: Element | null = null;
    let retainedElement: Element | null = null;
    let detachRetainedListeners: (() => void) | null = null;
    let noticeShown = false;
    let settled = false;

    const noticeCrossOrigin = () => {
      if (noticeShown) return;
      noticeShown = true;
      postRaw({
        type: NOTICE,
        nonce,
        message: '这个页面区域来自其他站点，无法选择；可以继续选择当前页面。',
      });
    };

    const isFrameElement = (target: EventTarget | null) =>
      target instanceof Element && (target.tagName.toLowerCase() === 'iframe'
        || target.tagName.toLowerCase() === 'frame');

    const removePickerListeners = () => {
      document.removeEventListener('mousemove', handleMouseMove, true);
      document.removeEventListener('click', handleClick, true);
      document.removeEventListener('keydown', handleKeyDown, true);
    };

    const cleanup = () => {
      removePickerListeners();
      overlay.remove();
      label.remove();
      liveRegion.remove();
      document.documentElement.style.cursor = '';
      detachRetainedListeners?.();
      detachRetainedListeners = null;
      retainedElement = null;
      if (stateHost[stateKey] === active) delete stateHost[stateKey];
      active = null;
    };

    const finish = (payload: FinishPayload) => {
      if (settled) return;
      settled = true;
      cleanup();
      postResult(nonce, payload);
    };

    const appendRow = (name: string, value: string | undefined) => {
      if (!value) return;
      const row = document.createElement('div');
      Object.assign(row.style, {
        alignItems: 'baseline',
        columnGap: '16px',
        display: 'grid',
        gridTemplateColumns: 'auto minmax(0, 1fr)',
        minWidth: '0',
      });
      const nameNode = document.createElement('span');
      nameNode.textContent = name;
      Object.assign(nameNode.style, {
        color: 'rgba(255, 255, 255, 0.62)',
        fontSize: '11px',
        minWidth: '0',
        whiteSpace: 'nowrap',
      });
      const valueNode = document.createElement('span');
      valueNode.textContent = value;
      Object.assign(valueNode.style, {
        color: '#ffffff',
        fontFamily: 'ui-monospace, SFMono-Regular, SF Mono, Menlo, Consolas, monospace',
        fontSize: '11px',
        minWidth: '0',
        overflow: 'hidden',
        textAlign: 'right',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      });
      row.append(nameNode, valueNode);
      label.append(row);
    };

    const renderPopover = (target: Element, rect: DOMRect) => {
      const style = readStyleSummary(target);
      label.replaceChildren();
      const header = document.createElement('div');
      Object.assign(header.style, {
        alignItems: 'baseline',
        columnGap: '16px',
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr) auto',
        minWidth: '0',
      });
      const tagNode = document.createElement('span');
      tagNode.textContent = target.tagName.toLowerCase();
      Object.assign(tagNode.style, {
        color: '#ffffff',
        fontSize: '12px',
        fontWeight: '700',
        minWidth: '0',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      });
      const sizeNode = document.createElement('span');
      sizeNode.textContent = `${Math.round(rect.width)}x${Math.round(rect.height)}`;
      Object.assign(sizeNode.style, {
        color: '#ffffff',
        fontFamily: 'ui-monospace, SFMono-Regular, SF Mono, Menlo, Consolas, monospace',
        fontSize: '10px',
        whiteSpace: 'nowrap',
      });
      header.append(tagNode, sizeNode);
      label.append(header);
      appendRow(config.labels.color, style.color);
      if (hasVisibleBackground(style)) appendRow(config.labels.background, style.backgroundColor);
      appendRow(config.labels.font, formatFont(style));
      const nameNode = document.createElement('div');
      nameNode.textContent = getAccessibleName(target) || getSelector(target) || target.tagName.toLowerCase();
      Object.assign(nameNode.style, {
        borderTop: '1px solid rgba(255, 255, 255, 0.14)',
        color: '#ffffff',
        fontSize: '11px',
        marginTop: '6px',
        overflow: 'hidden',
        paddingTop: '6px',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      });
      label.append(nameNode);
    };

    const clampPosition = (value: number, min: number, max: number) =>
      Math.max(min, Math.min(max, value));

    const getPopoverPosition = (rect: DOMRect, labelWidth: number, labelHeight: number) => {
      const padding = 8;
      const gap = 12;
      const maxLeft = Math.max(padding, window.innerWidth - labelWidth - padding);
      const maxTop = Math.max(padding, window.innerHeight - labelHeight - padding);
      const centeredLeft = rect.left + rect.width / 2 - labelWidth / 2;
      const centeredTop = rect.top + rect.height / 2 - labelHeight / 2;
      const candidates = [
        { left: clampPosition(centeredLeft, padding, maxLeft), top: rect.bottom + gap },
        { left: clampPosition(centeredLeft, padding, maxLeft), top: rect.top - labelHeight - gap },
        { left: rect.right + gap, top: clampPosition(centeredTop, padding, maxTop) },
        { left: rect.left - labelWidth - gap, top: clampPosition(centeredTop, padding, maxTop) },
      ];
      const safe = candidates.find((candidate) => candidate.left >= padding
        && candidate.top >= padding
        && candidate.left + labelWidth <= window.innerWidth - padding
        && candidate.top + labelHeight <= window.innerHeight - padding);
      if (safe) return safe;

      const spaces = [
        {
          left: clampPosition(centeredLeft, padding, maxLeft),
          top: clampPosition(rect.bottom + gap, padding, maxTop),
          size: window.innerHeight - rect.bottom - padding,
        },
        {
          left: clampPosition(centeredLeft, padding, maxLeft),
          top: clampPosition(rect.top - labelHeight - gap, padding, maxTop),
          size: rect.top - padding,
        },
        {
          left: clampPosition(rect.right + gap, padding, maxLeft),
          top: clampPosition(centeredTop, padding, maxTop),
          size: window.innerWidth - rect.right - padding,
        },
        {
          left: clampPosition(rect.left - labelWidth - gap, padding, maxLeft),
          top: clampPosition(centeredTop, padding, maxTop),
          size: rect.left - padding,
        },
      ].sort((a, b) => b.size - a.size);
      return spaces[0] ?? { left: padding, top: padding };
    };

    const updateOverlay = (target: Element | null) => {
      if (!target || target === overlay || target === label || label.contains(target)) {
        overlay.style.display = 'none';
        label.style.display = 'none';
        return;
      }
      const rect = target.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        overlay.style.display = 'none';
        label.style.display = 'none';
        return;
      }
      overlay.style.display = 'block';
      overlay.style.left = `${Math.max(0, rect.left)}px`;
      overlay.style.top = `${Math.max(0, rect.top)}px`;
      overlay.style.width = `${rect.width}px`;
      overlay.style.height = `${rect.height}px`;

      label.style.display = 'block';
      renderPopover(target, rect);
      const labelWidth = label.offsetWidth || 220;
      const labelHeight = label.offsetHeight || 80;
      const position = getPopoverPosition(rect, labelWidth, labelHeight);
      label.style.left = `${position.left}px`;
      label.style.top = `${position.top}px`;
    };

    function handleMouseMove(event: MouseEvent) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (isFrameElement(target)) {
        hoveredElement = null;
        updateOverlay(null);
        noticeCrossOrigin();
        return;
      }
      hoveredElement = target;
      updateOverlay(target);
    }

    function collectElement(element: Element) {
      const rect = element.getBoundingClientRect();
      return {
        pageUrl: location.href,
        pageTitle: document.title,
        tagName: element.tagName.toLowerCase(),
        ...(element.getAttribute('role') || getImplicitRole(element)
          ? { role: element.getAttribute('role') || getImplicitRole(element) } : {}),
        ...(getAccessibleName(element) ? { accessibleName: getAccessibleName(element) } : {}),
        ...(getSelector(element) ? { selector: getSelector(element) } : {}),
        ...(getXPath(element) ? { xpath: getXPath(element) } : {}),
        ...(readElementText(element) ? { text: readElementText(element) } : {}),
        ...(getNearbyText(element) ? { nearbyText: getNearbyText(element) } : {}),
        ...(getHtmlExcerpt(element) ? { htmlExcerpt: getHtmlExcerpt(element) } : {}),
        attributes: getAttributes(element),
        rect: rectToPlainObject(rect),
        style: readStyleSummary(element),
        capturedAt: Date.now(),
      };
    }

    const retainSelection = (element: Element) => {
      settled = true;
      retainedElement = element;
      removePickerListeners();
      label.style.display = 'none';
      document.documentElement.style.cursor = '';
      overlay.style.background = 'rgba(47, 93, 138, 0.08)';
      overlay.style.boxShadow = '0 0 0 1px rgba(47, 93, 138, 0.28)';
      const positionRetained = () => {
        if (!retainedElement || !retainedElement.isConnected) {
          overlay.style.display = 'none';
          return;
        }
        const rect = retainedElement.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) {
          overlay.style.display = 'none';
          return;
        }
        overlay.style.display = 'block';
        overlay.style.left = `${Math.max(0, rect.left)}px`;
        overlay.style.top = `${Math.max(0, rect.top)}px`;
        overlay.style.width = `${rect.width}px`;
        overlay.style.height = `${rect.height}px`;
      };
      positionRetained();
      const onScrollOrResize = () => positionRetained();
      window.addEventListener('scroll', onScrollOrResize, true);
      window.addEventListener('resize', onScrollOrResize);
      detachRetainedListeners = () => {
        window.removeEventListener('scroll', onScrollOrResize, true);
        window.removeEventListener('resize', onScrollOrResize);
      };
      active = {
        nonce,
        cancel: () => cleanup(),
        validate: () => {
          if (retainedElement && retainedElement.isConnected) return { status: 'valid' as const };
          return {
            status: 'missing' as const,
            message: '这个元素已从页面中消失，请重新选择。',
          };
        },
      };
      stateHost[stateKey] = active;
    };

    const commitSelection = (target: Element) => {
      const payload = collectElement(target);
      if (config.keepSelectionOutline) {
        retainSelection(target);
        postResult(nonce, { status: 'selected', element: payload });
        return;
      }
      finish({ status: 'selected', element: payload });
    };

    function handleClick(event: MouseEvent) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (isFrameElement(event.target)) {
        noticeCrossOrigin();
        return;
      }
      // 无悬停目标不产生选择，也不退出拾取（与 A 的确认语义一致）。
      if (!hoveredElement) return;
      commitSelection(hoveredElement);
    }

    const selectableElements = () => Array.from(document.querySelectorAll('body *')).filter((element) => {
      if (element === overlay || element === label || element === liveRegion) return false;
      const tagName = element.tagName.toLowerCase();
      if (tagName === 'script' || tagName === 'style' || tagName === 'noscript'
        || tagName === 'template' || tagName === 'iframe' || tagName === 'frame'
        || tagName === 'meta' || tagName === 'link' || tagName === 'title') return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });

    function handleKeyDown(event: KeyboardEvent) {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish({ status: 'cancelled' });
        return;
      }
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable
        || ['input', 'textarea', 'select'].includes(target.tagName.toLowerCase()))) return;
      if (event.key === 'Enter') {
        if (!hoveredElement) return;
        event.preventDefault();
        event.stopPropagation();
        commitSelection(hoveredElement);
        return;
      }
      const delta = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1
        : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0;
      if (delta === 0) return;
      const elements = selectableElements();
      if (elements.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      const currentIndex = hoveredElement ? elements.indexOf(hoveredElement) : -1;
      const nextIndex = (currentIndex + delta + elements.length) % elements.length;
      const next = elements[nextIndex];
      if (!next) return;
      hoveredElement = next;
      updateOverlay(next);
      const tagName = next.tagName.toLowerCase();
      const labelName = getAccessibleName(next) || getSelector(next) || tagName;
      liveRegion.textContent = `已定位 ${tagName} ${labelName}，按 Enter 选择。`;
    }

    const detectCrossOriginFrames = () => {
      const frames = Array.from(document.querySelectorAll('iframe, frame'));
      for (const frame of frames) {
        try {
          const frameDocument = (frame as HTMLIFrameElement).contentDocument;
          if (!frameDocument) noticeCrossOrigin();
        } catch {
          noticeCrossOrigin();
        }
      }
    };

    active = {
      nonce,
      cancel: () => finish({ status: 'cancelled' }),
      validate: () => ({
        status: 'missing' as const,
        message: '这个元素已从页面中消失，请重新选择。',
      }),
    };
    stateHost[stateKey] = active;
    document.documentElement.style.cursor = 'crosshair';
    document.addEventListener('mousemove', handleMouseMove, true);
    document.addEventListener('click', handleClick, true);
    document.addEventListener('keydown', handleKeyDown, true);
    detectCrossOriginFrames();
  }

  const handleMessage = (event: MessageEvent) => {
    // 不信任 origin；只接受父窗口（当前 iframe 的 owner）的消息。
    if (event.source !== window.parent) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    const message = data as Record<string, unknown>;
    if (message.type === CANCEL) {
      if (active && message.nonce === active.nonce) active.cancel();
      return;
    }
    if (message.type === VALIDATE) {
      if (!active || message.nonce !== active.nonce) return;
      const validation = active.validate
        ? active.validate()
        : { status: 'missing' as const, message: '这个元素已从页面中消失，请重新选择。' };
      postRaw({ type: VALIDATION, nonce: message.nonce, ...validation });
      return;
    }
    if (message.type === START && typeof message.nonce === 'string' && message.nonce) {
      try {
        startSession(message.nonce, message.options);
      } catch (error) {
        postResult(message.nonce, {
          status: 'error',
          message: String((error && (error as Error).message) || error || '页面元素选择失败。'),
        });
      }
    }
  };

  window.addEventListener('message', handleMessage);
}

export function buildWebElementPickerBootstrapScript(
  options: WebElementPickerBootstrapOptions = {},
): string {
  const resolved: ResolvedWebElementPickerBootstrapOptions = {
    ...DEFAULT_BOOTSTRAP_OPTIONS,
    ...options,
    labels: {
      ...DEFAULT_BOOTSTRAP_OPTIONS.labels,
      ...options.labels,
    },
  };
  return `/* whatuwish-web-element-picker-bootstrap */\n(${webElementPickerBootstrap.toString()})(${JSON.stringify(resolved)});`;
}
