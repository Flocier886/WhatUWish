/**
 * T-20261214-193：网页元素上下文（T-187 方向 A / D-082 的基础层）。
 *
 * 协议与 master `ui/src/lib/promptContexts/webElementContext.ts` 的尾块逐字节一致：
 * 只序列化成 prompt 尾部纯文本，不新增请求字段。字段顺序：
 *
 * ```
 * # Web page elements:
 *
 * ## Element 1
 * URL: https://shop.example.com/autumn
 * Title: 纸白咖啡 · 秋日上新
 * Tag: button
 * Role: button
 * Accessible name: 加入购物车
 * Selector: #buy-button
 * XPath: /html[1]/body[1]/section[2]/div[2]/button[1]
 * Attributes: id="buy-button" class="shop-btn"
 * Color: #FFFDF9
 * Background: #2B241B
 * Font: 12px Instrument Sans
 * Font weight: 600
 * Display: inline-block
 * Rect: x=120, y=340, width=96, height=38
 *
 * Text:
 * ```
 * 加入购物车
 * ```
 *
 * HTML excerpt:
 * ```html
 * <button class="shop-btn" type="button" id="buy-button">加入购物车</button>
 * ```
 * ```
 *
 * UI-only 字段（`id`、chip 摘要、框架文案、`inComposer`）不进入尾块；
 * `capturedAt` 只在内存 payload 中用于排序/去重，不序列化。
 */

import {
  MAX_PROMPT_CONTEXT_COUNT,
  MAX_PROMPT_CONTEXT_TOTAL_CHARS,
} from './promptContextLimits';

export const WEB_ELEMENT_BLOCK_TITLE = '# Web page elements:';

export const MAX_WEB_ELEMENT_TEXT_CHARS = 4_000;
export const MAX_WEB_ELEMENT_HTML_CHARS = 6_000;
export const MAX_WEB_ELEMENT_ATTRIBUTE_CHARS = 500;
export const MAX_WEB_ELEMENT_MARKDOWN_FIELD_CHARS = 8_000;

export const WEB_ELEMENT_COUNT_LIMIT_MESSAGE = `对话引用、代码评论和网页元素合计最多 ${MAX_PROMPT_CONTEXT_COUNT} 条，请先移除一条。`;
export const WEB_ELEMENT_CHARS_LIMIT_MESSAGE = `对话引用、代码评论和网页元素合计不能超过 ${MAX_PROMPT_CONTEXT_TOTAL_CHARS.toLocaleString('en-US')} 字符，请减少元素或缩短内容后再试。`;

const ATTRIBUTE_NAME_PATTERN = /^(?:id|class|href|src|alt|title|name|type|placeholder)$/u;

export interface WebElementRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WebElementStyleSummary {
  color?: string;
  backgroundColor?: string;
  fontFamily?: string;
  fontSize?: string;
  fontWeight?: string;
  display?: string;
}

export interface WebElementPayload {
  /** UI-only：不进入尾块。 */
  id?: string;
  pageUrl: string;
  pageTitle: string;
  tagName: string;
  role?: string;
  accessibleName?: string;
  selector?: string;
  xpath?: string;
  text?: string;
  nearbyText?: string;
  htmlExcerpt?: string;
  attributes?: Record<string, string>;
  rect?: WebElementRect;
  style?: WebElementStyleSummary;
  capturedAt: number;
}

export interface WebElementAttachment extends WebElementPayload {
  id: string;
  /** UI-only：框架/主页面的可读来源文案；不进入尾块。 */
  sourceFrameLabel?: string;
  /** UI-only：是否仍在输入框 chips 中；不进入尾块。 */
  inComposer?: boolean;
}

export interface ParsedWebElementPrompt {
  visibleContent: string;
  webElementContexts: WebElementAttachment[];
}

export interface WebElementAddResult {
  ok: boolean;
  message?: string;
  duplicate?: boolean;
  attachment?: WebElementAttachment;
}

export interface WebElementBudgetOptions {
  /** 其他类型上下文（对话选段 + 代码评论）当前在输入框中的条数。 */
  otherContextCount?: number;
  /** 用完整上下文（空正文）序列化长度重算预算；缺省只按网页元素尾块计算。 */
  measureSerializedLength?: (elements: readonly WebElementAttachment[]) => number;
}

let webElementSequence = 0;

function createWebElementId(): string {
  webElementSequence += 1;
  return `web-element-${Date.now().toString(36)}-${webElementSequence}`;
}

function truncate(value: string | undefined, maxLength: number): string {
  const normalized = (value ?? '').trim();
  return normalized.length > maxLength ? normalized.slice(0, maxLength) : normalized;
}

function clampString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = truncate(value, maxLength);
  return normalized || undefined;
}

function clampNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function normalizeRect(value: unknown): WebElementRect | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const rect = value as Partial<WebElementRect>;
  const x = clampNumber(rect.x);
  const y = clampNumber(rect.y);
  const width = clampNumber(rect.width);
  const height = clampNumber(rect.height);
  if (x === undefined || y === undefined || width === undefined || height === undefined) return undefined;
  return { x, y, width, height };
}

function normalizeStyle(value: unknown): WebElementStyleSummary | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const style = value as Partial<WebElementStyleSummary>;
  const backgroundColor = clampString(style.backgroundColor, 80);
  const hasVisibleBackground = backgroundColor
    && backgroundColor !== 'transparent'
    && backgroundColor !== 'rgba(0, 0, 0, 0)';
  const normalized: WebElementStyleSummary = {
    ...(clampString(style.color, 80) ? { color: clampString(style.color, 80) } : {}),
    ...(hasVisibleBackground ? { backgroundColor } : {}),
    ...(clampString(style.fontFamily, 160) ? { fontFamily: clampString(style.fontFamily, 160) } : {}),
    ...(clampString(style.fontSize, 40) ? { fontSize: clampString(style.fontSize, 40) } : {}),
    ...(clampString(style.fontWeight, 40) ? { fontWeight: clampString(style.fontWeight, 40) } : {}),
    ...(clampString(style.display, 40) ? { display: clampString(style.display, 40) } : {}),
  };
  return Object.keys(normalized).length > 0 ? normalized : undefined;
}

function isAllowedAttribute(name: string): boolean {
  const lower = name.toLowerCase();
  return ATTRIBUTE_NAME_PATTERN.test(lower) || (lower.startsWith('aria-') && lower.length > 5);
}

export function normalizeWebElementAttributes(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const attributes: Record<string, string> = {};
  for (const [rawName, rawValue] of Object.entries(value)) {
    const name = rawName.toLowerCase();
    // 永不采集 value；只保留白名单属性与 aria-*。
    if (name === 'value' || !isAllowedAttribute(name)) continue;
    if (typeof rawValue !== 'string') continue;
    attributes[name] = truncate(rawValue, MAX_WEB_ELEMENT_ATTRIBUTE_CHARS);
  }
  return Object.keys(attributes).length > 0 ? attributes : undefined;
}

/**
 * 父窗口对 iframe 回传 payload 的独立清洗：不信任 frame 的清洗结果。
 * - 不采集 input value / 密码明文 / 脚本样式正文；
 * - 文本/H TML/属性长度按协议截断；
 * - 非白名单属性直接丢弃。
 */
export function sanitizeWebElementHtmlExcerpt(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const stripped = value
    .replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1>/giu, '')
    // 未闭合/<script src> 等残留标签也移除，避免任何可执行标记进入 prompt。
    .replace(/<\/?(?:script|style|noscript|template)\b[^>]*>/giu, '')
    .replace(/\svalue\s*=\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s>]+)/giu, '')
    .replace(/(<textarea\b[^>]*>)[\s\S]*?(<\/textarea>)/giu, '$1$2');
  const normalized = stripped.trim();
  return normalized ? normalized.slice(0, MAX_WEB_ELEMENT_HTML_CHARS) : undefined;
}

export function isWebElementPayload(payload: unknown): payload is WebElementPayload {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  const candidate = payload as Partial<WebElementPayload>;
  return typeof candidate.pageUrl === 'string' && candidate.pageUrl.length > 0
    && typeof candidate.pageTitle === 'string'
    && typeof candidate.tagName === 'string' && candidate.tagName.length > 0
    && typeof candidate.capturedAt === 'number';
}

/**
 * 校验并清洗元素 payload；结构不完整返回 null，由调用方给出可读原因。
 * 密码输入框的文本固定为 `[masked password input]`，即使 frame 没有处理。
 */
export function sanitizeWebElementPayload(value: unknown): WebElementPayload | null {
  if (!isWebElementPayload(value)) return null;
  const pageUrl = value.pageUrl.trim();
  const tagName = value.tagName.trim().toLowerCase();
  if (!pageUrl || !tagName) return null;

  const attributes = normalizeWebElementAttributes(value.attributes);
  const isPasswordInput = tagName === 'input' && attributes?.type?.toLowerCase() === 'password';
  const text = isPasswordInput
    ? '[masked password input]'
    : clampString(value.text, MAX_WEB_ELEMENT_TEXT_CHARS);
  const nearbyText = isPasswordInput
    ? undefined
    : clampString(value.nearbyText, MAX_WEB_ELEMENT_TEXT_CHARS);

  return {
    ...(typeof value.id === 'string' && value.id.trim() ? { id: value.id.trim() } : {}),
    pageUrl,
    pageTitle: typeof value.pageTitle === 'string' ? value.pageTitle.trim() : '',
    tagName,
    ...(clampString(value.role, 80) ? { role: clampString(value.role, 80) } : {}),
    ...(clampString(value.accessibleName, MAX_WEB_ELEMENT_TEXT_CHARS)
      ? { accessibleName: clampString(value.accessibleName, MAX_WEB_ELEMENT_TEXT_CHARS) } : {}),
    ...(clampString(value.selector, 2_000) ? { selector: clampString(value.selector, 2_000) } : {}),
    ...(clampString(value.xpath, 2_000) ? { xpath: clampString(value.xpath, 2_000) } : {}),
    ...(text ? { text } : {}),
    ...(nearbyText ? { nearbyText } : {}),
    ...(sanitizeWebElementHtmlExcerpt(value.htmlExcerpt)
      ? { htmlExcerpt: sanitizeWebElementHtmlExcerpt(value.htmlExcerpt) } : {}),
    ...(attributes ? { attributes } : {}),
    ...(normalizeRect(value.rect) ? { rect: normalizeRect(value.rect) } : {}),
    ...(normalizeStyle(value.style) ? { style: normalizeStyle(value.style) } : {}),
    capturedAt: Number.isFinite(value.capturedAt) ? value.capturedAt : Date.now(),
  };
}

export function createWebElementAttachment(
  payload: WebElementPayload,
  extras: Pick<WebElementAttachment, 'sourceFrameLabel' | 'inComposer'> = {},
): WebElementAttachment {
  return {
    ...payload,
    id: payload.id?.trim() || createWebElementId(),
    ...(extras.sourceFrameLabel ? { sourceFrameLabel: extras.sourceFrameLabel } : {}),
    ...(extras.inComposer !== undefined ? { inComposer: extras.inComposer } : {}),
  };
}

/** 去重键与 spec §10 一致：pageUrl + selector + tagName + text。 */
export function webElementKey(
  element: Pick<WebElementPayload, 'pageUrl' | 'selector' | 'tagName' | 'text'>,
): string {
  return [element.pageUrl, element.selector ?? '', element.tagName.toLowerCase(), element.text ?? '']
    .join('\u0000');
}

function truncateMarkdownValue(value: string | undefined): string {
  const normalized = (value ?? '').trim();
  return normalized.length > MAX_WEB_ELEMENT_MARKDOWN_FIELD_CHARS
    ? `${normalized.slice(0, MAX_WEB_ELEMENT_MARKDOWN_FIELD_CHARS)}\n\n[truncated]`
    : normalized;
}

function appendOptionalLine(lines: string[], label: string, value: string | undefined): void {
  const normalized = truncateMarkdownValue(value);
  if (normalized) lines.push(`${label}: ${normalized}`);
}

function formatAttributes(attributes: Record<string, string> | undefined): string {
  if (!attributes) return '';
  return Object.entries(attributes)
    .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
    .join(' ');
}

function formatFont(style: WebElementStyleSummary | undefined): string {
  if (!style?.fontSize && !style?.fontFamily) return '';
  return [style.fontSize, style.fontFamily].filter(Boolean).join(' ');
}

function buildWebElementMarkdown(payload: WebElementPayload, index: number): string {
  const lines = [
    `## Element ${index + 1}`,
    `URL: ${payload.pageUrl}`,
    `Title: ${payload.pageTitle || '(untitled)'}`,
    `Tag: ${payload.tagName.toLowerCase()}`,
  ];

  appendOptionalLine(lines, 'Role', payload.role);
  appendOptionalLine(lines, 'Accessible name', payload.accessibleName);
  appendOptionalLine(lines, 'Selector', payload.selector);
  appendOptionalLine(lines, 'XPath', payload.xpath);
  appendOptionalLine(lines, 'Attributes', formatAttributes(payload.attributes));
  appendOptionalLine(lines, 'Color', payload.style?.color);
  appendOptionalLine(lines, 'Background', payload.style?.backgroundColor);
  appendOptionalLine(lines, 'Font', formatFont(payload.style));
  appendOptionalLine(lines, 'Font weight', payload.style?.fontWeight);
  appendOptionalLine(lines, 'Display', payload.style?.display);

  if (payload.rect) {
    lines.push(`Rect: x=${Math.round(payload.rect.x)}, y=${Math.round(payload.rect.y)}, `
      + `width=${Math.round(payload.rect.width)}, height=${Math.round(payload.rect.height)}`);
  }

  const text = truncateMarkdownValue(payload.text);
  if (text) lines.push('', 'Text:', '```', text, '```');

  const nearbyText = truncateMarkdownValue(payload.nearbyText);
  if (nearbyText) lines.push('', 'Nearby context:', '```', nearbyText, '```');

  const htmlExcerpt = truncateMarkdownValue(payload.htmlExcerpt);
  if (htmlExcerpt) lines.push('', 'HTML excerpt:', '```html', htmlExcerpt, '```');

  return lines.join('\n');
}

/** 正文 + 网页元素尾块；无元素时返回 trim 后正文（与 master 逐字节一致）。 */
export function buildPromptWithWebElementContexts(
  text: string,
  contexts: readonly WebElementAttachment[],
): string {
  const content = text.trimEnd();
  if (contexts.length === 0) return content.trim();

  const contextBlock = `${WEB_ELEMENT_BLOCK_TITLE}\n\n${contexts
    .map((context, index) => buildWebElementMarkdown(context, index))
    .join('\n\n')}`;
  return `${content}${content ? '\n\n' : ''}${contextBlock}`.trim();
}

export function serializedWebElementContextLength(
  elements: readonly WebElementAttachment[],
): number {
  return buildPromptWithWebElementContexts('', elements).length;
}

function readField(rawItem: string, label: string): string {
  const match = new RegExp(`^${label}:\\s*(.*)$`, 'm').exec(rawItem);
  return match?.[1]?.trim() ?? '';
}

function readFencedSection(rawItem: string, label: string): string {
  const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`${escapedLabel}:\\s*\\n\`\`\`(?:html)?\\n([\\s\\S]*?)\\n\`\`\``, 'm').exec(rawItem);
  return match?.[1]?.trim() ?? '';
}

function parseFontSummary(font: string): Pick<WebElementStyleSummary, 'fontFamily' | 'fontSize'> {
  const match = /^([0-9.]+(?:px|rem|em|pt|%))\s+(.+)$/iu.exec(font);
  if (!match) return { fontFamily: font };
  const fontSize = match[1];
  const fontFamily = match[2];
  if (!fontSize || !fontFamily) return { fontFamily: font };
  return { fontSize, fontFamily };
}

function readStyleSummary(rawItem: string): WebElementStyleSummary | undefined {
  const color = readField(rawItem, 'Color');
  const backgroundColor = readField(rawItem, 'Background');
  const font = readField(rawItem, 'Font');
  const fontWeight = readField(rawItem, 'Font weight');
  const display = readField(rawItem, 'Display');
  const style: WebElementStyleSummary = {
    ...(color ? { color } : {}),
    ...(backgroundColor ? { backgroundColor } : {}),
    ...(font ? parseFontSummary(font) : {}),
    ...(fontWeight ? { fontWeight } : {}),
    ...(display ? { display } : {}),
  };
  return Object.keys(style).length > 0 ? style : undefined;
}

/** 解析序列化时使用的 `key="value"` 属性串；坏条目跳过，不整体失败。 */
function parseAttributesLine(value: string): Record<string, string> | undefined {
  if (!value) return undefined;
  const attributes: Record<string, string> = {};
  const pattern = /([A-Za-z_:][-A-Za-z0-9_:.]*)=("(?:[^"\\]|\\.)*")/gu;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(value)) !== null) {
    const name = match[1]?.toLowerCase();
    const raw = match[2];
    if (!name || !raw || name === 'value' || !isAllowedAttribute(name)) continue;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === 'string') attributes[name] = parsed;
    } catch {
      // 单个坏属性不阻断其余字段解析。
    }
  }
  return Object.keys(attributes).length > 0 ? attributes : undefined;
}

function parseRectLine(value: string): WebElementRect | undefined {
  const match = /^x=(-?\d+(?:\.\d+)?),\s*y=(-?\d+(?:\.\d+)?),\s*width=(-?\d+(?:\.\d+)?),\s*height=(-?\d+(?:\.\d+)?)$/u
    .exec(value);
  if (!match) return undefined;
  const values = match.slice(1).map(Number);
  if (values.length !== 4 || values.some((item) => !Number.isFinite(item))) return undefined;
  return { x: values[0], y: values[1], width: values[2], height: values[3] };
}

function parseElementItem(rawItem: string, index: number): WebElementAttachment | null {
  const pageUrl = readField(rawItem, 'URL');
  const pageTitle = readField(rawItem, 'Title');
  const tagName = readField(rawItem, 'Tag');
  if (!pageUrl || !tagName) return null;

  const attributes = parseAttributesLine(readField(rawItem, 'Attributes'));
  const rect = parseRectLine(readField(rawItem, 'Rect'));
  return {
    id: `parsed-web-element-${index + 1}-${tagName}`,
    pageUrl,
    pageTitle: pageTitle === '(untitled)' ? '' : pageTitle,
    tagName,
    role: readField(rawItem, 'Role') || undefined,
    accessibleName: readField(rawItem, 'Accessible name') || undefined,
    selector: readField(rawItem, 'Selector') || undefined,
    xpath: readField(rawItem, 'XPath') || undefined,
    text: readFencedSection(rawItem, 'Text') || undefined,
    nearbyText: readFencedSection(rawItem, 'Nearby context') || undefined,
    htmlExcerpt: readFencedSection(rawItem, 'HTML excerpt') || undefined,
    attributes,
    rect,
    style: readStyleSummary(rawItem),
    capturedAt: 0,
  };
}

/**
 * 解析尾块；坏结构（无块/元素条目缺 URL 或 Tag）整体回退原文，不吞用户正文。
 * 保留 master 的解析顺序与字段；额外解析 Attributes/Rect 以便序列化往返稳定。
 */
export function parsePromptWebElementContexts(content: string): ParsedWebElementPrompt {
  const blockMatch = /(?:^|\n\n)# Web page elements:\s*\n\n([\s\S]*?)\s*$/.exec(content);
  if (!blockMatch || blockMatch.index < 0 || blockMatch[1] === undefined) {
    return { visibleContent: content, webElementContexts: [] };
  }

  const rawBlock = blockMatch[1];
  const rawItems = rawBlock
    .split(/\n(?=## Element(?:\s+\d+)?\n)/)
    .map((item) => item.trim())
    .filter(Boolean);
  if (rawItems.length === 0) {
    return { visibleContent: content, webElementContexts: [] };
  }

  const webElementContexts: WebElementAttachment[] = [];
  for (const [index, item] of rawItems.entries()) {
    const parsed = parseElementItem(item, index);
    if (!parsed) return { visibleContent: content, webElementContexts: [] };
    webElementContexts.push(parsed);
  }

  return {
    visibleContent: content.slice(0, blockMatch.index).trimEnd(),
    webElementContexts,
  };
}

/**
 * 追加一个网页元素：结构不完整/重复/24 条/24k 序列化超限均拒绝并说明，
 * 不截断、不静默丢、不自动删除已有上下文。
 */
export function addWebElementContext(
  current: readonly WebElementAttachment[],
  payload: unknown,
  budget: WebElementBudgetOptions = {},
): WebElementAddResult {
  const sanitized = sanitizeWebElementPayload(payload);
  if (!sanitized) {
    return { ok: false, message: '这个元素的数据不完整，无法加入对话，请重新选择。' };
  }

  const key = webElementKey(sanitized);
  if (current.some((item) => webElementKey(item) === key)) {
    return { ok: true, duplicate: true, message: '这个元素已经在输入框里。' };
  }

  if (current.length + (budget.otherContextCount ?? 0) >= MAX_PROMPT_CONTEXT_COUNT) {
    return { ok: false, message: WEB_ELEMENT_COUNT_LIMIT_MESSAGE };
  }

  const attachment = createWebElementAttachment(sanitized, { inComposer: true });
  const next = [...current, attachment];
  const serializedLength = budget.measureSerializedLength
    ? budget.measureSerializedLength(next)
    : serializedWebElementContextLength(next);
  if (serializedLength > MAX_PROMPT_CONTEXT_TOTAL_CHARS) {
    return { ok: false, message: WEB_ELEMENT_CHARS_LIMIT_MESSAGE };
  }
  return { ok: true, attachment };
}

export function removeWebElementContext(
  current: readonly WebElementAttachment[],
  id: string,
): WebElementAttachment[] {
  return current.filter((item) => item.id !== id);
}
