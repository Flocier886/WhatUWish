import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import themeCss from './theme.css?raw';

/**
 * T-48 S5 token 守卫（S5a 完成于 T-243，冻结 7 文件清零于 T-244）：
 * - 扫描 styles/workbench.css、styles/index.css、components/ui/*.module.css、features/**\/*.module.css；
 * - 禁止 #hex / rgb( / rgba( / hsl( / hsla(；颜色必须来自 theme.css 语义 token；
 * - 仅剩 S5b 尚未迁移的 conversation/** 与 runtime-workspace/** 显式列入 PENDING_S5B；
 *   其余任意文件出现命中立即失败（无冻结/新增例外）。
 */
const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/gi;

const PENDING_S5B_PREFIXES = [
  'src/features/conversation/',
  'src/features/runtime-workspace/',
] as const;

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
  it('theme 外 CSS 无未登记的硬编码色；仅 PENDING_S5B 例外逐条打印', () => {
    const pending: Record<string, string[]> = {};
    const violations: Record<string, string[]> = {};
    const summary: string[] = [];

    for (const file of collectTargets()) {
      const hits = scanFile(file);
      if (hits.length === 0) continue;
      if (PENDING_S5B_PREFIXES.some((prefix) => file.startsWith(prefix))) {
        pending[file] = hits;
        continue;
      }
      violations[file] = hits;
    }

    const pendingCount = Object.values(pending).reduce((sum, hits) => sum + hits.length, 0);
    summary.push(`[token-guard] PENDING_S5B 允许 ${Object.keys(pending).length} 个文件 / ${pendingCount} 处命中`);
    for (const [file, hits] of Object.entries(pending)) {
      summary.push(`  PENDING_S5B ${file} (${hits.length})`);
      for (const hit of hits) summary.push(`    ${hit}`);
    }
    if (Object.keys(violations).length > 0) {
      summary.push('[token-guard] 未登记命中（失败）:');
      for (const [file, hits] of Object.entries(violations)) {
        summary.push(`  VIOLATION ${file} (${hits.length})`);
        for (const hit of hits) summary.push(`    ${hit}`);
      }
    }
    console.log(summary.join('\n'));

    expect(violations, '存在未登记的硬编码色，请改成 theme.css 语义 token 或 color-mix').toEqual({});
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
});
