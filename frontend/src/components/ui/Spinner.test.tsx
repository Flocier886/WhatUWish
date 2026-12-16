import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Spinner } from './Spinner';
import uiCss from './ui.module.css?raw';

describe('Spinner', () => {
  it('默认装饰性：aria-hidden 且不带 role，避免重复播报', () => {
    const { container } = render(<Spinner size={22} />);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('width', '22');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('提供 label 时作为 status 播报并带可访问名称', () => {
    render(<Spinner label="正在加载图片" />);
    expect(screen.getByRole('status', { name: '正在加载图片' })).toBeInTheDocument();
  });

  it('复用 ui.module.css 的 spin 动效，并在 reduced-motion 下关闭动画', () => {
    expect(uiCss).toContain('.spin { animation: spin 900ms linear infinite; }');
    const reducedMotion = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/.exec(uiCss)?.[1] ?? '';
    expect(reducedMotion).toMatch(/\.spin \{ animation: none; \}/);
  });
});
