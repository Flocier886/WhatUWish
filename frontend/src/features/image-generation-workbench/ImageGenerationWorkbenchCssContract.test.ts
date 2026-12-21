import { describe, expect, it } from 'vitest';
import themeCss from '@/styles/theme.css?raw';
import workbenchCss from '@/styles/workbench.css?raw';
import uiCss from '@/components/ui/ui.module.css?raw';
import imageCss from './ImageGenerationWorkbench.module.css?raw';

function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace('#', '');
  const normalized = value.length === 3 ? value.split('').map((part) => part + part).join('') : value;
  return [0, 2, 4].map((offset) => parseInt(normalized.slice(offset, offset + 2), 16)) as [number, number, number];
}

function luminance(hex: string): number {
  const channels = hexToRgb(hex).map((channel) => {
    const ratio = channel / 255;
    return ratio <= 0.03928 ? ratio / 12.92 : ((ratio + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(first: string, second: string): number {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function themeToken(name: string): string {
  const match = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(themeCss);
  if (!match) throw new Error(`未找到主题 token --${name}`);
  return match[1];
}

function resolveColor(value: string): string {
  const variable = /^var\(--([a-z-]+)\)$/.exec(value.trim());
  return variable ? themeToken(variable[1]) : value.trim();
}

function selectorColor(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  const color = match ? /color:\s*([^;]+);/.exec(match[1])?.[1] : undefined;
  if (!color) throw new Error(`未找到 ${selector} 的 color`);
  return resolveColor(color);
}

describe('T-237 / T-243 对比度与 390 设置面板 CSS 契约', () => {
  it('composer 会话文件小字与 /images 状态语义对比度 ≥ 4.5:1', () => {
    const canvas = themeToken('canvas');
    const surface = themeToken('surface');
    const composerMeta = selectorColor(workbenchCss, '.wb-composer-existing-file small');

    expect(composerMeta).toBe(themeToken('muted'));
    expect(contrast(composerMeta, surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(composerMeta, canvas)).toBeGreaterThanOrEqual(4.5);

    // 状态标签统一走 Badge tone（生成中=info / 完成=success / 失败=danger），文字在对应 soft 底上均 ≥ 4.5:1。
    const statusPairs: Array<[string, string]> = [
      ['muted', 'surface'],
      ['info', 'info-soft'],
      ['success', 'success-soft'],
      ['danger', 'danger-soft'],
    ];
    for (const [ink, background] of statusPairs) {
      expect(contrast(themeToken(ink), themeToken(background))).toBeGreaterThanOrEqual(4.5);
    }
    expect(uiCss).toMatch(/\.badge\[data-tone='success'\]\s*\{[^}]*color:\s*var\(--success\);/s);
    expect(uiCss).toMatch(/\.badge\[data-tone='danger'\]\s*\{[^}]*color:\s*var\(--danger\);/s);
    expect(uiCss).toMatch(/\.badge\[data-tone='info'\]\s*\{[^}]*color:\s*var\(--info\);/s);
    // 图片工作台不再保留私有 hex/rgba 状态色。
    expect(imageCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
  });

  it('T-243：媒体识别色与文档内容 token 在浅底上对比度 ≥ 4.5:1', () => {
    expect(contrast(themeToken('media-accent'), themeToken('surface'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(themeToken('media-accent'), themeToken('media-accent-soft'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(themeToken('surface'), themeToken('media-accent-strong'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(themeToken('doc-muted'), themeToken('surface'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(themeToken('doc-muted'), themeToken('surface-muted'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(themeToken('warning'), themeToken('warning-soft'))).toBeGreaterThanOrEqual(4.5);
    expect(themeToken('doc-paper')).toBe(themeToken('surface'));
  });

  it('390 生成设置复用共享 Dialog 并收敛为可滚动底部面板', () => {
    const mediaIndex = imageCss.indexOf('@media (max-width: 560px)');
    expect(mediaIndex).toBeGreaterThanOrEqual(0);
    const mobile = imageCss.slice(mediaIndex);
    expect(mobile).toMatch(/\.overlay \{[^}]*align-items: flex-end;[^}]*padding: 0;/s);
    expect(mobile).toMatch(/\.settings \{[^}]*max-height: 92dvh;[^}]*overflow-y: auto;/s);
    expect(mobile).toMatch(/\.settings \{[^}]*border-radius: var\(--radius-overlay\) var\(--radius-overlay\) 0 0;/s);
    expect(mobile).toMatch(/\.settings input \{[^}]*min-height: 48px;/s);
    expect(mobile).toMatch(/\.dialogHeader \.iconButton \{[^}]*width: 48px;[^}]*height: 48px;/s);
    // T-402：390 停止生成按钮触控目标 ≥44。
    expect(mobile).toMatch(/\.cancelButton,[\s\S]*?min-height: 44px;/);
  });

  it('T-240：390 图片预览全屏，桌面保持 inset 3vh 3vw 预览布局', () => {
    const desktopPreview = /\.previewDialog\s*\{([^}]*)\}/s.exec(imageCss);
    expect(desktopPreview).not.toBeNull();
    expect(desktopPreview![1]).toMatch(/inset:\s*3vh 3vw;/);
    expect(imageCss).toMatch(/\.previewDialog img \{[^}]*max-width: 100%;[^}]*max-height: 94vh;[^}]*object-fit: contain;/s);
    expect(imageCss).toMatch(/\.overlay, \.editorOverlay, \.previewOverlay \{[^}]*position: fixed;[^}]*inset: 0;/s);

    const desktopRuleIndex = imageCss.search(/\.previewDialog\s*\{/);
    const mobileIndex = imageCss.indexOf('@media (max-width: 560px)');
    expect(desktopRuleIndex).toBeGreaterThanOrEqual(0);
    expect(mobileIndex).toBeGreaterThan(desktopRuleIndex);
    const mobile = imageCss.slice(mobileIndex);
    expect(mobile).toMatch(/\.previewDialog \{[^}]*inset: 0;[^}]*width: 100%;[^}]*height: 100%;[^}]*max-width: none;[^}]*max-height: none;[^}]*border-radius: 0;/s);
  });
});
