import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { JSON_INDENT_MAX_DEPTH, JsonArtifactRenderer } from './JsonArtifactRenderer';
import { collectJsonContainerPaths, JSON_MAX_EXPAND_ALL } from '../viewer/jsonModel';

const scrollRootRef = createRef<HTMLDivElement>();

function installClipboard(ok = true): ReturnType<typeof vi.fn> {
  const writeText = ok ? vi.fn().mockResolvedValue(undefined) : vi.fn().mockRejectedValue(new Error('denied'));
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
  return writeText;
}

function renderJson(content: string, extra: Partial<Parameters<typeof JsonArtifactRenderer>[0]> = {}) {
  return render(<JsonArtifactRenderer
    preview={{ kind: 'text', content }}
    scrollRootRef={scrollRootRef}
    {...extra}
  />);
}

describe('T-20261216-267 JSON 方向 A 行内树', () => {
  it('默认展开根节点，容器 aria-label 带数组/对象描述，全部展开/折叠作用于树', async () => {
    const user = userEvent.setup();
    const onExpandedPathsChange = vi.fn();
    renderJson(JSON.stringify({ name: '报告', items: [1, 2] }), { onExpandedPathsChange });
    expect(screen.getByTestId('json-viewer')).toHaveAttribute('role', 'region');
    expect(screen.getByTestId('json-viewer')).toHaveAccessibleName('JSON 内容');
    expect(screen.getByRole('button', { name: '折叠 根节点 $，对象，2 个字段' })).toHaveAttribute('aria-expanded', 'true');
    const itemsToggle = screen.getByRole('button', { name: '展开 $.items，数组，2 项' });
    expect(itemsToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('1', { exact: true })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '全部展开' }));
    expect(onExpandedPathsChange).toHaveBeenLastCalledWith(expect.arrayContaining(['$', '$.items']));
    expect(screen.getByRole('button', { name: '折叠 $.items，数组，2 项' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByText('1').length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: '全部折叠' }));
    expect(screen.getByRole('button', { name: '展开 根节点 $，对象，2 个字段' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('"name"')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全部折叠' })).toHaveFocus();
  });

  it('超过 300 项只渲染前 300 并显示 role=status 提示', () => {
    const content = JSON.stringify(Array.from({ length: 320 }, (_, index) => index));
    renderJson(content);
    expect(screen.getByRole('status')).toHaveTextContent('仅显示前 300 项，共 320 项。');
    expect(screen.getAllByText('299').length).toBeGreaterThan(0);
    expect(screen.queryByText('300', { exact: true })).not.toBeInTheDocument();
  });

  it('全部展开收集上限 220 个容器', () => {
    const root = {
      items: Array.from({ length: 260 }, (_, index) => ({ index })),
    };
    const paths = collectJsonContainerPaths(root);
    expect(paths).toHaveLength(JSON_MAX_EXPAND_ALL);
    expect(paths[0]).toBe('$');
    expect(paths[1]).toBe('$.items');
    expect(paths).toContain('$.items[217]');
    expect(paths).not.toContain('$.items[218]');
  });

  it('深度超过 40 显示折叠说明而非渲染后代', async () => {
    const user = userEvent.setup();
    let value: unknown = 'leaf';
    for (let index = 0; index < 42; index += 1) value = { a: value };
    renderJson(JSON.stringify(value));
    await user.click(screen.getByRole('button', { name: '全部展开' }));
    expect(screen.getByText('…（层级过深，已折叠）')).toBeInTheDocument();
  });

  it('非法 JSON 显示原文、警告与复制，不显示树', async () => {
    const user = userEvent.setup();
    const writeText = installClipboard();
    const onStatus = vi.fn();
    const raw = '{"a": 1,';
    renderJson(raw, { onStatus });
    expect(screen.getByRole('status')).toHaveTextContent('JSON 语法无效，已显示原文。请检查括号、引号或逗号后重试。');
    expect(screen.getByText('JSON 原文')).toBeInTheDocument();
    expect(screen.queryByText('JSON 树')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '全部展开' })).not.toBeInTheDocument();
    expect(screen.getByTestId('json-raw')).toHaveTextContent(raw);
    await user.click(screen.getByRole('button', { name: '复制' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(raw));
    expect(onStatus).toHaveBeenCalledWith('已复制 JSON');
    expect(await screen.findByText('已复制')).toBeInTheDocument();
  });

  it('复制失败时通过 onStatus 报告明确失败文案并临时显示复制失败', async () => {
    const user = userEvent.setup();
    installClipboard(false);
    const onStatus = vi.fn();
    renderJson('{"a":1}', { onStatus });
    await user.click(screen.getByRole('button', { name: '复制' }));
    await waitFor(() => expect(onStatus).toHaveBeenCalledWith('复制失败，请检查浏览器权限。'));
    expect(await screen.findByText('复制失败')).toBeInTheDocument();
  });

  it('空 JSON 不渲染树与工具条，只展示空态提示', () => {
    renderJson('   \n ');
    expect(screen.getByRole('status')).toHaveTextContent('这个 JSON 文件是空的。');
    expect(screen.queryByTestId('json-viewer')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '复制' })).not.toBeInTheDocument();
  });
});

describe('T-20261217-314 R5 深层 JSON 缩进与触控', () => {
  it('超过缩进上限后不再累计 data-indent=false，深层 toggle 保留完整可访问名', async () => {
    const user = userEvent.setup();
    const root: Record<string, unknown> = { leaf: true };
    let value = root;
    for (let index = 0; index < 12; index += 1) {
      const next: Record<string, unknown> = { leaf: true };
      value.a = next;
      value = next;
    }
    renderJson(JSON.stringify(root));
    await user.click(screen.getByRole('button', { name: '全部展开' }));
    const indented = document.querySelectorAll('[data-indent="true"]');
    const capped = document.querySelectorAll('[data-indent="false"]');
    expect(indented.length).toBeLessThanOrEqual(JSON_INDENT_MAX_DEPTH);
    expect(capped.length).toBeGreaterThan(0);

    const toggles = [...document.querySelectorAll<HTMLButtonElement>('[data-json-toggle]')];
    const deepest = toggles[toggles.length - 1];
    expect(deepest).toBeTruthy();
    expect(deepest.getAttribute('aria-label')).toMatch(/^折叠 \$\.a(?:\.a)+/);
    expect(deepest.textContent).toContain('{1}');
    expect(capped[0].closest('.children, [role="group"]')).toBeTruthy();
  });

  it('深层展开保持 41 个折叠点与层级过深说明（行为不回退）', async () => {
    const user = userEvent.setup();
    let value: unknown = 'leaf';
    for (let index = 0; index < 48; index += 1) value = { [`level${index}`]: value };
    renderJson(JSON.stringify(value));
    await user.click(screen.getByRole('button', { name: '全部展开' }));
    expect(document.querySelectorAll('[data-json-toggle]').length).toBe(41);
    expect(screen.getAllByText(/层级过深，已折叠/).length).toBeGreaterThan(0);
  });
});
