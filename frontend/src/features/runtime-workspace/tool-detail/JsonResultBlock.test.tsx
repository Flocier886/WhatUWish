import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { JsonResultBlock, tokenizeJsonLine } from './JsonResultBlock';
import styles from './ToolDetailPanel.module.css';
import toolDetailCss from './ToolDetailPanel.module.css?raw';
import themeCss from '../../../styles/theme.css?raw';

function tokenSpan(container: HTMLElement, text: string): HTMLElement | undefined {
  return Array.from(container.querySelectorAll<HTMLElement>('code span'))
    .find((span) => span.textContent === text && span.children.length === 0);
}

function lineCount(container: HTMLElement): number {
  return container.querySelector('code')!.textContent!.split('\n').length;
}

describe('JsonResultBlock（工具详情 JSON 查看器）', () => {
  it('对象/数组 token 分级：key/string/number/boolean/null 与文本正确', () => {
    const text = JSON.stringify({ name: '清单', count: 3, ok: true, none: null }, null, 2);
    const { container } = render(<JsonResultBlock operationId="json-token" text={text} label="结果" />);
    expect(screen.getByRole('region', { name: 'JSON 结果' })).toBeInTheDocument();
    expect(tokenSpan(container, '"name"')).toHaveClass(styles.jsonKey);
    expect(tokenSpan(container, '"清单"')).toHaveClass(styles.jsonString);
    expect(tokenSpan(container, '3')).toHaveClass(styles.jsonNumber);
    expect(tokenSpan(container, 'true')).toHaveClass(styles.jsonBoolean);
    expect(tokenSpan(container, 'null')).toHaveClass(styles.jsonNull);
    expect(container.querySelector('code')?.textContent).toBe(text);
  });

  it('可滚动 JSON pre 键盘可达：tabIndex 0 与独立可访问名称', () => {
    const text = JSON.stringify({ key: 'value' }, null, 2);
    const { container, rerender } = render(<JsonResultBlock operationId="json-focus" text={text} label="原始结果" />);
    let pre = container.querySelector('pre')!;
    expect(pre).toHaveAttribute('tabindex', '0');
    expect(pre).toHaveAttribute('aria-label', '原始结果 JSON 内容');
    rerender(<JsonResultBlock operationId="json-focus" text={text} />);
    pre = container.querySelector('pre')!;
    expect(pre).toHaveAttribute('tabindex', '0');
    expect(pre).toHaveAttribute('aria-label', 'JSON 内容');
  });

  it('数组与转义字符串也按行 token 化', () => {
    const text = JSON.stringify(['a"b', { key: 'v' }], null, 2);
    const { container } = render(<JsonResultBlock operationId="json-array" text={text} />);
    expect(tokenSpan(container, '"a\\"b"')).toHaveClass(styles.jsonString);
    expect(tokenSpan(container, '"key"')).toHaveClass(styles.jsonKey);
    const tokens = tokenizeJsonLine('  "a:\\"b\\"": "v"');
    expect(tokens.map((token) => token.kind)).toEqual(['plain', 'key', 'punct', 'plain', 'string']);
  });

  it('复制按钮复制完整清洗文本并显示已复制反馈', async () => {
    const user = userEvent.setup();
    const text = JSON.stringify({ path: 'w9-checklist.md', count: 3 }, null, 2);
    const clipboardWrite = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    render(<JsonResultBlock operationId="json-copy" text={text} label="结果" />);
    await user.click(screen.getByRole('button', { name: '复制 JSON' }));
    expect(clipboardWrite).toHaveBeenCalledWith(text);
    expect(await screen.findByRole('status')).toHaveTextContent('已复制');
    clipboardWrite.mockRestore();
  });

  it('超过 20 行默认只显示前 8 行，展开全部/收起，重渲染保持展开态', async () => {
    const text = JSON.stringify(Object.fromEntries(Array.from({ length: 25 }, (_, index) => [`key${index}`, index])), null, 2);
    const total = text.split('\n').length;
    expect(total).toBeGreaterThan(20);
    const user = userEvent.setup();
    const { container, rerender } = render(<JsonResultBlock operationId="json-fold" text={text} label="结果" />);
    expect(lineCount(container)).toBe(8);
    expect(screen.queryByText('"key8"')).toBeNull();
    const expand = screen.getByRole('button', { name: `展开全部（${total} 行）` });
    expect(expand).toHaveAttribute('aria-expanded', 'false');
    await user.click(expand);
    expect(lineCount(container)).toBe(total);
    expect(screen.getByText('"key8"')).toBeInTheDocument();
    rerender(<JsonResultBlock operationId="json-fold" text={text} label="结果" />);
    expect(lineCount(container)).toBe(total);
    const collapse = screen.getByRole('button', { name: '收起' });
    expect(collapse).toHaveAttribute('aria-expanded', 'true');
    await user.click(collapse);
    expect(lineCount(container)).toBe(8);
  });

  it('折叠记忆存在模块 Map，按 operationId + label 卸载重挂后仍保持展开态', async () => {
    const text = JSON.stringify(Object.fromEntries(Array.from({ length: 25 }, (_, index) => [`memory${index}`, index])), null, 2);
    const total = text.split('\n').length;
    const user = userEvent.setup();
    const first = render(<JsonResultBlock operationId="json-memory" text={text} label="结果" />);
    expect(lineCount(first.container)).toBe(8);
    await user.click(screen.getByRole('button', { name: `展开全部（${total} 行）` }));
    expect(lineCount(first.container)).toBe(total);
    first.unmount();

    const second = render(<JsonResultBlock operationId="json-memory" text={text} label="结果" />);
    expect(lineCount(second.container)).toBe(total);
    expect(screen.getByRole('button', { name: '收起' })).toHaveAttribute('aria-expanded', 'true');
    await user.click(screen.getByRole('button', { name: '收起' }));
    expect(lineCount(second.container)).toBe(8);
  });

  it('T-20261217-298：JSON 语法 token 对齐 theme.css --json-* 语义映射，无旧别名或硬编码色', () => {
    expect(themeCss).toMatch(/--json-key:\s*var\(--brand\);/);
    expect(themeCss).toMatch(/--json-string:\s*var\(--success\);/);
    expect(themeCss).toMatch(/--json-number:\s*var\(--warning\);/);
    expect(themeCss).toMatch(/--json-boolean:\s*var\(--ink\);/);
    expect(themeCss).toMatch(/--json-null:\s*var\(--muted\);/);
    expect(themeCss).toMatch(/--json-punct:\s*var\(--ink-soft\);/);

    const start = toolDetailCss.indexOf('.jsonKey');
    const end = toolDetailCss.indexOf('.textButton');
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const jsonBlock = toolDetailCss.slice(start, end);
    expect(jsonBlock).toMatch(/\.jsonKey\s*\{[^}]*color:\s*var\(--json-key\);[^}]*font-weight:\s*500;/);
    expect(jsonBlock).toMatch(/\.jsonString\s*\{[^}]*color:\s*var\(--json-string\);/);
    expect(jsonBlock).toMatch(/\.jsonNumber\s*\{[^}]*color:\s*var\(--json-number\);/);
    expect(jsonBlock).toMatch(/\.jsonBoolean\s*\{[^}]*color:\s*var\(--json-boolean\);[^}]*font-weight:\s*600;/);
    expect(jsonBlock).toMatch(/\.jsonNull\s*\{[^}]*color:\s*var\(--json-null\);/);
    expect(jsonBlock).toMatch(/\.jsonPunct\s*\{[^}]*color:\s*var\(--json-punct\);/);
    expect(jsonBlock).not.toMatch(/--green|--danger|#[0-9a-fA-F]{3,8}\b|rgba?\(/);
    expect(toolDetailCss).not.toMatch(/--green\b/);
  });
});
