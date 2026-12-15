import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AppError } from './app-error';
import { ErrorNotice } from './ErrorNotice';
import { mapErrorPresentation } from './error-presentation';

describe('mapErrorPresentation', () => {
  it('登录过期映射为整页错误，并保留 next 回跳', () => {
    const presentation = mapErrorPresentation(new AppError({
      status: 401,
      code: 'AUTH_EXPIRED',
      message: '登录已过期，请重新登录',
      action: 'LOGIN',
      traceId: 'trace-1',
    }), { nextPath: '/c/1?panel=files' });

    expect(presentation).toMatchObject({
      kind: 'page',
      title: '需要重新登录',
      message: '登录已过期，请重新登录',
      actionLabel: '重新登录',
      actionHref: '/login?next=%2Fc%2F1%3Fpanel%3Dfiles',
      details: { label: '详情', traceId: 'trace-1' },
    });
  });

  it('登录凭据错误映射为 inline，不触发整页登录回退', () => {
    const presentation = mapErrorPresentation(new AppError({
      status: 401,
      code: 'AUTH_FAILED',
      message: '登录名或密码错误',
      action: 'FIX_INPUT',
    }));

    expect(presentation).toMatchObject({ kind: 'inline', title: '登录失败' });
    expect(presentation.actionHref).toBeUndefined();
  });

  it('参数错误映射为 inline，且 FIX_INPUT 不显示重试按钮', () => {
    const presentation = mapErrorPresentation(new AppError({
      status: 400,
      code: 'VALIDATION_FAILED',
      message: '请求参数有误，请检查后重试',
      action: 'FIX_INPUT',
    }));

    expect(presentation).toMatchObject({ kind: 'inline', title: '请求参数有误' });
    expect(presentation.actionLabel).toBeUndefined();
    expect(presentation.details).toBeUndefined();
  });

  it('限流映射为 inline 重试，409 映射为刷新而不是重试', () => {
    const limited = mapErrorPresentation(new AppError({ status: 429, code: 'RATE_LIMITED', message: '请求过于频繁', retryable: true, action: 'RETRY' }));
    expect(limited).toMatchObject({ kind: 'inline', actionLabel: '重试' });

    const conflict = mapErrorPresentation(new AppError({ status: 409, code: 'CONFLICT', message: '数据状态已变化', action: 'REFRESH' }));
    expect(conflict).toMatchObject({ kind: 'inline', actionLabel: '刷新' });
  });

  it('404 与 5xx 映射为整页错误', () => {
    expect(mapErrorPresentation(new AppError({ status: 404, code: 'NOT_FOUND', message: '内容不存在', action: 'BACK' })).kind).toBe('page');
    expect(mapErrorPresentation(new AppError({ status: 500, code: 'INTERNAL', message: '服务异常', action: 'CONTACT_SUPPORT' })).kind).toBe('page');
  });
});

describe('ErrorNotice', () => {
  it('traceId 收在默认折叠的详情区，主文案不包含 traceId', () => {
    const presentation = mapErrorPresentation(new AppError({
      status: 500,
      code: 'INTERNAL',
      message: '服务出现异常，请联系支持',
      action: 'CONTACT_SUPPORT',
      traceId: 'trace-abc',
    }));
    const { container } = render(<ErrorNotice presentation={presentation} />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveAttribute('data-variant', 'page');
    expect(alert).toHaveTextContent('服务出现异常，请联系支持');
    const details = container.querySelector('details');
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute('open');
    expect(details).toHaveTextContent('详情');
    expect(details).toHaveTextContent('trace-abc');
  });

  it('有动作时渲染按钮并回调', () => {
    const onAction = vi.fn();
    render(<ErrorNotice
      presentation={mapErrorPresentation(new AppError({ status: 429, code: 'RATE_LIMITED', message: '请求过于频繁', retryable: true, action: 'RETRY' }))}
      onAction={onAction}
    />);

    expect(screen.getByRole('alert')).toHaveAttribute('data-variant', 'inline');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('登录动作渲染为带 next 的链接', () => {
    render(<ErrorNotice presentation={mapErrorPresentation(new AppError({
      status: 401, code: 'AUTH_REQUIRED', message: '请先登录', action: 'LOGIN',
    }), { nextPath: '/images' })} />);

    expect(screen.getByRole('link', { name: '重新登录' })).toHaveAttribute('href', '/login?next=%2Fimages');
  });
});
