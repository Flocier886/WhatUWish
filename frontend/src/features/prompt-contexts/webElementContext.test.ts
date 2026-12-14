import { describe, expect, it } from 'vitest';
import {
  addWebElementContext,
  buildPromptWithWebElementContexts,
  createWebElementAttachment,
  MAX_WEB_ELEMENT_MARKDOWN_FIELD_CHARS,
  parsePromptWebElementContexts,
  sanitizeWebElementPayload,
  serializedWebElementContextLength,
  webElementKey,
  type WebElementAttachment,
  type WebElementPayload,
} from './webElementContext';
import { MAX_PROMPT_CONTEXT_COUNT, MAX_PROMPT_CONTEXT_TOTAL_CHARS } from './conversationSelectionContext';

function payload(overrides: Partial<WebElementPayload> = {}): WebElementPayload {
  return {
    pageUrl: 'https://shop.example.com/autumn?token=abc#buy',
    pageTitle: '纸白咖啡 · 秋日上新',
    tagName: 'button',
    role: 'button',
    accessibleName: '加入购物车',
    selector: '#buy-button',
    xpath: '/html[1]/body[1]/section[2]/button[1]',
    text: '加入购物车',
    nearbyText: '秋日上新 · 手冲咖啡礼盒',
    htmlExcerpt: '<button class="shop-btn" type="button" id="buy-button">加入购物车</button>',
    attributes: { id: 'buy-button', class: 'shop-btn', 'aria-label': '加入购物车' },
    rect: { x: 120.4, y: 340.6, width: 96.2, height: 38.4 },
    style: {
      color: '#FFFDF9', backgroundColor: '#2B241B', fontFamily: 'Instrument Sans',
      fontSize: '12px', fontWeight: '600', display: 'inline-block',
    },
    capturedAt: 1_766_000_000_000,
    ...overrides,
  };
}

function attachment(overrides: Partial<WebElementPayload> = {}): WebElementAttachment {
  return createWebElementAttachment(payload(overrides), { inComposer: true });
}

describe('webElementContext 协议', () => {
  it('序列化字段/顺序与 master 尾块一致，UI-only 字段与 capturedAt 不进入尾块', () => {
    const element = attachment({ id: 'ui-only-id' });
    const serialized = buildPromptWithWebElementContexts('请按这个按钮调整样式', [element]);

    expect(serialized).toBe([
      '请按这个按钮调整样式',
      '',
      '# Web page elements:',
      '',
      '## Element 1',
      'URL: https://shop.example.com/autumn?token=abc#buy',
      'Title: 纸白咖啡 · 秋日上新',
      'Tag: button',
      'Role: button',
      'Accessible name: 加入购物车',
      'Selector: #buy-button',
      'XPath: /html[1]/body[1]/section[2]/button[1]',
      'Attributes: id="buy-button" class="shop-btn" aria-label="加入购物车"',
      'Color: #FFFDF9',
      'Background: #2B241B',
      'Font: 12px Instrument Sans',
      'Font weight: 600',
      'Display: inline-block',
      'Rect: x=120, y=341, width=96, height=38',
      '',
      'Text:',
      '```',
      '加入购物车',
      '```',
      '',
      'Nearby context:',
      '```',
      '秋日上新 · 手冲咖啡礼盒',
      '```',
      '',
      'HTML excerpt:',
      '```html',
      '<button class="shop-btn" type="button" id="buy-button">加入购物车</button>',
      '```',
    ].join('\n'));
    expect(serialized).not.toContain('ui-only-id');
    expect(serialized).not.toContain('capturedAt');
    expect(serialized).not.toContain('inComposer');
    expect(serialized).not.toContain('sourceFrameLabel');
  });

  it('空正文 + 仅网页元素只输出尾块；URL query/fragment 按 master 原样保留', () => {
    const serialized = buildPromptWithWebElementContexts('', [attachment()]);
    expect(serialized.startsWith('# Web page elements:\n\n## Element 1\n')).toBe(true);
    expect(serialized).toContain('URL: https://shop.example.com/autumn?token=abc#buy');
  });

  it('序列化 → 解析 → 再序列化往返稳定（含 Attributes/Rect/样式）', () => {
    const first = buildPromptWithWebElementContexts('正文', [attachment()]);
    const parsed = parsePromptWebElementContexts(first);
    expect(parsed.visibleContent).toBe('正文');
    expect(parsed.webElementContexts).toHaveLength(1);
    expect(parsed.webElementContexts[0]).toMatchObject({
      pageUrl: 'https://shop.example.com/autumn?token=abc#buy',
      pageTitle: '纸白咖啡 · 秋日上新',
      tagName: 'button',
      role: 'button',
      accessibleName: '加入购物车',
      selector: '#buy-button',
      xpath: '/html[1]/body[1]/section[2]/button[1]',
      text: '加入购物车',
      nearbyText: '秋日上新 · 手冲咖啡礼盒',
      attributes: { id: 'buy-button', class: 'shop-btn', 'aria-label': '加入购物车' },
      rect: { x: 120, y: 341, width: 96, height: 38 },
    });
    expect(buildPromptWithWebElementContexts('正文', parsed.webElementContexts)).toBe(first);
  });

  it('多条元素按 Element 1/2 编号，空行分隔', () => {
    const first = attachment({ selector: '#a', text: 'A' });
    const second = attachment({ selector: '#b', text: 'B' });
    const serialized = buildPromptWithWebElementContexts('', [first, second]);
    expect(serialized).toContain('## Element 1\n');
    expect(serialized).toContain('## Element 2\n');
    expect(serialized.indexOf('## Element 2')).toBeGreaterThan(serialized.indexOf('## Element 1'));
  });

  it('坏结构整体回退原文，不吞用户正文', () => {
    const broken = '正文\n\n# Web page elements:\n\n## Element 1\nTitle: 只有标题\n';
    expect(parsePromptWebElementContexts(broken)).toEqual({ visibleContent: broken, webElementContexts: [] });
    expect(parsePromptWebElementContexts('普通正文')).toEqual({
      visibleContent: '普通正文', webElementContexts: [],
    });
  });

  it('单字段超过 8,000 字符时序列化追加 [truncated]', () => {
    const longText = 'x'.repeat(MAX_WEB_ELEMENT_MARKDOWN_FIELD_CHARS + 20);
    const serialized = buildPromptWithWebElementContexts('', [attachment({ text: longText })]);
    expect(serialized).toContain('[truncated]');
  });
});

describe('webElementContext 清洗与去重', () => {
  it('不采集 password value/脚本样式；密码文本固定掩码；属性只保留白名单', () => {
    const sanitized = sanitizeWebElementPayload({
      ...payload({
        tagName: 'INPUT',
        text: 'hunter2',
        htmlExcerpt: '<input type="password" value="hunter2"><script>steal()</script><style>.x{}</style>',
        attributes: { type: 'password', value: 'hunter2', onclick: 'steal()', 'aria-label': '密码' },
      }),
      nearbyText: 'hunter2 附近',
    });
    expect(sanitized).not.toBeNull();
    expect(sanitized?.text).toBe('[masked password input]');
    expect(sanitized?.nearbyText).toBeUndefined();
    expect(sanitized?.attributes).toEqual({ type: 'password', 'aria-label': '密码' });
    expect(sanitized?.htmlExcerpt).not.toContain('hunter2');
    expect(sanitized?.htmlExcerpt).not.toContain('script');
    expect(sanitized?.htmlExcerpt).not.toContain('style');

    const serialized = buildPromptWithWebElementContexts('', [createWebElementAttachment(sanitized!)]);
    expect(serialized).not.toContain('hunter2');
    expect(serialized).toContain('[masked password input]');
  });

  it('结构不完整拒绝加入并给出可读原因', () => {
    const result = addWebElementContext([], { pageUrl: '', tagName: 'button' });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('数据不完整');
  });

  it('重复元素按 pageUrl + selector + tagName + text 去重，不重复计数', () => {
    const current = [attachment({ selector: '#same' })];
    const result = addWebElementContext(current, payload({ selector: '#same' }));
    expect(result).toMatchObject({ ok: true, duplicate: true });
    expect(result.attachment).toBeUndefined();
    expect(webElementKey(current[0])).toBe(webElementKey(payload({ selector: '#same' })));
  });

  it('24 条上限拒绝第 25 个并说明，不截断已有上下文', () => {
    const current = Array.from({ length: MAX_PROMPT_CONTEXT_COUNT }, (_, index) =>
      attachment({ selector: `#item-${index}`, text: `第 ${index} 个` }));
    const result = addWebElementContext(current, payload({ selector: '#overflow', text: '第 25 个' }));
    expect(result.ok).toBe(false);
    expect(result.message).toContain('最多 24 条');
    expect(current).toHaveLength(MAX_PROMPT_CONTEXT_COUNT);
    expect(result.attachment).toBeUndefined();
  });

  it('24,000 字符上限按空正文序列化长度拒绝，不截断元素', () => {
    const bulky = (selector: string, char: string) => attachment({
      selector,
      text: char.repeat(4_000),
      nearbyText: char.repeat(4_000),
      htmlExcerpt: `<div>${char.repeat(6_000)}</div>`,
      attributes: {},
      style: {},
      rect: undefined,
    });
    const current = [bulky('#first', 'x')];
    expect(serializedWebElementContextLength(current)).toBeGreaterThan(MAX_PROMPT_CONTEXT_TOTAL_CHARS / 2);
    const result = addWebElementContext(current, payload({
      selector: '#second',
      text: 'y'.repeat(4_000),
      nearbyText: 'y'.repeat(4_000),
      htmlExcerpt: `<div>${'y'.repeat(6_000)}</div>`,
      attributes: {},
      style: {},
      rect: undefined,
    }));
    expect(result.ok).toBe(false);
    expect(result.message).toContain('24,000 字符');
    expect(current).toHaveLength(1);
    expect(serializedWebElementContextLength([])).toBe(0);
  });

  it('otherContextCount 参与三类合计条数预算', () => {
    const current = [attachment({ selector: '#one' })];
    const result = addWebElementContext(current, payload({ selector: '#two' }), {
      otherContextCount: MAX_PROMPT_CONTEXT_COUNT - 1,
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('最多 24 条');
  });
});
