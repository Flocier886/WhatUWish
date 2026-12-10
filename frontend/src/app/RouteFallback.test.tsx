import { lazy } from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LazyRoute, RouteErrorFallback, RouteLoadingFallback } from './RouteFallback';

describe('路由 lazy 边界', () => {
  it('加载态是 role=status，并给出“正在打开…”文案', () => {
    render(<RouteLoadingFallback />);

    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('正在打开…');
    expect(status).toHaveAttribute('aria-busy', 'true');
  });

  it('失败态显示重试文案，重试按钮可键盘聚焦', () => {
    render(<RouteErrorFallback onRetry={() => undefined} />);

    expect(screen.getByRole('heading', { name: '页面加载失败，请重试' })).toBeInTheDocument();
    const retry = screen.getByRole('button', { name: '重试' });
    expect(retry).toHaveFocus();
  });

  it('离线时失败态提示网络不可用', () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    try {
      render(<RouteErrorFallback onRetry={() => undefined} />);
      expect(screen.getByRole('heading', { name: '网络不可用，请检查连接' })).toBeInTheDocument();
    } finally {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    }
  });

  it('chunk 首次失败后重试会重新导入并渲染页面', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let calls = 0;
    const loader = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new Error('chunk load failed');
      return { default: () => <div>恢复后的页面</div> };
    });

    try {
      render(<LazyRoute page={lazy(loader)} loader={loader} />);

      expect(await screen.findByRole('heading', { name: '页面加载失败，请重试' })).toBeInTheDocument();
      screen.getByRole('button', { name: '重试' }).click();
      expect(await screen.findByText('恢复后的页面')).toBeInTheDocument();
      expect(loader).toHaveBeenCalledTimes(2);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('持续失败的 chunk 只导入一次，不进入渲染重试循环', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const loader = vi.fn(async () => {
      throw new Error('chunk load failed');
    });

    try {
      render(<LazyRoute page={lazy(loader)} loader={loader} />);

      expect(await screen.findByRole('heading', { name: '页面加载失败，请重试' })).toBeInTheDocument();
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(loader).toHaveBeenCalledTimes(1);
    } finally {
      errorSpy.mockRestore();
    }
  });
});
