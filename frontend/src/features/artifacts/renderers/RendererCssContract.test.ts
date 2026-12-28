import { describe, expect, it } from 'vitest';
import pdfCss from './PdfArtifactRenderer.module.css?raw';
import spreadsheetCss from './SpreadsheetArtifactRenderer.module.css?raw';
import legacyDocCss from './legacy-doc/LegacyDocArtifactRenderer.module.css?raw';
import docxCss from './DocxArtifactRenderer.module.css?raw';
import imageCss from './ImageArtifactRenderer.module.css?raw';
import mediaCss from './MediaArtifactRenderer.module.css?raw';
import htmlCss from './SandboxedHtmlArtifactRenderer.module.css?raw';
import pptxCss from './pptx/PptxArtifactRenderer.module.css?raw';
import jsonCss from './JsonArtifactRenderer.module.css?raw';
import themeCss from '../../../styles/theme.css?raw';
import pdfRendererSource from './PdfArtifactRenderer.tsx?raw';
import artifactRenderersSource from './artifactRenderers.ts?raw';

const CSS_FILES: Record<string, string> = {
  'PdfArtifactRenderer.module.css': pdfCss,
  'SpreadsheetArtifactRenderer.module.css': spreadsheetCss,
  'LegacyDocArtifactRenderer.module.css': legacyDocCss,
  'DocxArtifactRenderer.module.css': docxCss,
  'ImageArtifactRenderer.module.css': imageCss,
  'MediaArtifactRenderer.module.css': mediaCss,
  'SandboxedHtmlArtifactRenderer.module.css': htmlCss,
  'PptxArtifactRenderer.module.css': pptxCss,
  'JsonArtifactRenderer.module.css': jsonCss,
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
    expect(legacyDocCss).toMatch(/\.reader:focus-visible \{[^}]*outline:\s*none;[^}]*box-shadow:\s*var\(--focus-shadow-inset\);/s);
    expect(htmlCss).toMatch(/\.frame \{[^}]*background:\s*var\(--doc-paper\);/s);
    expect(mediaCss).toMatch(/\.video \{[^}]*background:\s*var\(--media-preview-bg\);/s);
  });

  it('图片工作台/媒体与旧版 doc 渲染器复用统一 Spinner，不再各自声明 spin 关键帧', () => {
    expect(legacyDocCss).not.toContain('@keyframes legacy-doc-spin');
    expect(pptxCss).not.toContain('@keyframes spin');
  });
});

describe('T-20261216-267 方向 A PDF/PPTX 缩略图布局契约', () => {
  it('桌面左栏 64px 竖排；≤640 顶部横排且不隐藏缩略图', () => {
    expect(pdfCss).toMatch(/\.thumbnailRail \{[^}]*width:\s*64px;/s);
    expect(pdfCss).toMatch(/\.body \{[^}]*display:\s*flex;/s);
    expect(pdfCss).toMatch(/@media \(max-width: 640px\)[\s\S]*\.body \{ flex-direction: column; \}[\s\S]*\.thumbnailRail \{[\s\S]*width: 100%;/);
    expect(pdfCss).not.toMatch(/\.thumbnailRail \{[^}]*display:\s*none;/s);

    expect(pptxCss).toMatch(/\.thumbnails \{[^}]*width:\s*64px;/s);
    expect(pptxCss).toMatch(/@media \(max-width: 640px\)[\s\S]*\.viewer \{ flex-direction: column; \}[\s\S]*\.thumbnails \{[\s\S]*width: 100%;[\s\S]*flex-direction: row;/);
    expect(pptxCss).not.toMatch(/\.thumbnails \{[^}]*display:\s*none;/s);
  });
});

describe('T-20261216-267 S7 RENDER-01 JSON 语法 token 契约', () => {
  it('theme.css 只新增 --json-* 派生 token，映射语义 token 表', () => {
    expect(themeCss).toMatch(/--json-key:\s*var\(--brand\);/);
    expect(themeCss).toMatch(/--json-string:\s*var\(--success\);/);
    expect(themeCss).toMatch(/--json-number:\s*var\(--warning\);/);
    expect(themeCss).toMatch(/--json-boolean:\s*var\(--ink\);/);
    expect(themeCss).toMatch(/--json-null:\s*var\(--muted\);/);
    expect(themeCss).toMatch(/--json-punct:\s*var\(--ink-soft\);/);
    expect(themeCss).toMatch(/--json-path:\s*var\(--muted\);/);
  });

  it('JSON renderer 只引用 --json-* 语义 token，不残留旧别名或私有色值', () => {
    expect(jsonCss).not.toMatch(/var\(--(?:teal|green|danger|red|amber|blue)\b/);
    expect(jsonCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
    expect(jsonCss).toMatch(/\.key \{[^}]*color:\s*var\(--json-key\);[^}]*font-weight:\s*500;/s);
    expect(jsonCss).toMatch(/\.string \{[^}]*color:\s*var\(--json-string\);/s);
    expect(jsonCss).toMatch(/\.number \{[^}]*color:\s*var\(--json-number\);/s);
    expect(jsonCss).toMatch(/\.boolean \{[^}]*color:\s*var\(--json-boolean\);[^}]*font-weight:\s*600;/s);
    expect(jsonCss).toMatch(/\.nullValue \{[^}]*color:\s*var\(--json-null\);/s);
    expect(jsonCss).toMatch(/\.punct \{[^}]*color:\s*var\(--json-punct\);/s);
    expect(jsonCss).toMatch(/\.path \{[^}]*color:\s*var\(--json-path\);/s);
  });

  it('T-20261217-314 R5：深层缩进在上限处停止、toggle 不压缩且 390 ≥44', () => {
    expect(jsonCss).toMatch(/\.toggle \{[^}]*flex:\s*none;/s);
    expect(jsonCss).toMatch(/\.children\[data-indent='false'\] \{[^}]*padding-left:\s*0;[^}]*border-left-width:\s*0;/s);
    expect(jsonCss).toMatch(/@media \(max-width: 640px\)[\s\S]*\.toggle \{ min-height: 44px; min-width: 44px; \}/);
    expect(jsonCss).not.toMatch(/overflow-x:\s*(auto|scroll)/);
  });
});

describe('T-20261216-257 首屏性能边界契约', () => {
  it('PDF viewer CSS 仅以 ?url 独立资源登记，不得静态 import 进入首屏闭包', () => {
    expect(pdfRendererSource).toMatch(/^import pdfViewerCssUrl from 'pdfjs-dist\/web\/pdf_viewer\.css\?url';$/m);
    expect(pdfRendererSource).not.toMatch(/^import\s+['"]pdfjs-dist\/web\/pdf_viewer\.css['"]/m);
    expect(pdfRendererSource).toContain("createElement('link')");
  });

  it('重 renderer（markdown/html/pptx/spreadsheet/pdf）经 registry 懒加载，不静态进入首屏闭包', () => {
    for (const name of ['PdfArtifactRenderer', 'MarkdownArtifactRenderer', 'SandboxedHtmlArtifactRenderer', 'SpreadsheetArtifactRenderer', 'PptxArtifactRenderer']) {
      expect(artifactRenderersSource).toMatch(new RegExp(`const ${name} = lazy\\(\\(\\) => import\\(`));
      expect(artifactRenderersSource).not.toMatch(new RegExp(`^import \\{[^}]*${name}[^}]*\\} from`, 'm'));
    }
  });
});
