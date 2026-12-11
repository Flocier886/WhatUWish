import { describe, expect, it } from 'vitest';
import { applyMarkdownEdit, computeMarkdownEdit } from './markdownFormat';

function next(value: string, start: number, end: number, kind: Parameters<typeof computeMarkdownEdit>[3]) {
  const edit = computeMarkdownEdit(value, start, end, kind);
  return { edit, value: applyMarkdownEdit(value, edit) };
}

describe('computeMarkdownEdit 行内格式', () => {
  it('有选区加粗：包裹原文，选区落在原文上', () => {
    const { edit, value } = next('加粗这段', 2, 4, 'bold');
    expect(value).toBe('加粗**这段**');
    expect(edit.selectionStart).toBe(4);
    expect(edit.selectionEnd).toBe(6);
    expect(edit.message).toBe('已插入加粗格式');
  });

  it('无选区加粗：插入占位词并选中占位词', () => {
    const { edit, value } = next('', 0, 0, 'bold');
    expect(value).toBe('**加粗文字**');
    expect(edit.selectionStart).toBe(2);
    expect(edit.selectionEnd).toBe(6);
    expect(edit.message).toBe('已插入加粗格式，占位文字已选中');
  });

  it('无选区斜体：占位词为“斜体文字”', () => {
    const { edit, value } = next('', 0, 0, 'italic');
    expect(value).toBe('*斜体文字*');
    expect([edit.selectionStart, edit.selectionEnd]).toEqual([1, 5]);
  });

  it('有选区行内代码：包裹选区且不改变其余文本', () => {
    const { value } = next('const a = 1', 6, 7, 'code');
    expect(value).toBe('const `a` = 1');
  });
});

describe('computeMarkdownEdit 列表', () => {
  it('无序列表多行逐行加前缀，选区覆盖改写后的整段', () => {
    const source = '第一项\n第二项';
    const { edit, value } = next(source, 0, source.length, 'ul');
    expect(value).toBe('- 第一项\n- 第二项');
    expect(edit.selectionStart).toBe(0);
    expect(edit.selectionEnd).toBe(value.length);
  });

  it('有序列表连续编号，空白行不编号', () => {
    const source = '第一项\n\n第二项';
    const { value } = next(source, 0, source.length, 'ol');
    expect(value).toBe('1. 第一项\n\n2. 第二项');
  });

  it('空白行保留，不强行加前缀', () => {
    const source = '第一项\n\n第二项';
    const { value } = next(source, 0, source.length, 'ul');
    expect(value).toBe('- 第一项\n\n- 第二项');
  });

  it('已有列表前缀先剥离，避免双层标记', () => {
    const source = '- 第一项\n2. 第二项';
    expect(next(source, 0, source.length, 'ul').value).toBe('- 第一项\n- 第二项');
    expect(next(source, 0, source.length, 'ol').value).toBe('1. 第一项\n2. 第二项');
  });

  it('保留缩进', () => {
    const source = '  - item';
    expect(next(source, 0, source.length, 'ul').value).toBe('  - item');
    expect(next(source, 0, source.length, 'ol').value).toBe('  1. item');
  });

  it('空行无选区插入占位列表项并选中占位词', () => {
    const ul = next('', 0, 0, 'ul');
    expect(ul.value).toBe('- 列表项');
    expect([ul.edit.selectionStart, ul.edit.selectionEnd]).toEqual([2, 5]);

    const ol = next('', 0, 0, 'ol');
    expect(ol.value).toBe('1. 列表项');
    expect([ol.edit.selectionStart, ol.edit.selectionEnd]).toEqual([3, 6]);
  });
});

describe('computeMarkdownEdit 标题', () => {
  it('多行选区只改起始行', () => {
    const source = '第一行\n第二行';
    const { value } = next(source, 0, source.length, 'heading');
    expect(value).toBe('## 第一行\n第二行');
  });

  it('光标落在该行末尾', () => {
    const { edit, value } = next('小节标题', 0, 0, 'heading');
    expect(value).toBe('## 小节标题');
    expect(edit.selectionStart).toBe(value.length);
    expect(edit.selectionEnd).toBe(value.length);
  });

  it('空行插入“## 标题”并选中“标题”', () => {
    const { edit, value } = next('', 0, 0, 'heading');
    expect(value).toBe('## 标题');
    expect([edit.selectionStart, edit.selectionEnd]).toEqual([3, 5]);
  });

  it('已有标题/列表前缀先剥离，且重复标题前缀只保留一个', () => {
    expect(next('## ## 标题', 0, 0, 'heading').value).toBe('## 标题');
    expect(next('- 列表项', 0, 0, 'heading').value).toBe('## 列表项');
  });
});
