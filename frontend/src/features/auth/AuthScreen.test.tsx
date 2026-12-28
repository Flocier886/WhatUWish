import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/app/auth-context';
import { AuthScreen } from './AuthScreen';

function renderAuth() {
  const login = vi.fn(async () => undefined);
  const register = vi.fn(async () => undefined);
  const auth: AuthContextValue = {
    status: 'anonymous',
    account: null,
    accessToken: null,
    login,
    register,
    logout: async () => undefined,
    logoutAll: async () => undefined,
    changePassword: async () => undefined,
  };
  render(<AuthContext.Provider value={auth}><AuthScreen /></AuthContext.Provider>);
  return { login, register };
}

function fillRegister(overrides: { loginName?: string; nickname?: string; password?: string; confirmPassword?: string } = {}) {
  fireEvent.click(screen.getByRole('tab', { name: '注册' }));
  fireEvent.change(screen.getByLabelText('登录名'), { target: { value: overrides.loginName ?? 'alice' } });
  fireEvent.change(screen.getByLabelText('昵称'), { target: { value: overrides.nickname ?? 'Alice' } });
  fireEvent.change(screen.getByLabelText('密码'), { target: { value: overrides.password ?? 'correct-horse1' } });
  fireEvent.change(screen.getByLabelText('确认密码'), {
    target: { value: overrides.confirmPassword ?? overrides.password ?? 'correct-horse1' },
  });
}

function submitRegister() {
  fireEvent.click(screen.getByRole('button', { name: '创建账号' }));
}

describe('AuthScreen 注册校验', () => {
  it('确认密码不一致时拦截注册并就地提示，且不清空已填内容', () => {
    const { register } = renderAuth();
    fillRegister({ confirmPassword: 'different-horse' });
    submitRegister();

    const error = screen.getByText('两次输入的密码不一致');
    expect(error).toHaveAttribute('role', 'alert');
    expect(register).not.toHaveBeenCalled();
    expect(screen.getByLabelText('登录名')).toHaveValue('alice');
    expect(screen.getByLabelText('昵称')).toHaveValue('Alice');
    expect(screen.getByLabelText('密码')).toHaveValue('correct-horse1');
    expect(screen.getByLabelText('确认密码')).toHaveValue('different-horse');
  });

  it('注册密码少于 8 位时拦截并提示长度要求', () => {
    const { register } = renderAuth();
    fillRegister({ password: 'short' });
    submitRegister();

    expect(screen.getByText('密码至少 8 位')).toHaveAttribute('role', 'alert');
    expect(register).not.toHaveBeenCalled();
  });

  it('确认密码匹配后调用注册流程', async () => {
    const { register } = renderAuth();
    fillRegister();
    submitRegister();

    await waitFor(() => expect(register).toHaveBeenCalledWith({
      loginName: 'alice', password: 'correct-horse1', nickname: 'Alice',
    }));
  });

  it('登录模式不显示确认密码，切回登录后再次隐藏', () => {
    renderAuth();
    expect(screen.queryByLabelText('确认密码')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '注册' }));
    expect(screen.getByLabelText('确认密码')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '登录' }));
    expect(screen.queryByLabelText('确认密码')).not.toBeInTheDocument();
  });

  it('字段错误通过 aria-invalid 与 aria-describedby 关联到对应输入框', () => {
    renderAuth();
    fillRegister({ confirmPassword: 'different-horse' });
    submitRegister();

    const confirmInput = screen.getByLabelText('确认密码');
    expect(confirmInput).toHaveAttribute('aria-invalid', 'true');
    const confirmErrorId = confirmInput.getAttribute('aria-describedby');
    expect(confirmErrorId).toBe('auth-confirm-password-error');
    expect(document.getElementById(confirmErrorId!)).toHaveTextContent('两次输入的密码不一致');
    expect(screen.getByLabelText('密码')).not.toHaveAttribute('aria-invalid');
  });

  it('错误出现后输入框可访问名称仍精确为字段名', () => {
    renderAuth();
    fillRegister({ password: 'short', confirmPassword: 'different-horse' });
    submitRegister();

    expect(screen.getByText('密码至少 8 位')).toBeInTheDocument();
    expect(screen.getByText('两次输入的密码不一致')).toBeInTheDocument();
    expect(screen.getByLabelText('密码')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('确认密码')).toHaveAttribute('aria-invalid', 'true');
  });

  it('缺项文案沿用既有提示', () => {
    renderAuth();
    fireEvent.click(screen.getByRole('tab', { name: '注册' }));
    submitRegister();

    expect(screen.getByRole('alert')).toHaveTextContent('请输入登录名和密码');
  });

  it('注册页密码提示与 placeholder 同步新规则', () => {
    renderAuth();
    fireEvent.click(screen.getByRole('tab', { name: '注册' }));
    const password = screen.getByLabelText('密码');
    expect(password).toHaveAttribute('placeholder', '至少 8 位，且同时包含数字和英文字母');
    const hint = document.getElementById('auth-password-hint');
    expect(hint).toHaveTextContent('至少 8 位，且同时包含数字和英文字母');
    expect(password.getAttribute('aria-describedby')).toContain('auth-password-hint');
  });

  it('纯数字密码被拦截并明确提示缺少英文字母', () => {
    const { register } = renderAuth();
    fillRegister({ password: '12345678' });
    submitRegister();

    expect(screen.getByText('密码还需包含至少一个英文字母')).toHaveAttribute('role', 'alert');
    expect(screen.getByLabelText('密码')).toHaveAttribute('aria-invalid', 'true');
    expect(register).not.toHaveBeenCalled();
  });

  it('纯字母密码被拦截并明确提示缺少数字', () => {
    const { register } = renderAuth();
    fillRegister({ password: 'abcdefgh' });
    submitRegister();

    expect(screen.getByText('密码还需包含至少一个数字')).toHaveAttribute('role', 'alert');
    expect(register).not.toHaveBeenCalled();
  });

  it('数字和字母都缺失时提示同时包含两类字符', () => {
    const { register } = renderAuth();
    fillRegister({ password: '!@#$%^&*' });
    submitRegister();

    expect(screen.getByText('密码需同时包含数字和英文字母')).toHaveAttribute('role', 'alert');
    expect(register).not.toHaveBeenCalled();
  });

  it('长度不足优先于复杂度校验，8 位混合密码通过', async () => {
    const { register } = renderAuth();
    fillRegister({ password: 'abc1234' });
    submitRegister();
    expect(screen.getByText('密码至少 8 位')).toHaveAttribute('role', 'alert');
    expect(register).not.toHaveBeenCalled();

    fillRegister({ password: 'abc12345' });
    submitRegister();
    await waitFor(() => expect(register).toHaveBeenCalledWith({
      loginName: 'alice', password: 'abc12345', nickname: 'Alice',
    }));
  });

  it('后端密码复杂度错误信息原样透传', async () => {
    const { register } = renderAuth();
    register.mockRejectedValueOnce(new Error('密码还需包含至少一个数字'));
    fillRegister({ password: 'abc12345' });
    submitRegister();

    expect(await screen.findByText('密码还需包含至少一个数字')).toBeInTheDocument();
    expect(register).toHaveBeenCalledWith({ loginName: 'alice', password: 'abc12345', nickname: 'Alice' });
  });
});
