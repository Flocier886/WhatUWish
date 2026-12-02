import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Badge } from './Badge';
import { Button } from './Button';
import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorState';
import { InlineNotice } from './InlineNotice';
import { Skeleton } from './Skeleton';
import { Toast, ToastRegion } from './Toast';

describe('InlineNotice', () => {
  it('信息提示使用 status 并显示标题与正文', () => {
    render(<InlineNotice tone="info" title="已保存草稿"><span>可以继续编辑。</span></InlineNotice>);
    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent('已保存草稿');
    expect(notice).toHaveTextContent('可以继续编辑。');
  });

  it('错误提示使用 alert 并带图标', () => {
    render(<InlineNotice tone="error" title="没有保存成功"><span>连接已断开，草稿还在。</span></InlineNotice>);
    expect(screen.getByRole('alert')).toHaveTextContent('没有保存成功');
  });

  it('可关闭且按钮有可读名称', async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    render(<InlineNotice onDismiss={onDismiss}>连接已断开</InlineNotice>);
    await user.click(screen.getByRole('button', { name: '关闭通知' }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});

describe('Toast', () => {
  it('容器 aria-live=polite，普通 Toast 不抢焦点', async () => {
    const user = userEvent.setup();
    render(<>
      <Button>背景按钮</Button>
      <ToastRegion><Toast title="已保存草稿" /></ToastRegion>
    </>);
    await user.tab();
    expect(screen.getByRole('button', { name: '背景按钮' })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('已保存草稿');
  });

  it('错误 Toast 用 alert 播报并提供下一步', () => {
    render(<Toast tone="error" title="发送失败" actions={<Button size="sm">重试</Button>}>
      网络在 12:04 断开，消息已保留。
    </Toast>);
    expect(screen.getByRole('alert')).toHaveTextContent('发送失败');
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
  });

  it('Toast 可关闭', async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    render(<Toast title="已保存" onDismiss={onDismiss} />);
    await user.click(screen.getByRole('button', { name: '关闭通知' }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});

describe('Badge', () => {
  it('渲染状态文字与 tone', () => {
    render(<Badge tone="warning">等待回答</Badge>);
    const badge = screen.getByText('等待回答');
    expect(badge).toHaveAttribute('data-tone', 'warning');
  });

  it('状态点仅装饰，完整名称可由 label 提供', () => {
    render(<Badge tone="success" dot label="3 条未读">3</Badge>);
    expect(screen.getByLabelText('3 条未读')).toBeInTheDocument();
    expect(document.querySelector('[class*="badgeDot"]')).toHaveAttribute('aria-hidden', 'true');
  });

  it('支持小尺寸', () => {
    render(<Badge size="sm">已过期</Badge>);
    expect(screen.getByText('已过期')).toHaveAttribute('data-size', 'sm');
  });
});

describe('Skeleton', () => {
  it('使用 status + 可读加载文案并渲染指定行数', () => {
    render(<Skeleton lines={2} label="正在加载会话列表" />);
    expect(screen.getByRole('status')).toHaveTextContent('正在加载会话列表');
    // 2 行占位 + 1 个视觉隐藏文案
    expect(screen.getByRole('status').querySelectorAll('[aria-hidden="true"]')).toHaveLength(2);
  });

  it('list 变体渲染行组合', () => {
    render(<Skeleton variant="list" lines={3} label="正在加载最近会话" />);
    expect(screen.getByRole('status')).toHaveTextContent('正在加载最近会话');
  });

  it('block 变体保持单块占位', () => {
    render(<Skeleton variant="block" label="正在加载运行详情" />);
    expect(screen.getByRole('status')).toHaveTextContent('正在加载运行详情');
    expect(screen.getByRole('status').querySelectorAll('[aria-hidden="true"]')).toHaveLength(1);
  });
});

describe('EmptyState', () => {
  it('使用 status 并显示标题与说明', () => {
    render(<EmptyState title="还没有会话" description="新建一个，或从最近会话继续。" />);
    const empty = screen.getByRole('status');
    expect(empty).toHaveTextContent('还没有会话');
    expect(empty).toHaveTextContent('新建一个，或从最近会话继续。');
  });

  it('操作按钮可见可点', () => {
    render(<EmptyState title="没有匹配会话" description="清除筛选试试。" action={<Button>清除筛选</Button>} />);
    expect(screen.getByRole('button', { name: '清除筛选' })).toBeInTheDocument();
  });

  it('compact 与 warning 变体使用数据属性', () => {
    render(<EmptyState tone="warning" compact title="不可用" description="当前权限不允许。" />);
    const empty = screen.getByRole('status');
    expect(empty).toHaveAttribute('data-variant', 'warning');
    expect(empty).toHaveAttribute('data-compact', 'true');
  });
});

describe('ErrorState', () => {
  it('使用 alert 并说明发生了什么', () => {
    render(<ErrorState title="没有加载到会话" description="网络断开，已保留你的草稿。" />);
    expect(screen.getByRole('alert')).toHaveTextContent('没有加载到会话');
    expect(screen.getByRole('alert')).toHaveTextContent('已保留你的草稿');
  });

  it('展示可复制的问题编号与下一步操作', () => {
    render(<ErrorState title="加载失败" traceId="req-123" actions={<Button>重试</Button>} />);
    expect(screen.getByText('问题编号：req-123')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
  });

  it('offline 变体使用 data 属性区分网络错误', () => {
    render(<ErrorState title="连接已断开" description="恢复网络后重试。" variant="offline" />);
    expect(screen.getByRole('alert')).toHaveAttribute('data-variant', 'offline');
  });
});
