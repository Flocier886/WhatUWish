import { describe, expect, it } from 'vitest';
import pdfCss from './PdfArtifactRenderer.module.css?raw';
import spreadsheetCss from './SpreadsheetArtifactRenderer.module.css?raw';
import legacyDocCss from './legacy-doc/LegacyDocArtifactRenderer.module.css?raw';
import docxCss from './DocxArtifactRenderer.module.css?raw';
import imageCss from './ImageArtifactRenderer.module.css?raw';
import mediaCss from './MediaArtifactRenderer.module.css?raw';
import htmlCss from './SandboxedHtmlArtifactRenderer.module.css?raw';
import pptxCss from './pptx/PptxArtifactRenderer.module.css?raw';

const CSS_FILES: Record<string, string> = {
  'PdfArtifactRenderer.module.css': pdfCss,
  'SpreadsheetArtifactRenderer.module.css': spreadsheetCss,
  'LegacyDocArtifactRenderer.module.css': legacyDocCss,
  'DocxArtifactRenderer.module.css': docxCss,
  'ImageArtifactRenderer.module.css': imageCss,
  'MediaArtifactRenderer.module.css': mediaCss,
  'SandboxedHtmlArtifactRenderer.module.css': htmlCss,
  'PptxArtifactRenderer.module.css': pptxCss,
};

describe('T-243 文档/renderer CSS token 契约', () => {
  it('renderer CSS 不保留私有 hex/rgb/rgba', () => {
    for (const [name, css] of Object.entries(CSS_FILES)) {
      expect(css, name).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
    }
  });

  it('纸张保持白：PDF/Spreadsheet/Docx 文档区使用 --doc-paper，工具 chrome 使用语义 token', () => {
    expect(pdfCss).toMatch(/\.page \{[^}]*background:\s*var\(--doc-paper\);/s);
    expect(pdfCss).toMatch(/\.thumbnailCanvas \{[^}]*background:\s*var\(--doc-paper\);/s);
    expect(pdfCss).toMatch(/\.toolbar \{[^}]*border-bottom:\s*1px solid var\(--line\);[^}]*background:\s*var\(--surface\);/s);
    expect(pdfCss).toMatch(/\.thumbnailItem\[data-thumbnail-current="true"\] \.thumbnailJump \{[^}]*outline:\s*2px solid var\(--focus\);/s);
    expect(spreadsheetCss).toMatch(/\.reader \{[^}]*background:\s*var\(--doc-paper\);/s);
    expect(spreadsheetCss).toMatch(/\.grid td\.match \{[^}]*background:\s*var\(--doc-highlight\);/s);
    expect(spreadsheetCss).toMatch(/\.grid td\.selected \{[^}]*background:\s*var\(--success-soft\);[^}]*outline:\s*2px solid var\(--success\);/s);
    expect(docxCss).toMatch(/\.docx-preview\) \{[^}]*background:\s*var\(--doc-paper\) !important;[^}]*box-shadow:\s*var\(--shadow-card\)/s);
    expect(legacyDocCss).toMatch(/\.reader:focus-visible \{[^}]*outline:\s*2px solid var\(--focus\);/s);
    expect(htmlCss).toMatch(/\.frame \{[^}]*background:\s*var\(--doc-paper\);/s);
    expect(mediaCss).toMatch(/\.video \{[^}]*background:\s*var\(--media-preview-bg\);/s);
  });

  it('图片工作台/媒体与旧版 doc 渲染器复用统一 Spinner，不再各自声明 spin 关键帧', () => {
    expect(legacyDocCss).not.toContain('@keyframes legacy-doc-spin');
    expect(pptxCss).not.toContain('@keyframes spin');
  });
});
