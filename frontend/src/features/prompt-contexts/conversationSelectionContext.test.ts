import { describe, expect, it } from 'vitest';
import {
  addConversationSelection, buildPromptWithConversationSelections, parsePromptConversationSelections,
  removeConversationSelection, visibleRunTask, MAX_PROMPT_CONTEXT_COUNT, MAX_PROMPT_CONTEXT_TOTAL_CHARS,
  type ConversationSelectionAttachment,
} from './conversationSelectionContext';

const selection = (id: string, text: string, sourceLabel?: string): ConversationSelectionAttachment => ({
  id, text, ...(sourceLabel ? { sourceLabel } : {}),
});

describe('conversationSelectionContext', () => {
  it('序列化/解析往返保留正文与选段，并剥离 UI 字段', () => {
    const references = [
      selection('s-1', '第一段回答', '第 1 轮 · 助手回答'),
      { id: 's-2', text: '第二段回答', path: 'notes.md' },
    ];
    const serialized = buildPromptWithConversationSelections('基于这两段继续', references);

    expect(serialized).toBe('基于这两段继续\n\n# userselect:\n```userselect\n'
      + '[{"text":"第一段回答"},{"path":"notes.md","text":"第二段回答"}]\n```');
    expect(serialized).not.toContain('sourceLabel');
    expect(serialized).not.toContain('s-1');

    const parsed = parsePromptConversationSelections(serialized);
    expect(parsed.visibleContent).toBe('基于这两段继续');
    expect(parsed.references.map(({ text, path }) => ({ text, path }))).toEqual([
      { text: '第一段回答', path: undefined },
      { text: '第二段回答', path: 'notes.md' },
    ]);
  });

  it('正文先保留原样、尾块后拼；正文配额不把尾块算进去', () => {
    const body = 'x'.repeat(8000);
    const serialized = buildPromptWithConversationSelections(body, [selection('s-1', '引用')]);
    expect(serialized.startsWith(body)).toBe(true);
    expect(serialized.indexOf('# userselect:')).toBeGreaterThan(body.length);
    expect(parsePromptConversationSelections(serialized).visibleContent).toBe(body);
  });

  it('无引用时原文返回，空正文可只发送尾块', () => {
    expect(buildPromptWithConversationSelections('正文', [])).toBe('正文');
    const tailOnly = buildPromptWithConversationSelections('', [selection('s-1', '仅引用')]);
    expect(tailOnly.startsWith('# userselect:')).toBe(true);
    expect(parsePromptConversationSelections(tailOnly).visibleContent).toBe('');
    expect(parsePromptConversationSelections(tailOnly).references[0].text).toBe('仅引用');
  });

  it('24 条上限拒绝第 25 条并说明原因，不静默截断', () => {
    const current = Array.from({ length: MAX_PROMPT_CONTEXT_COUNT }, (_, index) => selection(`s-${index}`, `第 ${index} 段`));
    const result = addConversationSelection(current, { text: '第 25 段' });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('24 段对话');
    expect(current).toHaveLength(MAX_PROMPT_CONTEXT_COUNT);
  });

  it('24k 字符上限拒绝追加', () => {
    const current = [selection('s-1', 'x'.repeat(MAX_PROMPT_CONTEXT_TOTAL_CHARS - 10))];
    const rejected = addConversationSelection(current, { text: 'y'.repeat(11) });
    expect(rejected.ok).toBe(false);
    expect(rejected.message).toContain('24,000 字符');
    const accepted = addConversationSelection(current, { text: 'y'.repeat(10) });
    expect(accepted.ok).toBe(true);
  });

  it('同一来源同一段文本去重，不同来源可分别引用', () => {
    const current = [selection('s-1', '重复的一段', '第 1 轮 · 助手回答')];
    const duplicate = addConversationSelection(current, { text: ' 重复的一段 ', sourceLabel: '第 1 轮 · 助手回答' });
    expect(duplicate).toMatchObject({ ok: true, duplicate: true });
    expect(duplicate.attachment).toBeUndefined();
    const otherSource = addConversationSelection(current, { text: '重复的一段', sourceLabel: '第 2 轮 · 助手回答' });
    expect(otherSource.ok).toBe(true);
    expect(otherSource.duplicate).toBeUndefined();
  });

  it('解析失败回退原文并保留可读降级', () => {
    const brokenJson = '正文\n\n# userselect:\n```userselect\n{not-json}\n```';
    expect(parsePromptConversationSelections(brokenJson)).toEqual({ visibleContent: brokenJson, references: [] });
    const wrongShape = '正文\n\n# userselect:\n```userselect\n[{"text":1}]\n```';
    expect(parsePromptConversationSelections(wrongShape)).toEqual({ visibleContent: wrongShape, references: [] });
  });

  describe('visibleRunTask', () => {
    it('正文+尾块：只返回 trim 后的可见正文与引用条数', () => {
      const serialized = buildPromptWithConversationSelections(
        '  基于引用继续  ',
        [selection('s-1', '第一段'), { id: 's-2', text: '第二段' }],
      );
      expect(visibleRunTask(serialized)).toEqual({ text: '基于引用继续', referenceCount: 2 });
    });

    it('仅尾块：正文为空但引用条数大于 0', () => {
      const tailOnly = buildPromptWithConversationSelections('', [selection('s-1', '仅引用')]);
      expect(visibleRunTask(tailOnly)).toEqual({ text: '', referenceCount: 1 });
    });

    it('坏 JSON 回退原文，不误报引用条数', () => {
      const brokenJson = '正文\n\n# userselect:\n```userselect\n{not-json}\n```';
      expect(visibleRunTask(brokenJson)).toEqual({ text: brokenJson, referenceCount: 0 });
    });

    it('无尾块：原文 trim 后返回，引用条数为 0', () => {
      expect(visibleRunTask('  普通任务  ')).toEqual({ text: '普通任务', referenceCount: 0 });
      expect(visibleRunTask('')).toEqual({ text: '', referenceCount: 0 });
    });
  });

  it('删除按 id 移除，不命中时保持原数组', () => {
    const current = [selection('s-1', 'A'), selection('s-2', 'B')];
    expect(removeConversationSelection(current, 's-1').map((item) => item.id)).toEqual(['s-2']);
    expect(removeConversationSelection(current, 'missing')).toHaveLength(2);
  });
});
