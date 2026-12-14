import { describe, expect, it } from 'vitest';
import {
  createPickerNonce,
  isPickerCancelMessage,
  isPickerResultMessage,
  isPickerStartMessage,
  parsePickerResultElement,
  PICKER_MESSAGE_CANCEL,
  PICKER_MESSAGE_RESULT,
  PICKER_MESSAGE_START,
  pickerErrorMessage,
} from './protocol';

describe('web element picker protocol', () => {
  it('生成一次性 nonce（非空且多次不同）', () => {
    const first = createPickerNonce();
    const second = createPickerNonce();
    expect(first).toMatch(/^picker-/u);
    expect(first).not.toBe(second);
  });

  it('只接受结构正确的 start/cancel/result 消息', () => {
    expect(isPickerStartMessage({ type: PICKER_MESSAGE_START, nonce: 'n-1' })).toBe(true);
    expect(isPickerStartMessage({ type: PICKER_MESSAGE_START, nonce: '' })).toBe(false);
    expect(isPickerStartMessage({ type: PICKER_MESSAGE_START })).toBe(false);
    expect(isPickerCancelMessage({ type: PICKER_MESSAGE_CANCEL, nonce: 'n-1' })).toBe(true);
    expect(isPickerCancelMessage({ type: PICKER_MESSAGE_CANCEL })).toBe(false);

    expect(isPickerResultMessage({
      type: PICKER_MESSAGE_RESULT, nonce: 'n-1', status: 'selected', element: {},
    })).toBe(true);
    expect(isPickerResultMessage({
      type: PICKER_MESSAGE_RESULT, nonce: 'n-1', status: 'pending',
    })).toBe(false);
    expect(isPickerResultMessage({ type: PICKER_MESSAGE_RESULT, status: 'cancelled' })).toBe(false);
    expect(isPickerResultMessage(null)).toBe(false);
    expect(isPickerResultMessage('not-an-object')).toBe(false);
  });

  it('回传元素经父窗口再次清洗：坏结构返回 null，密码/脚本被处理', () => {
    expect(parsePickerResultElement({ pageUrl: '', tagName: 'button', capturedAt: 1 })).toBeNull();
    const parsed = parsePickerResultElement({
      pageUrl: 'https://example.com/a?token=1',
      pageTitle: '示例',
      tagName: 'input',
      text: 'secret',
      htmlExcerpt: '<input type="password" value="secret"><script>x()</script>',
      attributes: { type: 'password', value: 'secret', onclick: 'x()' },
      capturedAt: 1,
    });
    expect(parsed?.text).toBe('[masked password input]');
    expect(parsed?.attributes).toEqual({ type: 'password' });
    expect(parsed?.htmlExcerpt).not.toContain('secret');
    expect(parsed?.htmlExcerpt).not.toContain('script');
  });

  it('错误消息缺省时使用可读兜底', () => {
    expect(pickerErrorMessage('  页面失败  ', 'fallback')).toBe('页面失败');
    expect(pickerErrorMessage(undefined, 'fallback')).toBe('fallback');
    expect(pickerErrorMessage('   ', 'fallback')).toBe('fallback');
  });
});
