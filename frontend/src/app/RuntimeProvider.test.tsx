import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RuntimeProvider, useRuntimeContext } from './RuntimeProvider';
import { DemoRuntimeDataSource } from '@/mocks/DemoRuntimeDataSource';

function Probe() {
  const { state } = useRuntimeContext();
  return <span>{state.agentsLoadState}:{state.agents.length}:{state.eventsByRunId['run-history-success']?.length ?? 0}</span>;
}

describe('RuntimeProvider', () => {
  it('加载 gateway 返回的 Agent', async () => {
    render(<RuntimeProvider dataSource={new DemoRuntimeDataSource()}><Probe /></RuntimeProvider>);
    await waitFor(() => expect(screen.getByText('READY:4:6')).toBeInTheDocument());
  });
});
