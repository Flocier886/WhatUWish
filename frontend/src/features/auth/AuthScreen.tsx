import { useState, type FormEvent } from 'react';
import { LoaderCircle, LockKeyhole } from 'lucide-react';
import { useAuth } from '@/app/useAuth';

type Mode = 'login' | 'register';

interface FieldErrors {
  password?: string;
  confirmPassword?: string;
}

/** 登录 / 注册二合一入口；凭据只提交给 /api/auth，不写入本地存储。 */
export function AuthScreen() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<Mode>('login');
  const [loginName, setLoginName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [nickname, setNickname] = useState('');
  const [error, setError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(undefined);
    setFieldErrors({});
    if (next === 'login') setConfirmPassword('');
  };

  const clearFieldError = (field: keyof FieldErrors) => {
    setFieldErrors((previous) => (previous[field] ? { ...previous, [field]: undefined } : previous));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!loginName.trim() || !password) {
      setFieldErrors({});
      setError('请输入登录名和密码');
      return;
    }
    if (mode === 'register' && !nickname.trim()) {
      setFieldErrors({});
      setError('请输入昵称');
      return;
    }
    if (mode === 'register') {
      const nextErrors: FieldErrors = {};
      if (confirmPassword !== password) nextErrors.confirmPassword = '两次输入的密码不一致';
      if (password.length < 8) {
        nextErrors.password = '密码至少 8 位';
      } else {
        const hasDigit = /[0-9]/.test(password);
        const hasLetter = /[A-Za-z]/.test(password);
        if (!hasDigit && !hasLetter) nextErrors.password = '密码需同时包含数字和英文字母';
        else if (!hasDigit) nextErrors.password = '密码还需包含至少一个数字';
        else if (!hasLetter) nextErrors.password = '密码还需包含至少一个英文字母';
      }
      if (nextErrors.password || nextErrors.confirmPassword) {
        setError(undefined);
        setFieldErrors(nextErrors);
        return;
      }
    }
    setSubmitting(true);
    setError(undefined);
    setFieldErrors({});
    try {
      if (mode === 'login') {
        await login(loginName.trim(), password);
      } else {
        await register({ loginName: loginName.trim(), password, nickname: nickname.trim() });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="auth-screen" aria-label="账号登录">
      <aside className="auth-aside">
        <div className="auth-brand">
          <img src="/whatuwish-logo.png" alt="" />
          <div>
            <strong>WhatUWish</strong>
            <small>Agent 工作台</small>
          </div>
        </div>
        <div className="auth-aside-copy">
          <h2>把目标交给能持续执行的 Agent。</h2>
          <p>思考、工具调用、产物和运行记录都留在同一条会话里，随时可以回看与接管。</p>
        </div>
        <small className="auth-aside-foot">ReAct Agent · 会话与运行记录</small>
      </aside>
      <section className="auth-card">
        <div className="auth-brand auth-brand-compact">
          <img src="/whatuwish-logo.png" alt="" />
          <div>
            <strong>WhatUWish</strong>
            <small>Agent 工作台</small>
          </div>
        </div>

        <div className="auth-tabs" role="tablist" aria-label="登录或注册">
          <button type="button" role="tab" aria-selected={mode === 'login'}
            className={mode === 'login' ? 'auth-tab auth-tab-active' : 'auth-tab'}
            onClick={() => switchMode('login')}>登录</button>
          <button type="button" role="tab" aria-selected={mode === 'register'}
            className={mode === 'register' ? 'auth-tab auth-tab-active' : 'auth-tab'}
            onClick={() => switchMode('register')}>注册</button>
        </div>

        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          <label className="auth-field">
            <span>登录名</span>
            <input name="loginName" autoComplete="username" value={loginName} maxLength={64}
              onChange={(event) => setLoginName(event.target.value)} placeholder="例如 alice" />
          </label>
          {mode === 'register' && (
            <label className="auth-field">
              <span>昵称</span>
              <input name="nickname" autoComplete="nickname" value={nickname} maxLength={64}
                onChange={(event) => setNickname(event.target.value)} placeholder="显示名称" />
            </label>
          )}
          <div className="auth-field-block">
            <label className="auth-field" htmlFor="auth-password">
              <span>密码</span>
              <input id="auth-password" name="password" type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password} maxLength={72}
                aria-invalid={fieldErrors.password ? true : undefined}
                aria-describedby={[
                  mode === 'register' ? 'auth-password-hint' : undefined,
                  fieldErrors.password ? 'auth-password-error' : undefined,
                ].filter(Boolean).join(' ') || undefined}
                onChange={(event) => { setPassword(event.target.value); clearFieldError('password'); }}
                placeholder={mode === 'register' ? '至少 8 位，且同时包含数字和英文字母' : '至少 8 位'} />
            </label>
            {mode === 'register' && (
              <span className="auth-hint" id="auth-password-hint" style={{ marginTop: 0 }}>
                至少 8 位，且同时包含数字和英文字母
              </span>
            )}
            {fieldErrors.password && (
              <span className="auth-field-error" id="auth-password-error" role="alert">{fieldErrors.password}</span>
            )}
          </div>
          {mode === 'register' && (
            <div className="auth-field-block">
              <label className="auth-field" htmlFor="auth-confirm-password">
                <span>确认密码</span>
                <input id="auth-confirm-password" name="confirmPassword" type="password" autoComplete="new-password"
                  value={confirmPassword} maxLength={72}
                  aria-invalid={fieldErrors.confirmPassword ? true : undefined}
                  aria-describedby={fieldErrors.confirmPassword ? 'auth-confirm-password-error' : undefined}
                  onChange={(event) => { setConfirmPassword(event.target.value); clearFieldError('confirmPassword'); }}
                  placeholder="再次输入密码" />
              </label>
              {fieldErrors.confirmPassword && (
                <span className="auth-field-error" id="auth-confirm-password-error" role="alert">{fieldErrors.confirmPassword}</span>
              )}
            </div>
          )}

          {error && <p className="auth-error" role="alert">{error}</p>}

          <button type="submit" className="auth-submit" disabled={submitting}>
            {submitting ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <LockKeyhole size={14} aria-hidden="true" />}
            {mode === 'login' ? '登录' : '创建账号'}
          </button>
        </form>

        <p className="auth-hint">登录状态仅保存在当前浏览器，可随时在账号菜单退出。</p>
      </section>
    </main>
  );
}
