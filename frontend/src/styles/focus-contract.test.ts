import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import themeCss from './theme.css?raw';
import indexCss from './index.css?raw';
import workbenchCss from './workbench.css?raw';
import uiCss from '@/components/ui/ui.module.css?raw';

function walkCss(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkCss(full, out);
    else if (entry.name.endsWith('.css')) out.push(full);
  }
  return out;
}

describe('T-20261228-503 全站焦点/选中 token 契约', () => {
  it('theme.css 定义统一焦点/选中 token 且移除 blanket 2px outline', () => {
    for (const token of [
      '--focus-shadow: 0 0 0 1px var(--focus), var(--focus-ring);',
      '--focus-shadow-inset: inset 0 0 0 1px var(--focus);',
      '--focus-shadow-on-fill: 0 0 0 2px var(--surface), 0 0 0 4px var(--focus);',
      '--focus-bg: color-mix(in srgb, var(--brand) 5%, transparent);',
      '--selected-bg: var(--brand-soft);',
      '--selected-border: color-mix(in srgb, var(--brand) 22%, var(--line));',
      '--selected-bar: inset 2px 0 0 var(--brand);',
    ]) {
      expect(themeCss).toContain(token);
    }
    expect(themeCss).not.toMatch(/^:focus-visible\s*\{/m);
    expect(themeCss).not.toMatch(/outline:\s*2px solid/);
    expect(themeCss).toContain(":where(a, button, summary, [role='button'], [tabindex]):focus-visible");
    expect(themeCss).toContain(":where(a, button, summary, [role='button'], [tabindex]):focus:not(:focus-visible)");
  });

  it('全局 blanket 已收敛：index.css / workbench.css 无 2px outline', () => {
    expect(indexCss).not.toMatch(/outline:\s*2px solid/);
    expect(indexCss).toContain('.genui-entry:focus-visible { outline: none; outline-width: 0; box-shadow: var(--focus-shadow-inset);');
    expect(workbenchCss).not.toMatch(/outline:\s*2px solid/);
    expect(workbenchCss).not.toContain('.wb-app :is(button, a):focus-visible');
    expect(workbenchCss).toContain('.wb-composer-box:focus-within');
    expect(workbenchCss).toContain('.conversation-turn:focus-visible');
    expect(workbenchCss).toContain("html[data-resizing='col']");
    expect(workbenchCss).toContain('.wb-session-active');
    expect(workbenchCss).toContain('box-shadow: var(--selected-bar)');
  });

  it('ui.module.css：填充按钮用 on-fill 环，输入/文本域内层无 outline，外壳 focus-within 细边', () => {
    expect(uiCss).toContain('box-shadow: var(--focus-shadow-on-fill);');
    expect(uiCss).toMatch(/\.input:focus,\s*\.input:focus-visible \{ outline: none; outline-width: 0; \}/);
    expect(uiCss).toMatch(/\.textarea:focus,\s*\.textarea:focus-visible \{ outline: none; outline-width: 0; \}/);
    expect(uiCss).toContain('.inputShell:focus-within { border-color: var(--focus); box-shadow: 0 0 0 1px var(--focus); }');
    expect(uiCss).toContain('.textareaShell:focus-within { border-color: var(--focus); box-shadow: 0 0 0 1px var(--focus); }');
    expect(uiCss).toContain('.selectTrigger:focus-visible { outline: none; outline-width: 0; box-shadow: var(--focus-shadow); }');
    expect(uiCss).not.toMatch(/outline:\s*2px solid/);
  });

  it('全站 CSS 不再有 focus 类 2px 方形 outline（仅保留 renderer 选中语义）', () => {
    const allowedSelection = new Set([
      'src/features/artifacts/renderers/PdfArtifactRenderer.module.css',
      'src/features/artifacts/renderers/SpreadsheetArtifactRenderer.module.css',
    ]);
    const files = walkCss(resolve('src')).map((file) => relative(resolve('.'), file).split(sep).join('/'));
    const violations: string[] = [];
    for (const file of files) {
      if (allowedSelection.has(file)) continue;
      const css = readFileSync(resolve(file), 'utf8');
      if (/outline:\s*2px solid/.test(css)) violations.push(file);
    }
    expect(violations).toEqual([]);
    for (const file of allowedSelection) {
      const css = readFileSync(resolve(file), 'utf8');
      const matches = [...css.matchAll(/([^{}]+)\{[^}]*outline:\s*2px solid[^}]*\}/gs)].map((match) => match[1].trim());
      for (const selector of matches) {
        expect(selector, `${file} 的 2px outline 只允许用于选中语义`).not.toMatch(/:focus/);
      }
    }
  });

  it('T-20261228-501 残余焦点规则统一为 --focus-shadow token（键盘可见、鼠标无框）', () => {
    const checks: Array<[string, RegExp]> = [
      [
        'src/components/shared/SafeMarkdown.module.css',
        /\.codeActions button:focus-visible\s*\{[^}]*outline:\s*none;[^}]*outline-width:\s*0;[^}]*box-shadow:\s*var\(--focus-shadow\);/s,
      ],
      [
        'src/features/runtime-workspace/RuntimeWorkspace.module.css',
        /\.scroll:focus-visible\s*\{[^}]*outline:\s*none;[^}]*outline-width:\s*0;[^}]*box-shadow:\s*var\(--focus-shadow-inset\);/s,
      ],
      [
        'src/features/runtime-workspace/inspector/LlmProcessList.module.css',
        /\.reasoningToggle:focus-visible\s*\{[^}]*outline:\s*none;[^}]*outline-width:\s*0;[^}]*box-shadow:\s*var\(--focus-shadow-inset\);[^}]*background:\s*var\(--focus-bg\);/s,
      ],
    ];
    for (const [file, pattern] of checks) {
      const css = readFileSync(resolve(file), 'utf8');
      expect(css, file).not.toMatch(/outline:\s*2px solid/);
      expect(css, file).toMatch(pattern);
    }
  });

  it('产物库已选中行 + 键盘焦点叠加内描边且保留选中填充/左竖条', () => {
    const css = readFileSync(resolve('src/features/artifacts/library/artifactLibrary.module.css'), 'utf8');
    expect(css).toMatch(/\.row\[data-selected='true'\]\s*\{[^}]*border-left-color:\s*var\(--brand\);[^}]*background:\s*var\(--selected-bg\);[^}]*box-shadow:\s*var\(--shadow-card\);/s);
    expect(css).toMatch(/\.row\[data-selected='true'\]:focus-visible\s*\{[^}]*box-shadow:\s*var\(--focus-shadow-inset\),\s*var\(--shadow-card\);/s);
  });

  it('既有 renderer 焦点规则改用 token（不含 2px 方框）', () => {
    const checks: Array<[string, RegExp]> = [
      ['src/features/artifacts/renderers/CodeArtifactRenderer.module.css', /\.draftInput:focus-visible\s*\{[^}]*outline:\s*none;[^}]*box-shadow:\s*0 0 0 1px var\(--focus\);/s],
      ['src/features/artifacts/renderers/CodeContent.module.css', /\.scroll:focus-visible\s*\{[^}]*outline:\s*none;[^}]*box-shadow:\s*var\(--focus-shadow-inset\);/s],
      ['src/features/artifacts/renderers/DiffArtifactRenderer.module.css', /\.hunkHeader:focus-visible\s*\{[^}]*outline:\s*none;[^}]*box-shadow:\s*var\(--focus-shadow-inset\);/s],
      ['src/features/artifacts/renderers/JsonArtifactRenderer.module.css', /\.barButton:focus-visible\s*\{[^}]*outline:\s*none;[^}]*box-shadow:\s*var\(--focus-shadow\);/s],
      ['src/features/artifacts/renderers/MediaArtifactRenderer.module.css', /\.errorActions button:focus-visible\s*\{[^}]*outline:\s*none;[^}]*box-shadow:\s*var\(--focus-shadow\);/s],
      ['src/features/artifacts/renderers/PdfArtifactRenderer.module.css', /\.pageScroller:focus-visible\s*\{[^}]*outline:\s*none;[^}]*box-shadow:\s*var\(--focus-shadow-inset\);/s],
      ['src/features/artifacts/renderers/pptx/PptxArtifactRenderer.module.css', /\.pageInput:focus-visible\s*\{[^}]*outline:\s*none;[^}]*box-shadow:\s*0 0 0 1px var\(--focus\);/s],
      ['src/features/artifacts/renderers/SpreadsheetArtifactRenderer.module.css', /\.search:focus-within\s*\{[^}]*border-color:\s*var\(--focus\);[^}]*box-shadow:\s*0 0 0 1px var\(--focus\);/s],
      ['src/features/artifacts/renderers/legacy-doc/LegacyDocArtifactRenderer.module.css', /\.reader:focus-visible\s*\{[^}]*outline:\s*none;[^}]*box-shadow:\s*var\(--focus-shadow-inset\);/s],
      ['src/features/artifacts/renderers/ArtifactRendererErrorBoundary.module.css', /\.actions button:focus-visible\s*\{[^}]*outline:\s*none;[^}]*box-shadow:\s*var\(--focus-shadow\);/s],
    ];
    for (const [file, pattern] of checks) {
      expect(readFileSync(resolve(file), 'utf8'), file).toMatch(pattern);
    }
  });
});
