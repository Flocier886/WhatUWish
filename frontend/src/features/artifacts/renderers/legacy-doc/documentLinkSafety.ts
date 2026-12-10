/**
 * 旧版 Word 预览内的超链接安全收口（基于 master `lib/office/documentLinkSafety.ts`）。
 *
 * 文档链接来自不受信任的 OOXML relationship / 文档内容，renderer 会把
 * `<a href>` 原样写进 DOM，因此必须二次净化：
 * - 只允许 http(s) 外链、mailto 和文档内锚点；
 * - 控制字符（可把 `java\nscript:` 伪装成普通协议）一律拒绝；
 * - `javascript:` / `data:` / `file:` 等协议降级为不可点击文本；
 * - 外链点击统一走 `window.open(url, "_blank", "noopener,noreferrer")`，
 *   禁止在预览容器内直接导航。
 *
 * 任务卡 §6 明确列出 mailto 为安全协议，故在 master 的 http/https 白名单上补入 mailto。
 */

const ALLOWED_EXTERNAL_SCHEMES = new Set(['http:', 'https:', 'mailto:']);

export function sanitizeDocumentHref(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const href = value.trim();
  if (!href) {
    return null;
  }

  // 逐字符判断，避免安全正则触发 lint 的 no-control-regex；控制字符直接拒绝。
  for (const character of href) {
    const codePoint = character.codePointAt(0);
    if (
      codePoint !== undefined
      && (codePoint <= 0x1f || (codePoint >= 0x7f && codePoint <= 0x9f))
    ) {
      return null;
    }
  }

  if (href.startsWith('#')) {
    return href.length > 1 && !/[\s<>"']/u.test(href) ? href : null;
  }

  const scheme = href.match(/^([a-z][a-z0-9+.-]*):/iu)?.[1]?.toLowerCase();
  if (!scheme) {
    return null;
  }
  if (scheme !== 'http' && scheme !== 'https' && scheme !== 'mailto') {
    return null;
  }

  try {
    const parsed = new URL(href);
    return ALLOWED_EXTERNAL_SCHEMES.has(parsed.protocol) ? href : null;
  } catch {
    return null;
  }
}

const DOCUMENT_LINK_SELECTOR = 'a[href], a[xlink\\:href]';

function sanitizeDocumentLinkElement(element: Element): void {
  for (const attribute of ['href', 'xlink:href'] as const) {
    const value = element.getAttribute(attribute);
    if (value === null) {
      continue;
    }

    const safeHref = sanitizeDocumentHref(value);
    if (safeHref === null) {
      element.removeAttribute(attribute);
      if (element instanceof HTMLElement && element.tagName === 'A') {
        element.setAttribute('aria-disabled', 'true');
      }
      continue;
    }

    if (safeHref !== value) {
      element.setAttribute(attribute, safeHref);
    }

    // 外链在 DOM 层也显式带上 noopener/noreferrer：即使点击被中键/辅助技术
    // 以默认行为打开，也不会把预览页放进 opener 链或泄露 referrer。
    if (!safeHref.startsWith('#')) {
      element.setAttribute('rel', 'noopener noreferrer');
      element.setAttribute('target', '_blank');
    }
  }
}

function sanitizeDocumentLinks(root: ParentNode): void {
  if (root instanceof Element && root.matches(DOCUMENT_LINK_SELECTOR)) {
    sanitizeDocumentLinkElement(root);
  }
  root.querySelectorAll(DOCUMENT_LINK_SELECTOR).forEach(sanitizeDocumentLinkElement);
}

/**
 * 为文档挂载点安装 DOM 净化和点击阻断；返回卸载函数。
 *
 * 传 `onOpenBrowserUrl` 时由宿主决定外部打开方式；默认使用
 * `window.open(..., "noopener,noreferrer")`，绝不直接导航预览容器。
 */
export function installDocumentLinkSafety(
  root: HTMLElement,
  onOpenBrowserUrl?: (url: string) => void,
): () => void {
  const openUrl = onOpenBrowserUrl
    ?? ((url: string) => {
      window.open(url, '_blank', 'noopener,noreferrer');
    });

  const handleClick = (event: Event) => {
    const target = event.target instanceof Element ? event.target.closest('a') : null;
    if (!target) {
      return;
    }

    const safeHref = sanitizeDocumentHref(
      target.getAttribute('href') ?? target.getAttribute('xlink:href'),
    );
    if (safeHref === null) {
      event.preventDefault();
      return;
    }
    if (safeHref.startsWith('#')) {
      return;
    }

    // 外链不能直接导航主 renderer；统一交给受控入口。
    event.preventDefault();
    openUrl(safeHref);
  };

  sanitizeDocumentLinks(root);
  // capture 阶段先于第三方 renderer 可能注册的冒泡 handler，避免导航抢先发生。
  root.addEventListener('click', handleClick, true);
  const observer = typeof MutationObserver === 'undefined'
    ? null
    : new MutationObserver((records) => {
      const addedRoots = new Set<ParentNode>();
      for (const record of records) {
        if (record.type === 'attributes' && record.target instanceof Element) {
          sanitizeDocumentLinkElement(record.target);
          continue;
        }
        for (const addedNode of record.addedNodes) {
          if (addedNode instanceof Element || addedNode instanceof DocumentFragment) {
            addedRoots.add(addedNode);
          }
        }
      }
      // 虚拟列表会分批挂载；只扫描新增子树，避免大文档重复 O(全树) 查询。
      addedRoots.forEach(sanitizeDocumentLinks);
    });
  observer?.observe(root, {
    attributeFilter: ['href', 'xlink:href'],
    attributes: true,
    childList: true,
    subtree: true,
  });

  return () => {
    observer?.disconnect();
    root.removeEventListener('click', handleClick, true);
  };
}
