import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AgentSummary } from '@/domain/runtime/types';
import { ComposerProvider, useComposerContext } from './ComposerProvider';

const agents: AgentSummary[] = [{ agentId: 'agent-1', name: '研究 Agent', availability: 'AVAILABLE' }];

function Probe() {
  const ctx = useComposerContext();
  const queued = ctx.attachments.order.map((id) => ctx.attachments.queue[id]?.status).join(',');
  return <>
    <output data-testid="agent">{ctx.selectedAgentId ?? 'NONE'}</output>
    <output data-testid="draft">{ctx.drafts.chat ?? ''}</output>
    <output data-testid="submitting">{String(ctx.submitting)}</output>
    <output data-testid="attachments">{queued}</output>
    <input aria-label="草稿" value={ctx.drafts.chat ?? ''} onChange={(event) => ctx.setDraft('chat', event.target.value)} />
    <button type="button" onClick={() => { void ctx.startRun({ agentId: 'agent-1', sessionId: 's-1', task: '任务' }); }}>发送</button>
    <button type="button" onClick={() => ctx.attachments.add([new File(['abc'], 'notes.txt', { type: 'text/plain' })])}>附件</button>
  </>;
}

describe('ComposerProvider', () => {
  it('自动选择首个可用 Agent，草稿由 Provider 持有', () => {
    render(<ComposerProvider agents={agents} sendRun={async () => ({ ok: true })}><Probe /></ComposerProvider>);

    expect(screen.getByTestId('agent')).toHaveTextContent('agent-1');
    fireEvent.change(screen.getByLabelText('草稿'), { target: { value: '未发送草稿' } });
    expect(screen.getByTestId('draft')).toHaveTextContent('未发送草稿');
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
    render(<ComposerProvider agents={agents} sendRun={async () => ({ ok: true })}><Probe /></ComposerProvider>);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '附件' })); });

    await waitFor(() => expect(screen.getByTestId('attachments')).toHaveTextContent('staged'));
  });
});
