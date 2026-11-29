import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { AuthContext, type AuthContextValue } from './auth-context';
import { RequireAuth } from './RequireAuth';
import { sanitizeNextPath } from './next-path';

const noop = async () => undefined;

function authValue(status: AuthContextValue['status']): AuthContextValue {
  return {
    status,
    account: status === 'authenticated' ? { userId: 'u-1', loginName: 'alice', nickname: 'Alice', role: 'USER' } : null,
    accessToken: status === 'authenticated' ? 'access-test' : null,
    login: noop,
    register: noop,
    logout: noop,
    logoutAll: noop,
    changePassword: noop,
  };
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + location.search}</output>;
}

function renderGuard(status: AuthContextValue['status'], entry = '/c/abc?panel=artifacts&artifactId=art_1') {
  return render(
    <AuthContext.Provider value={authValue(status)}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/login" element={<div>登录页</div>} />
          <Route element={<RequireAuth />}>
            <Route path="/c/:sessionId" element={<div>受保护内容</div>} />
          </Route>
        </Routes>
        <LocationProbe />
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}

describe('RequireAuth', () => {
  it('恢复登录态时显示启动页', () => {
    renderGuard('loading');
    expect(screen.getByLabelText('正在恢复登录状态')).toBeInTheDocument();
    expect(screen.queryByText('受保护内容')).not.toBeInTheDocument();
  });

  it('未登录跳转登录页并携带完整 next', async () => {
    renderGuard('anonymous');
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(
      '/login?next=%2Fc%2Fabc%3Fpanel%3Dartifacts%26artifactId%3Dart_1',
    ));
    expect(screen.getByText('登录页')).toBeInTheDocument();
  });

  it('已登录渲染受保护内容', () => {
    renderGuard('authenticated');
    expect(screen.getByText('受保护内容')).toBeInTheDocument();
  });
});

describe('sanitizeNextPath', () => {
  it('只接受站内路径', () => {
    expect(sanitizeNextPath('/c/abc?panel=artifacts')).toBe('/c/abc?panel=artifacts');
    expect(sanitizeNextPath(null)).toBe('/');
    expect(sanitizeNextPath('https://example.com')).toBe('/');
    expect(sanitizeNextPath('//example.com')).toBe('/');
    expect(sanitizeNextPath('/login?next=/x')).toBe('/');
  });
});
