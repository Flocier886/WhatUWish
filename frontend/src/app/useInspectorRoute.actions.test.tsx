import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { useInspectorRoute } from './useInspectorRoute';

function Probe() {
  const route = useInspectorRoute();
  const location = useLocation();
  return <>
    <output data-testid="search">{location.search}</output>
    <button type="button" onClick={() => route.selectArtifact('artifact-2')}>选产物</button>
    <button type="button" onClick={() => route.selectPanel('files')}>切文件</button>
    <button type="button" onClick={() => route.closePanel()}>关闭</button>
  </>;
}

function renderAt(entry: string) {
  return render(<MemoryRouter initialEntries={[entry]}><Probe /></MemoryRouter>);
}

describe('检查器 URL 同步', () => {
  it('选产物写入 panel=artifacts 与 artifactId', () => {
    renderAt('/c/s-1?panel=process');
    fireEvent.click(screen.getByRole('button', { name: '选产物' }));
    expect(screen.getByTestId('search')).toHaveTextContent('?panel=artifacts&artifactId=artifact-2');
  });

  it('离开 artifacts 清 artifactId，关闭清 panel/run/artifactId', () => {
    renderAt('/c/s-1?panel=artifacts&artifactId=artifact-1&run=run-1');
    fireEvent.click(screen.getByRole('button', { name: '切文件' }));
    expect(screen.getByTestId('search')).toHaveTextContent('?panel=files&run=run-1');

    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(screen.getByTestId('search')).toHaveTextContent(/^$/);
  });

  it('从深链恢复 artifacts 面板与 artifactId', () => {
    renderAt('/c/s-1?panel=artifacts&artifactId=artifact-9');
    expect(screen.getByTestId('search')).toHaveTextContent('?panel=artifacts&artifactId=artifact-9');
  });
});
