import { describe, expect, it } from 'vitest';
import { MIDDLE_ELLIPSIS, middleEllipsis } from './sessionTitle';

/** 固定字宽 10px，模拟 264px 侧栏里的测量口径。 */
const charWidth = (text: string) => Array.from(text).length * 10;

describe('middleEllipsis', () => {
  it('短标题完整返回且不加省略号', () => {
    expect(middleEllipsis('课程反馈', 100, charWidth)).toEqual({ text: '课程反馈', truncated: false });
  });

  it('长标题保留头尾，中间插入省略号且不超宽', () => {
    const title = '请用一句话介绍你自己，不要使用复杂术语并保持简洁';
    const result = middleEllipsis(title, 100, charWidth);

    expect(result.truncated).toBe(true);
    expect(result.text).toContain(MIDDLE_ELLIPSIS);
    const [head, tail] = result.text.split(MIDDLE_ELLIPSIS);
    expect(head.length).toBeGreaterThan(0);
    expect(tail.length).toBeGreaterThan(0);
    // 头是标题前缀、尾是标题后缀，尾部可辨（不是只保留末尾省略）。
    expect(title.startsWith(head)).toBe(true);
    expect(title.endsWith(tail)).toBe(true);
    expect(charWidth(result.text)).toBeLessThanOrEqual(100);
  });

  it('恰好放得下时保持完整，不产生省略号', () => {
    const title = '课程反馈行动建议';
    expect(middleEllipsis(title, charWidth(title), charWidth))
      .toEqual({ text: title, truncated: false });
  });

  it('空标题返回空串', () => {
    expect(middleEllipsis('', 100, charWidth)).toEqual({ text: '', truncated: false });
  });

  it('容器尚未测量（宽度 <= 0）时不截断', () => {
    const title = '请用一句话介绍你自己，不要使用复杂术语并保持简洁';
    expect(middleEllipsis(title, 0, charWidth)).toEqual({ text: title, truncated: false });
    expect(middleEllipsis(title, Number.NaN, charWidth)).toEqual({ text: title, truncated: false });
  });

  it('按码点切分，不把 emoji 截成半个字符', () => {
    const title = '😀😀😀😀😀😀😀😀😀😀';
    const result = middleEllipsis(title, 60, charWidth);

    expect(result.truncated).toBe(true);
    result.text.split(MIDDLE_ELLIPSIS)
      .forEach((part) => expect(Array.from(part).every((char) => char === '😀')).toBe(true));
  });
});
