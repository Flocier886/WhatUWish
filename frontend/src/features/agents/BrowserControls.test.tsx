import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentBrowserControl, BrowserRelayControl } from './BrowserControls';

afterEach(() => vi.restoreAllMocks());

describe('BrowserRelayControl', () => {
  it('passes pairing token and relay URL to the extension bridge', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify({
      code: '0000', data: url.endsWith('/pairing')
        ? { token: 'token-1', code: '123456', relayUrl: 'ws://localhost/api/v1/browser/relay', expiresAt: 1 }
        : { connected: false },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    const send = vi.spyOn(window, 'postMessage');
    render(<BrowserRelayControl />);
    fireEvent.click(screen.getByRole('button', { name: '连接浏览器' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith({
      source: 'whatuwish', type: 'browser-pair', token: 'token-1',
      relayUrl: 'ws://localhost/api/v1/browser/relay',
    }, window.location.origin));
    expect(screen.getByText('码 123456')).toBeInTheDocument();
    expect(screen.getByText('码 123456')).not.toHaveClass('field-error');
    vi.unstubAllGlobals();
  });

  it('shows pairing errors reported by the published extension bridge', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      code: '0000', data: { connected: false },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    render(<BrowserRelayControl />);
    act(() => window.dispatchEvent(new MessageEvent('message', {
      source: window,
      data: { source: 'whatuwish-extension', type: 'browser-pair-result', ok: false, error: 'relay offline' },
    })));
    const error = await screen.findByTitle('relay offline');
    expect(error).toHaveTextContent('连接失败');
    expect(error).toHaveClass('field-error');
    vi.unstubAllGlobals();
  });

  it('shows connect while offline and disconnect while connected', async () => {
    let connected = false;
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).endsWith('/disconnect')) {
        connected = false;
        return new Response(JSON.stringify({ code: '0000', data: null }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ code: '0000', data: { connected } }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { unmount } = render(<BrowserRelayControl />);
    expect(await screen.findByRole('button', { name: '连接浏览器' })).toBeInTheDocument();

    connected = true;
    unmount();
    render(<BrowserRelayControl />);
    const disconnect = await screen.findByRole('button', { name: '断开浏览器连接' });
    fireEvent.click(disconnect);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/browser/disconnect'),
      expect.objectContaining({ method: 'POST' }),
    ));
    expect(await screen.findByRole('button', { name: '连接浏览器' })).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('renders Agent browser absent state without a fake reset action', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      code: '0000', data: { exists: false, reconstructed: false },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    render(<AgentBrowserControl />);
    expect(await screen.findByRole('button', { name: '启动 Agent 浏览器' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重置 Agent 浏览器' })).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('renders Agent browser existing state and resets through the API', async () => {
    const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify({
      code: '0000', data: String(url).endsWith('/session')
        ? null
        : { exists: true, agentSessionId: 'remote-1', reconstructed: false },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    render(<AgentBrowserControl />);
    expect(await screen.findByRole('button', { name: 'Agent 浏览器' })).toBeInTheDocument();
    const reset = screen.getByRole('button', { name: '重置 Agent 浏览器' });
    fireEvent.click(reset);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/agent-browser/session'),
      expect.objectContaining({ method: 'DELETE' }),
    ));
    vi.unstubAllGlobals();
  });

  it('reports a blocked popup instead of faking Agent browser state', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      code: '0000', data: { exists: false, reconstructed: false },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    vi.spyOn(window, 'open').mockReturnValue(null);
    render(<AgentBrowserControl />);
    fireEvent.click(await screen.findByRole('button', { name: '启动 Agent 浏览器' }));
    const error = await screen.findByTitle('请允许弹出窗口');
    expect(error).toHaveTextContent('不可用');
    expect(error).toHaveClass('field-error');
    expect(screen.getByRole('button', { name: '启动 Agent 浏览器' })).toBeInTheDocument();
    vi.unstubAllGlobals();
  });
});
