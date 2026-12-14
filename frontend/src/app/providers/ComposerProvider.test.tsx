import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentSummary } from '@/domain/runtime/types';
import { chatDraftKey, ComposerProvider, HOME_DRAFT_KEY, useComposerContext } from './ComposerProvider';

const agents: AgentSummary[] = [{ agentId: 'agent-1', name: '研究 Agent', availability: 'AVAILABLE' }];

function Probe() {
  const ctx = useComposerContext();
  const queued = ctx.attachments.order.map((id) => ctx.attachments.queue[id]?.status).join(',');
  const keyA = ctx.chatDraftKey('s-a');
  const keyB = ctx.chatDraftKey('s-b');
  const persistence = (key: string) => {
    const state = ctx.draftPersistence[key];
    if (!state) return 'none';
    return state.persisted ? 'yes' : state.reason ?? 'no';
  };
  return <>
    <output data-testid="agent">{ctx.selectedAgentId ?? 'NONE'}</output>
    <output data-testid="draft">{ctx.drafts.chat ?? ''}</output>
    <output data-testid="draft-a">{ctx.drafts[keyA] ?? ''}</output>
    <output data-testid="draft-b">{ctx.drafts[keyB] ?? ''}</output>
    <output data-testid="persist-a">{persistence(keyA)}</output>
    <output data-testid="submitting">{String(ctx.submitting)}</output>
    <output data-testid="attachments">{queued}</output>
    <output data-testid="home-draft">{ctx.drafts[HOME_DRAFT_KEY] ?? ''}</output>
    <input aria-label="草稿" value={ctx.drafts.chat ?? ''} onChange={(event) => ctx.setDraft('chat', event.target.value)} />
    <input aria-label="草稿 A" value={ctx.drafts[keyA] ?? ''} onChange={(event) => ctx.setDraft(keyA, event.target.value)} />
    <input aria-label="草稿 B" value={ctx.drafts[keyB] ?? ''} onChange={(event) => ctx.setDraft(keyB, event.target.value)} />
    <button type="button" onClick={() => ctx.forgetSessionDraft('s-a')}>清理 A</button>
    <button type="button" onClick={() => { void ctx.startRun({ agentId: 'agent-1', sessionId: 's-1', task: '任务' }); }}>发送</button>
    <button type="button" onClick={() => ctx.attachments.add([new File(['abc'], 'notes.txt', { type: 'text/plain' })])}>附件</button>
    <button type="button" onClick={() => ctx.clearHomeAttachments()}>清空首页附件</button>
    <button type="button" onClick={() => ctx.setDraft(HOME_DRAFT_KEY, '首页草稿')}>写首页草稿</button>
  </>;
}

function renderProvider() {
  return render(<ComposerProvider agents={agents} sendRun={async () => ({ ok: true })}><Probe /></ComposerProvider>);
}

describe('ComposerProvider', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('自动选择首个可用 Agent，草稿由 Provider 持有', () => {
    renderProvider();

    expect(screen.getByTestId('agent')).toHaveTextContent('agent-1');
    fireEvent.change(screen.getByLabelText('草稿'), { target: { value: '未发送草稿' } });
    expect(screen.getByTestId('draft')).toHaveTextContent('未发送草稿');
  });

  it('聊天草稿按 sessionId 隔离，A/B 切换不串稿，且只写 sessionStorage', () => {
    renderProvider();

    fireEvent.change(screen.getByLabelText('草稿 A'), { target: { value: 'A 的草稿' } });
    fireEvent.change(screen.getByLabelText('草稿 B'), { target: { value: 'B 的草稿' } });

    expect(screen.getByTestId('draft-a')).toHaveTextContent('A 的草稿');
    expect(screen.getByTestId('draft-b')).toHaveTextContent('B 的草稿');
    expect(window.sessionStorage.getItem(chatDraftKey('s-a'))).toBe('A 的草稿');
    expect(window.sessionStorage.getItem(chatDraftKey('s-b'))).toBe('B 的草稿');
    // 聊天草稿不得写 localStorage；首页草稿的键也不能被会话草稿复用。
    expect(window.localStorage.getItem(chatDraftKey('s-a'))).toBeNull();
    expect(window.localStorage.getItem('whatuwish:draft:new-session')).toBeNull();
  });

  it('刷新（重新挂载）后按 sessionStorage 恢复各会话草稿', () => {
    const first = renderProvider();
    fireEvent.change(screen.getByLabelText('草稿 A'), { target: { value: '刷新前的 A' } });
    fireEvent.change(screen.getByLabelText('草稿 B'), { target: { value: '刷新前的 B' } });
    first.unmount();

    renderProvider();
    expect(screen.getByTestId('draft-a')).toHaveTextContent('刷新前的 A');
    expect(screen.getByTestId('draft-b')).toHaveTextContent('刷新前的 B');
  });

  it('清理会话草稿同时删除内存与 sessionStorage', () => {
    renderProvider();
    fireEvent.change(screen.getByLabelText('草稿 A'), { target: { value: '待清理' } });
    expect(window.sessionStorage.getItem(chatDraftKey('s-a'))).toBe('待清理');

    fireEvent.click(screen.getByRole('button', { name: '清理 A' }));
    expect(screen.getByTestId('draft-a')).toHaveTextContent('');
    expect(window.sessionStorage.getItem(chatDraftKey('s-a'))).toBeNull();
  });

  it('单条超过上限时只保留内存并标记 entry-limit', () => {
    renderProvider();
    const longDraft = 'x'.repeat(8_001);
    fireEvent.change(screen.getByLabelText('草稿 A'), { target: { value: longDraft } });

    expect(screen.getByTestId('draft-a')).toHaveTextContent(longDraft);
    expect(screen.getByTestId('persist-a')).toHaveTextContent('entry-limit');
    expect(window.sessionStorage.getItem(chatDraftKey('s-a'))).toBeNull();
  });

  it('总量超过预算时新草稿只保留内存并标记 total-limit', () => {
    const first = renderProvider();
    first.unmount();
    // 96k 预算：12 个 8k 会话草稿刚好用满，第 13 个不能再落盘。
    for (let index = 0; index < 12; index += 1) {
      window.sessionStorage.setItem(chatDraftKey(`s-fill-${index}`), 'x'.repeat(8_000));
    }
    renderProvider();
    fireEvent.change(screen.getByLabelText('草稿 A'), { target: { value: '第十三个会话' } });
    expect(screen.getByTestId('draft-a')).toHaveTextContent('第十三个会话');
    expect(screen.getByTestId('persist-a')).toHaveTextContent('total-limit');
    expect(window.sessionStorage.getItem(chatDraftKey('s-a'))).toBeNull();
  });

  it('发送 in-flight 期间重复调用只执行一次', async () => {
    let release!: (value: { ok: boolean }) => void;
    const sendRun = vi.fn(() => new Promise<{ ok: boolean }>((resolve) => { release = resolve; }));
    render(<ComposerProvider agents={agents} sendRun={sendRun}><Probe /></ComposerProvider>);

    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    expect(sendRun).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByTestId('submitting')).toHaveTextContent('true'));

    await act(async () => { release({ ok: true }); });
    await waitFor(() => expect(screen.getByTestId('submitting')).toHaveTextContent('false'));
  });

  it('空会话附件进入待发送队列，不提前上传', async () => {
    renderProvider();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '附件' })); });

    await waitFor(() => expect(screen.getByTestId('attachments')).toHaveTextContent('staged'));
  });

  it('清空首页附件只清队列，不碰首页输入框草稿', async () => {
    renderProvider();
    fireEvent.click(screen.getByRole('button', { name: '写首页草稿' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '附件' })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '附件' })); });
    expect(screen.getByTestId('attachments')).toHaveTextContent('staged,staged');

    fireEvent.click(screen.getByRole('button', { name: '清空首页附件' }));

    expect(screen.getByTestId('attachments')).toHaveTextContent('');
    expect(screen.getByTestId('home-draft')).toHaveTextContent('首页草稿');
  });
});
