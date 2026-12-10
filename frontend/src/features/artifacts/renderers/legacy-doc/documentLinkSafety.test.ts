import { afterEach, describe, expect, it, vi } from 'vitest';
import { installDocumentLinkSafety, sanitizeDocumentHref } from './documentLinkSafety';

describe('sanitizeDocumentHref', () => {
  it('允许 http/https/mailto 与文档内锚点', () => {
    expect(sanitizeDocumentHref('https://example.com/a?b=1')).toBe('https://example.com/a?b=1');
    expect(sanitizeDocumentHref('http://example.com')).toBe('http://example.com');
    expect(sanitizeDocumentHref('mailto:doc@example.com')).toBe('mailto:doc@example.com');
    expect(sanitizeDocumentHref('#section-2')).toBe('#section-2');
  });

  it('拦截 javascript:/data:/file: 与相对路径', () => {
    expect(sanitizeDocumentHref('javascript:alert(1)')).toBeNull();
    expect(sanitizeDocumentHref('JaVaScRiPt:alert(1)')).toBeNull();
    expect(sanitizeDocumentHref('data:text/html,<script>x</script>')).toBeNull();
    expect(sanitizeDocumentHref('file:///C:/secret.txt')).toBeNull();
    expect(sanitizeDocumentHref('relative/path')).toBeNull();
    expect(sanitizeDocumentHref('#')).toBeNull();
  });

  it('拦截控制字符伪装协议', () => {
    expect(sanitizeDocumentHref('java\nscript:alert(1)')).toBeNull();
    expect(sanitizeDocumentHref('java\u0000script:alert(1)')).toBeNull();
  });

  it('非字符串返回 null', () => {
    expect(sanitizeDocumentHref(undefined)).toBeNull();
    expect(sanitizeDocumentHref(42)).toBeNull();
  });
});

describe('installDocumentLinkSafety', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('清理危险 href，外链走 noopener,noreferrer，危险链接点击被阻断', () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const root = document.createElement('div');
    root.innerHTML = `
      <a id="bad" href="javascript:alert(1)">bad</a>
      <a id="good" href="https://example.com/doc">good</a>
      <a id="anchor" href="#part-1">anchor</a>
    `;
    const dispose = installDocumentLinkSafety(root);

    const bad = root.querySelector<HTMLAnchorElement>('#bad')!;
    const good = root.querySelector<HTMLAnchorElement>('#good')!;
    const anchor = root.querySelector<HTMLAnchorElement>('#anchor')!;

    expect(bad.hasAttribute('href')).toBe(false);
    expect(bad).toHaveAttribute('aria-disabled', 'true');
    expect(good).toHaveAttribute('rel', 'noopener noreferrer');
    expect(good).toHaveAttribute('target', '_blank');
    expect(anchor).not.toHaveAttribute('rel');

    bad.click();
    expect(openSpy).not.toHaveBeenCalled();

    good.click();
    expect(openSpy).toHaveBeenCalledWith('https://example.com/doc', '_blank', 'noopener,noreferrer');

    anchor.click();
    expect(openSpy).toHaveBeenCalledTimes(1);

    dispose();
  });

  it('虚拟列表后挂载的链接也会被 MutationObserver 净化', async () => {
    const root = document.createElement('div');
    const dispose = installDocumentLinkSafety(root, () => undefined);

    const late = document.createElement('a');
    late.setAttribute('href', 'javascript:alert(2)');
    root.append(late);

    await Promise.resolve();
    await Promise.resolve();

    expect(late.hasAttribute('href')).toBe(false);
    expect(late).toHaveAttribute('aria-disabled', 'true');
    dispose();
  });

  it('卸载后不再拦截点击', () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const root = document.createElement('div');
    root.innerHTML = '<a id="good" href="https://example.com">good</a>';
    const dispose = installDocumentLinkSafety(root);
    dispose();

    root.querySelector<HTMLAnchorElement>('#good')!.click();
    expect(openSpy).not.toHaveBeenCalled();
  });
});
