/**
 * T-20261211-120：Composer Markdown 格式插入算法（纯函数）。
 *
 * 只负责「给定原文 + 选区 + 动作 → 替换区间、替换文本、插入后的选区」，
 * 不读写 DOM，也不发送网络请求。DOM 插入与原生 Undo 由 Composer 负责。
 */

export type MarkdownFormatKind = 'bold' | 'italic' | 'code' | 'ul' | 'ol' | 'heading';

export interface MarkdownEdit {
  /** 原文中要被替换的区间（含端点 start，不含端点 end）。 */
  rangeStart: number;
  rangeEnd: number;
  /** 替换文本。 */
  text: string;
  /** 插入后应恢复的选区（相对替换后的完整文本）。 */
  selectionStart: number;
  selectionEnd: number;
  /** aria-live 播报文案。 */
  message: string;
}

export const MARKDOWN_LIMIT_MESSAGE = '已达到 8000 字上限，未插入格式。';
export const MARKDOWN_FAILURE_MESSAGE = '无法插入格式，请手动输入 Markdown。';

const INLINE_FORMATS = {
  bold: { before: '**', after: '**', placeholder: '加粗文字', label: '加粗' },
  italic: { before: '*', after: '*', placeholder: '斜体文字', label: '斜体' },
  code: { before: '`', after: '`', placeholder: '代码', label: '行内代码' },
} as const;

function lineStartOf(value: string, index: number): number {
  return value.lastIndexOf('\n', Math.max(0, index - 1)) + 1;
}

function lineEndOf(value: string, index: number): number {
  const next = value.indexOf('\n', index);
  return next === -1 ? value.length : next;
}

/**
 * 去掉行首已有的列表 / 标题前缀，并保留缩进。
 * 支持 `- `、`* `、`+ `、`1. `、`# `…`###### `，重复前缀会连续剥离，
 * 避免出现 `1. - item` 或 `## ## 标题`。
 */
function stripBlockPrefix(line: string): string {
  let current = line;
  for (;;) {
    const match = current.match(/^(\s*)(?:[-*+]\s+|\d+\.\s+|#{1,6}\s+)/);
    if (!match) return current;
    current = match[1] + current.slice(match[0].length);
  }
}

function inlineEdit(value: string, start: number, end: number, kind: keyof typeof INLINE_FORMATS): MarkdownEdit {
  const spec = INLINE_FORMATS[kind];
  const hasSelection = end > start;
  const body = hasSelection ? value.slice(start, end) : spec.placeholder;
  return {
    rangeStart: start,
    rangeEnd: end,
    text: spec.before + body + spec.after,
    selectionStart: start + spec.before.length,
    selectionEnd: start + spec.before.length + body.length,
    message: `已插入${spec.label}格式${hasSelection ? '' : '，占位文字已选中'}`,
  };
}

function listEdit(value: string, start: number, end: number, ordered: boolean): MarkdownEdit {
  const lineStart = lineStartOf(value, start);
  const lineEnd = lineEndOf(value, end);
  const block = value.slice(lineStart, lineEnd);
  const onlyBlankLine = start === end && block.trim() === '';
  const prefix = ordered ? '1. ' : '- ';
  let counter = 0;

  if (onlyBlankLine) {
    const text = `${prefix}列表项`;
    return {
      rangeStart: lineStart,
      rangeEnd: lineEnd,
      text,
      selectionStart: lineStart + prefix.length,
      selectionEnd: lineStart + prefix.length + '列表项'.length,
      message: ordered ? '已应用有序列表' : '已应用无序列表',
    };
  }

  const text = block.split('\n').map((line) => {
    const indent = (line.match(/^\s*/) ?? [''])[0];
    const content = stripBlockPrefix(line).slice(indent.length);
    // 多行选区中的空白行保持空白，不编号、不加前缀。
    if (!content.trim()) return line;
    if (!ordered) return `${indent}- ${content}`;
    counter += 1;
    return `${indent}${counter}. ${content}`;
  }).join('\n');

  return {
    rangeStart: lineStart,
    rangeEnd: lineEnd,
    text,
    // 列表改写后选区覆盖整段，方便继续调整或再次应用。
    selectionStart: lineStart,
    selectionEnd: lineStart + text.length,
    message: ordered ? '已应用有序列表' : '已应用无序列表',
  };
}

function headingEdit(value: string, start: number): MarkdownEdit {
  const lineStart = lineStartOf(value, start);
  const lineEnd = lineEndOf(value, start);
  const line = value.slice(lineStart, lineEnd);
  const indent = (line.match(/^\s*/) ?? [''])[0];
  const content = stripBlockPrefix(line).slice(indent.length);
  const text = content ? `${indent}## ${content}` : `${indent}## 标题`;
  return {
    rangeStart: lineStart,
    rangeEnd: lineEnd,
    text,
    // 有内容时光标落在行末；空行插入占位词并选中“标题”。
    selectionStart: content ? lineStart + text.length : lineStart + indent.length + '## '.length,
    selectionEnd: content ? lineStart + text.length : lineStart + indent.length + '## 标题'.length,
    message: '已应用二级标题',
  };
}

/**
 * 计算一次格式动作的文本替换。调用方负责把 start/end 夹到 [0, value.length]。
 * 标题只改选区起始行；多行列表逐行处理。
 */
export function computeMarkdownEdit(
  value: string,
  start: number,
  end: number,
  kind: MarkdownFormatKind,
): MarkdownEdit {
  if (kind === 'bold' || kind === 'italic' || kind === 'code') {
    return inlineEdit(value, start, end, kind);
  }
  if (kind === 'ul') return listEdit(value, start, end, false);
  if (kind === 'ol') return listEdit(value, start, end, true);
  return headingEdit(value, start);
}

/** 把一次替换应用到完整文本；供测试与调用方校验 8000 字上限。 */
export function applyMarkdownEdit(value: string, edit: MarkdownEdit): string {
  return value.slice(0, edit.rangeStart) + edit.text + value.slice(edit.rangeEnd);
}
