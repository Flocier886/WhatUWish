import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import workbenchCss from '@/styles/workbench.css?raw';
import { AuthLoadingScreen, FullScreenLoading } from './RouteState';

describe('RouteState 认证/全屏加载态', () => {
  it('T-20261215-234：AuthLoading 保留语义，并以跨列居中规则避免 1440 左列布局', () => {
    render(<AuthLoadingScreen />);
    const main = screen.getByRole('main', { name: '正在恢复登录状态' });
    expect(main).toHaveClass('auth-screen');
    expect(main.querySelector('.auth-loading')).toHaveTextContent('正在恢复登录状态…');
    expect(workbenchCss).toMatch(/\.auth-screen\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)/);
    const rule = workbenchCss.match(/\.auth-screen\s*>\s*\.auth-loading\s*\{([^}]*)\}/);
    expect(rule, '缺少 .auth-screen > .auth-loading 居中规则').not.toBeNull();
    expect(rule?.[1]).toContain('grid-column: 1 / -1;');
    expect(rule?.[1]).toContain('place-self: center;');
  });

  it('FullScreenLoading 保持原标签与结构', () => {
    render(<FullScreenLoading label="正在打开…" />);
    const main = screen.getByRole('main', { name: '正在打开…' });
    expect(main).toHaveClass('auth-screen');
    expect(main.querySelector('.auth-loading')).toHaveTextContent('正在打开…');
  });
});
