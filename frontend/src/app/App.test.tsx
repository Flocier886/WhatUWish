import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RuntimeProvider } from './RuntimeProvider';
import { App } from './App';
import { AuthContext, type AuthContextValue } from './auth-context';
import { DemoRuntimeDataSource } from '@/mocks/DemoRuntimeDataSource';

const noop = async () => undefined;
const authenticated: AuthContextValue = {
  status: 'authenticated',
  account: { userId: 'u-1', loginName: 'alice', nickname: 'Alice', role: 'USER' },
  accessToken: 'access-test',
  login: noop,
  register: noop,
  logout: noop,
  logoutAll: noop,
  changePassword: noop,
};

function renderApp() {
  return render(<AuthContext.Provider value={authenticated}><RuntimeProvider dataSource={new DemoRuntimeDataSource()}><App /></RuntimeProvider></AuthContext.Provider>);
}

describe('App', () => {
  it('加载 AI 对话工作台的主要工作区域', async () => {
    renderApp();
    await waitFor(() => expect(screen.getByRole('button', { name: '新建对话' })).toBeInTheDocument());
    expect(screen.getByRole('complementary', { name: '会话导航' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('region', { name: '当前会话消息' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '打开图片生成工作台' }));
    expect(screen.getByRole('region', { name: '图片生成工作台' })).toBeInTheDocument();
  });

  it('手机会话抽屉关闭后焦点回到打开按钮', async () => {
    renderApp();
    await waitFor(() => expect(screen.getByRole('button', { name: '打开会话导航' })).toBeInTheDocument());
    const trigger = screen.getByRole('button', { name: '打开会话导航' });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('dialog', { name: '会话导航' }).querySelector('.sheet-dismiss')!);
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});
