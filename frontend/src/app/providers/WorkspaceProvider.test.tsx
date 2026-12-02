import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { WorkspaceProvider, useWorkspaceContext } from './WorkspaceProvider';

function Probe() {
  const ctx = useWorkspaceContext();
  return <>
    <output data-testid="workspace">{`${ctx.panel ?? 'CLOSED'}|${ctx.artifactId ?? ''}|${ctx.width}|${String(ctx.focused)}`}</output>
    <button type="button" onClick={() => ctx.selectPanel('artifacts')}>产物面板</button>
    <button type="button" onClick={() => ctx.selectArtifact('art-1')}>选择产物</button>
    <button type="button" onClick={() => ctx.changeWidth(520)}>加宽</button>
    <button type="button" onClick={() => ctx.setFocused(true)}>专注</button>
    <button type="button" onClick={() => ctx.closePanel()}>关闭</button>
  </>;
}

describe('WorkspaceProvider', () => {
  beforeEach(() => { window.sessionStorage.clear(); });

  it('独立挂载时可选择面板与产物，并管理宽度/专注状态', () => {
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);

    fireEvent.click(screen.getByRole('button', { name: '产物面板' }));
    fireEvent.click(screen.getByRole('button', { name: '选择产物' }));
    expect(screen.getByTestId('workspace')).toHaveTextContent('artifacts|art-1|480|false');

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: '加宽' }));
      fireEvent.click(screen.getByRole('button', { name: '专注' }));
    });
    expect(screen.getByTestId('workspace')).toHaveTextContent('artifacts|art-1|520|true');
    expect(window.sessionStorage.getItem('runtime-workspace-width')).toBe('520');

    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(screen.getByTestId('workspace')).toHaveTextContent('CLOSED||520|true');
  });
});
