import { describe, expect, it } from 'vitest';
import { artifactTypePresentation, artifactVisualKind } from './artifactTypePresentation';

describe('artifactTypePresentation', () => {
  it.each([
    ['markdown', 'markdown', 'neutral', true],
    ['html', 'html', 'brand', true],
    ['html-slides', 'html', 'brand', true],
    ['image', 'image', 'neutral', false],
    ['pdf', 'pdf', 'danger', false],
    ['docx', 'docx', 'neutral', false],
    ['spreadsheet', 'spreadsheet', 'success', true],
    ['text', 'text', 'neutral', true],
  ] as const)('preview kind %s -> %s (%s, source=%s)', (kind, expectedKind, tone, sourceCapable) => {
    const presentation = artifactTypePresentation({ preview: { kind } });
    expect(presentation.kind).toBe(expectedKind);
    expect(presentation.tone).toBe(tone);
    expect(presentation.sourceCapable).toBe(sourceCapable);
    expect(presentation.icon).toBeTruthy();
  });

  it('无 preview 时只用 MIME 兜底展示身份，未知落文本中性态', () => {
    expect(artifactVisualKind({ mimeType: 'image/png' })).toBe('image');
    expect(artifactVisualKind({ mimeType: 'application/pdf' })).toBe('pdf');
    expect(artifactVisualKind({ mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })).toBe('docx');
    expect(artifactVisualKind({ mimeType: 'text/csv' })).toBe('spreadsheet');
    expect(artifactVisualKind({ mimeType: 'text/html' })).toBe('html');
    expect(artifactVisualKind({ mimeType: 'text/markdown' })).toBe('markdown');
    expect(artifactVisualKind({ mimeType: 'application/octet-stream' })).toBe('text');
    expect(artifactVisualKind({})).toBe('text');
  });

  it('8 个 preview kind 覆盖 7 个展示类型', () => {
    const kinds = ['markdown', 'html', 'html-slides', 'image', 'pdf', 'docx', 'spreadsheet', 'text'];
    expect(new Set(kinds.map((kind) => artifactVisualKind({ preview: { kind } }))).size).toBe(7);
  });

  it.each([
    ['pptx', 'pptx', 'PPTX'],
    ['legacy-doc', 'legacy-doc', 'Word'],
    ['docx', 'docx', 'DOCX'],
  ] as const)('T-171 preview kind %s -> %s（独立展示身份，label %s）', (kind, expectedKind, label) => {
    const presentation = artifactTypePresentation({ preview: { kind } });
    expect(presentation).toMatchObject({ kind: expectedKind, label, tone: 'neutral', sourceCapable: false });
    if (kind !== 'docx') expect(presentation.label).not.toBe('DOCX');
  });

  it('T-171 无 preview 时按 MIME 兜底区分 PPTX / 旧 Word / DOCX', () => {
    expect(artifactVisualKind({ mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' })).toBe('pptx');
    expect(artifactVisualKind({ mimeType: 'application/msword' })).toBe('legacy-doc');
    expect(artifactVisualKind({ mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })).toBe('docx');
    expect(artifactTypePresentation({ mimeType: 'application/vnd.ms-powerpoint' }).label).toBe('PPTX');
    expect(artifactTypePresentation({ mimeType: 'application/msword' }).label).toBe('Word');
  });

  it('六类新 kind 展示身份回归不变', () => {
    expect(artifactTypePresentation({ preview: { kind: 'svg' } })).toMatchObject({ kind: 'svg', sourceCapable: true });
    expect(artifactTypePresentation({ preview: { kind: 'video' } })).toMatchObject({ kind: 'video', sourceCapable: false });
    expect(artifactTypePresentation({ preview: { kind: 'audio' } })).toMatchObject({ kind: 'audio' });
    expect(artifactTypePresentation({ preview: { kind: 'json' } })).toMatchObject({ kind: 'json', sourceCapable: true });
    expect(artifactTypePresentation({ preview: { kind: 'code' } })).toMatchObject({ kind: 'code', sourceCapable: true });
    expect(artifactTypePresentation({ preview: { kind: 'model3d' } })).toMatchObject({ kind: 'model3d' });
  });
});
