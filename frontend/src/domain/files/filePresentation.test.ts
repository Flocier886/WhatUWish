import { render } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import {
  conversationFileKind, conversationFilePresentation, FileKindIcon,
  type ConversationFileKindSource,
} from './filePresentation';

describe('conversationFileKind', () => {
  it.each<[string, ConversationFileKindSource, string]>([
    ['pdf preview', { preview: { kind: 'pdf' }, mimeType: 'application/pdf' }, 'pdf'],
    ['docx preview', { preview: { kind: 'docx' }, mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }, 'docx'],
    ['png mime', { preview: null, mimeType: 'image/png' }, 'image'],
    ['csv mime', { preview: null, mimeType: 'text/csv' }, 'spreadsheet'],
    ['markdown mime', { preview: null, mimeType: 'text/markdown' }, 'markdown'],
    ['html mime', { preview: null, mimeType: 'text/html' }, 'html'],
    ['unknown mime', { preview: null, mimeType: 'application/octet-stream' }, 'text'],
  ])('%s 映射正确', (_label, input, expected) => {
    expect(conversationFileKind(input)).toBe(expected);
  });

  it('preview.kind 优先于 MIME', () => {
    expect(conversationFileKind({ preview: { kind: 'pdf' }, mimeType: 'image/png' })).toBe('pdf');
  });

  it('html-slides 复用 HTML 类型', () => {
    expect(conversationFileKind({ preview: { kind: 'html-slides' } })).toBe('html');
  });

  it('PPTX / 旧 Word 不再落到文本', () => {
    expect(conversationFileKind({ preview: { kind: 'pptx' } })).toBe('pptx');
    expect(conversationFileKind({ preview: { kind: 'legacy-doc' } })).toBe('legacy-doc');
    expect(conversationFilePresentation({ preview: { kind: 'pptx' } }).label).toBe('PPTX');
    expect(conversationFilePresentation({ preview: { kind: 'legacy-doc' } }).label).toBe('Word');
  });

  it('新增媒体/3D kind 有独立展示身份', () => {
    expect(conversationFileKind({ preview: { kind: 'svg' } })).toBe('svg');
    expect(conversationFileKind({ preview: { kind: 'video' } })).toBe('video');
    expect(conversationFileKind({ preview: { kind: 'audio' } })).toBe('audio');
    expect(conversationFileKind({ preview: { kind: 'model3d' } })).toBe('model3d');
    expect(conversationFileKind({ preview: { kind: 'json' } })).toBe('json');
    expect(conversationFileKind({ preview: { kind: 'code' } })).toBe('code');
  });
});

describe('conversationFilePresentation', () => {
  it.each<[string, ConversationFileKindSource, string, string, string]>([
    ['markdown', { preview: { kind: 'markdown' } }, 'markdown', 'Markdown', 'neutral'],
    ['html', { preview: { kind: 'html' } }, 'html', 'HTML', 'brand'],
    ['image', { preview: { kind: 'image' } }, 'image', '图片', 'neutral'],
    ['pdf', { preview: { kind: 'pdf' } }, 'pdf', 'PDF', 'danger'],
    ['docx', { preview: { kind: 'docx' } }, 'docx', 'DOCX', 'neutral'],
    ['spreadsheet', { preview: { kind: 'spreadsheet' } }, 'spreadsheet', '表格', 'success'],
    ['text', { preview: { kind: 'text' } }, 'text', '文本', 'neutral'],
    ['unknown', { preview: null, mimeType: 'application/octet-stream' }, 'text', '文本', 'neutral'],
  ])('%s 的 label/tone 正确', (_label, input, kind, label, tone) => {
    expect(conversationFilePresentation(input)).toMatchObject({ kind, label, tone });
  });
});

describe('FileKindIcon', () => {
  it('图标对辅助技术隐藏', () => {
    const { container } = render(createElement(FileKindIcon, {
      file: { preview: { kind: 'pdf' }, mimeType: 'application/pdf' },
    }));
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });
});
