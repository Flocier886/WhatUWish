import { describe, expect, it } from 'vitest';
import {
  computeVoiceInsertion, countInsertedCharacters, detectVoiceEnvironment, mapVoiceError,
  resolveVoiceLanguage, revertVoiceEdits, type VoiceEdit,
} from './voiceInput';

describe('voiceInput 能力探测与语言', () => {
  it('安全上下文 + SpeechRecognition/webkitSpeechRecognition 才判定可用', () => {
    const secureWithApi = detectVoiceEnvironment(
      { isSecureContext: true, SpeechRecognition: class {} } as unknown as Window,
      { onLine: true } as Navigator,
    );
    expect(secureWithApi).toEqual({ secureContext: true, speechApi: true, online: true });

    const webkitOnly = detectVoiceEnvironment(
      { isSecureContext: true, webkitSpeechRecognition: class {} } as unknown as Window,
      { onLine: true } as Navigator,
    );
    expect(webkitOnly.speechApi).toBe(true);

    const insecure = detectVoiceEnvironment(
      { isSecureContext: false, SpeechRecognition: class {} } as unknown as Window,
      { onLine: true } as Navigator,
    );
    expect(insecure.secureContext).toBe(false);

    const noApi = detectVoiceEnvironment(
      { isSecureContext: true } as unknown as Window,
      { onLine: true } as Navigator,
    );
    expect(noApi.speechApi).toBe(false);

    const offline = detectVoiceEnvironment(
      { isSecureContext: true, SpeechRecognition: class {} } as unknown as Window,
      { onLine: false } as Navigator,
    );
    expect(offline.online).toBe(false);
  });

  it('语言优先页面 lang，其次 navigator.language，最后 zh-CN', () => {
    expect(resolveVoiceLanguage(
      { documentElement: { lang: 'zh-CN' } } as unknown as Document,
      { language: 'en-US' } as Navigator,
    )).toBe('zh-CN');
    expect(resolveVoiceLanguage(
      { documentElement: { lang: '  ' } } as unknown as Document,
      { language: 'ja-JP' } as Navigator,
    )).toBe('ja-JP');
    expect(resolveVoiceLanguage(
      { documentElement: { lang: '' } } as unknown as Document,
      { language: '' } as Navigator,
    )).toBe('zh-CN');
  });
});

describe('voiceInput 错误映射', () => {
  it('每个错误码都有标题、原因与下一步，且不含 transcript 占位', () => {
    const codes = [
      'not-allowed', 'service-not-allowed', 'audio-capture', 'network', 'no-speech',
      'language-not-supported', 'language-unavailable', 'aborted', 'start-timeout',
      'limit', 'interrupted', 'something-else',
    ];
    for (const code of codes) {
      const view = mapVoiceError(code);
      expect(view.title.length).toBeGreaterThan(0);
      expect(view.body.length).toBeGreaterThan(0);
      expect(view.actionLabel.length).toBeGreaterThan(0);
      expect(view.body).not.toContain('undefined');
      expect(view.body).not.toContain('transcript');
      expect(view.title).not.toContain('失败，请稍后重试');
    }
    expect(mapVoiceError('not-allowed').title).toBe('麦克风权限被拒绝');
    expect(mapVoiceError('start-timeout').title).toBe('麦克风没有响应');
    expect(mapVoiceError('limit').title).toBe('听写结果会让输入超过 8,000 字');
  });
});

describe('voiceInput 插入位置', () => {
  it('空选区插入光标处，光标移动到插入文本末尾', () => {
    const result = computeVoiceInsertion('abcd', 2, 2, '中', 8000);
    expect(result).toMatchObject({ ok: true, value: 'ab中cd', caret: 3 });
    if (result.ok) {
      expect(result.edit).toEqual({ start: 2, end: 3, insertedText: '中', replacedText: '' });
    }
  });

  it('非空选区替换并记录被替换文本', () => {
    const result = computeVoiceInsertion('甲乙丙丁', 1, 3, '新', 8000);
    expect(result).toMatchObject({ ok: true, value: '甲新丁', caret: 2 });
    if (result.ok) {
      expect(result.edit).toEqual({ start: 1, end: 2, insertedText: '新', replacedText: '乙丙' });
    }
  });

  it('拉丁字母/数字相邻按需补 1 个空格，中文与标点不补', () => {
    const latin = computeVoiceInsertion('ab', 1, 1, 'x', 8000);
    expect(latin).toMatchObject({ ok: true, value: 'a x b' });
    if (latin.ok) expect(latin.edit.insertedText).toBe(' x ');

    const endLatin = computeVoiceInsertion('hello', 5, 5, 'world', 8000);
    expect(endLatin).toMatchObject({ ok: true, value: 'hello world' });

    const chinese = computeVoiceInsertion('你好', 2, 2, '世界。', 8000);
    expect(chinese).toMatchObject({ ok: true, value: '你好世界。' });
  });

  it('超过上限不截断，返回 limit', () => {
    const result = computeVoiceInsertion('x'.repeat(7999), 7999, 7999, 'ab', 8000);
    expect(result).toEqual({ ok: false, reason: 'limit' });
  });
});

describe('voiceInput 撤销记录', () => {
  it('按本次插入区间移除并恢复被替换选区文本', () => {
    const edit: VoiceEdit = { start: 1, end: 2, insertedText: '新', replacedText: '乙' };
    const result = revertVoiceEdits('甲新丙', [edit]);
    expect(result).toMatchObject({ value: '甲乙丙', removed: 1, unlocated: false, caret: 1 });
  });

  it('手动编辑在前方插入文字时，用最近同文片段校正偏移，保留手动内容', () => {
    const edits: VoiceEdit[] = [
      { start: 1, end: 2, insertedText: '新', replacedText: '乙' },
    ];
    const result = revertVoiceEdits('前甲新丙', edits);
    expect(result).toMatchObject({ value: '前甲乙丙', removed: 1, unlocated: false });
  });

  it('多段插入倒序移除，全部恢复', () => {
    const edits: VoiceEdit[] = [
      { start: 2, end: 4, insertedText: '第一', replacedText: '' },
      { start: 4, end: 6, insertedText: '第二', replacedText: '' },
    ];
    const result = revertVoiceEdits('ab第一第二', edits);
    expect(result).toMatchObject({ value: 'ab', removed: 2, unlocated: false });
  });

  it('手动改掉片段正文后无法定位：不移除、标记 unlocated、不整体清空', () => {
    const edits: VoiceEdit[] = [
      { start: 1, end: 3, insertedText: '语音', replacedText: '旧' },
    ];
    const result = revertVoiceEdits('A语X音手改', edits);
    expect(result).toEqual({ value: 'A语X音手改', removed: 0, unlocated: true, caret: null });
  });

  it('部分片段能定位时保留无法定位的内容并报告 unlocated', () => {
    const edits: VoiceEdit[] = [
      { start: 1, end: 3, insertedText: '甲乙', replacedText: '' },
      { start: 4, end: 6, insertedText: '丙丁', replacedText: '' },
    ];
    const result = revertVoiceEdits('A甲乙丙X丁', edits);
    expect(result.value).toBe('A丙X丁');
    expect(result.removed).toBe(1);
    expect(result.unlocated).toBe(true);
  });

  it('统计本次插入字数', () => {
    expect(countInsertedCharacters([
      { start: 0, end: 2, insertedText: '一二', replacedText: '' },
      { start: 2, end: 5, insertedText: ' 三 ', replacedText: '' },
    ])).toBe(5);
  });
});
