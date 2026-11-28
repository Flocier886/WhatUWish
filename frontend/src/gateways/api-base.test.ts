import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveServiceBaseUrl } from './api-base';

function stubPageHost(hostname: string) {
  vi.stubGlobal('window', { location: { hostname } });
}

describe('resolveServiceBaseUrl', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('页面是 localhost 时把 127.0.0.1 后端对齐到 localhost，保证刷新 Cookie 同站', () => {
    stubPageHost('localhost');
    expect(resolveServiceBaseUrl('http://127.0.0.1:8091')).toBe('http://localhost:8091');
  });

  it('页面是 127.0.0.1 时把 localhost 后端对齐到 127.0.0.1', () => {
    stubPageHost('127.0.0.1');
    expect(resolveServiceBaseUrl('http://localhost:8091')).toBe('http://127.0.0.1:8091');
  });

  it('非 loopback 来源保持原样', () => {
    stubPageHost('localhost');
    expect(resolveServiceBaseUrl('https://api.example.com')).toBe('https://api.example.com');
  });

  it('页面本身不是 loopback 时不改写配置', () => {
    stubPageHost('workspace.example.com');
    expect(resolveServiceBaseUrl('http://127.0.0.1:8091')).toBe('http://127.0.0.1:8091');
  });

  it('未配置时保持相对路径', () => {
    stubPageHost('localhost');
    expect(resolveServiceBaseUrl(undefined)).toBe('');
    expect(resolveServiceBaseUrl('  ')).toBe('');
  });
});
