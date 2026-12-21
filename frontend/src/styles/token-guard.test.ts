import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import themeCss from './theme.css?raw';

/**
 * T-48 S5 token 守卫（S5a 完成于 T-243，冻结 7 文件清零于 T-244，S5b 清零 conversation/runtime-workspace 于 T-255）：
 * - 扫描 styles/workbench.css、styles/index.css、components/ui/*.module.css、features/**\/*.module.css；
 * - 禁止 #hex / rgb( / rgba( / hsl( / hsla(；颜色必须来自 theme.css 语义 token 或 color-mix；
 * - S5b 已删除 S5b 例外 allowlist，theme 之外任意文件出现命中立即失败。
 */
const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/gi;

function normalize(path: string): string {
  return path.split(sep).join('/');
}

function collectModuleCss(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectModuleCss(full, out);
    else if (entry.name.endsWith('.module.css')) out.push(normalize(relative(process.cwd(), full)));
  }
  return out;
}

function collectTargets(): string[] {
  return [
    'src/styles/workbench.css',
    'src/styles/index.css',
    ...collectModuleCss(resolve('src/components/ui')),
    ...collectModuleCss(resolve('src/features')),
  ].sort();
}

function scanFile(file: string): string[] {
  const text = readFileSync(resolve(file), 'utf8');
  const hits: string[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    const matches = line.match(COLOR_RE);
    if (!matches) return;
    for (const match of matches) {
      hits.push(`${file}:${index + 1}  ${match}  | ${line.trim().slice(0, 140)}`);
    }
  });
  return hits;
}

describe('T-48 S5 token 守卫', () => {
  it('theme 外 CSS 无硬编码色（无例外 allowlist）', () => {
    const violations: Record<string, string[]> = {};
    let total = 0;

    for (const file of collectTargets()) {
      const hits = scanFile(file);
      if (hits.length === 0) continue;
      violations[file] = hits;
      total += hits.length;
    }

    const summary = [`[token-guard] theme 外硬编码色 ${total} 处 / ${Object.keys(violations).length} 个文件`];
    for (const [file, hits] of Object.entries(violations)) {
      summary.push(`  VIOLATION ${file} (${hits.length})`);
      for (const hit of hits) summary.push(`    ${hit}`);
    }
    console.log(summary.join('\n'));

    expect(violations, '存在 theme 之外的硬编码色，请改成 theme.css 语义 token 或 color-mix').toEqual({});
  });

  it('S5b 迁移路径（conversation/runtime-workspace）零命中', () => {
    const s5bFiles = collectTargets().filter((file) =>
      file.startsWith('src/features/conversation/') || file.startsWith('src/features/runtime-workspace/'));
    expect(s5bFiles.length).toBeGreaterThan(0);
    for (const file of s5bFiles) {
      expect(scanFile(file), `${file} 属于 S5b 迁移路径，不得再有硬编码色`).toEqual([]);
    }
  });

  it('新增的 S5a 媒体/文档 token 在 theme.css 定义，且本切片及 T-244 迁移路径零命中', () => {
    for (const name of [
      'media-accent', 'media-accent-strong', 'media-accent-soft', 'media-preview-bg',
      'doc-paper', 'doc-border', 'doc-muted', 'doc-highlight',
    ]) {
      expect(themeCss, `缺少 token --${name}`).toMatch(new RegExp(`--${name}:\\s*#[0-9a-fA-F]{6};`));
    }
    const zeroHitPaths = [
      'src/styles/index.css',
      'src/styles/workbench.css',
      'src/features/artifacts/ArtifactPreview.module.css',
      'src/features/artifacts/library/artifactLibrary.module.css',
      'src/features/artifacts/workspace/ArtifactViewerPane.module.css',
      'src/features/prompt-contexts/MarkdownSelectionMenu.module.css',
      'src/features/web-element-picker/WebElementPickerUi.module.css',
    ];
    for (const file of collectTargets()) {
      const inSlice = file.startsWith('src/features/image-generation-workbench/')
        || file.startsWith('src/features/sessions/')
        || file.startsWith('src/features/artifacts/renderers/')
        || file.startsWith('src/components/ui/')
        || zeroHitPaths.includes(file);
      if (!inSlice) continue;
      expect(scanFile(file), `${file} 属于本切片或 T-244 已迁移路径，不得再有硬编码色`).toEqual([]);
    }
  });

  it('S5b 新增焦点环/浮层阴影 token 在 theme.css 定义', () => {
    for (const name of ['focus-ring', 'shadow-sheet', 'shadow-sheet-lg']) {
      expect(themeCss, `缺少 token --${name}`).toMatch(new RegExp(`--${name}:`));
    }
  });
});
