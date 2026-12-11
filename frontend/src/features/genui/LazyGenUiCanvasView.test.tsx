import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LazyGenUiCanvasView } from './LazyGenUiCanvasView';
import type { GenUiCanvas } from './projectGenUiCanvases';

const loads = vi.hoisted(() => ({ count: 0 }));

vi.mock('./GenUiCanvasView', () => {
  loads.count += 1;
  return {
    GenUiCanvasView: ({ canvas }: { canvas: { id: string } }) =>
      <div data-testid="genui-canvas">{canvas.id}</div>,
  };
});

const canvas = {
  id: 'canvas-1', runId: 'run-1', sessionId: 'session-1', requestId: 'request-1',
} as GenUiCanvas;

describe('LazyGenUiCanvasView', () => {
  it('未渲染时不加载 GenUI/motion；渲染时先展示占位再出现画布', async () => {
    expect(loads.count).toBe(0);

    render(<LazyGenUiCanvasView canvas={canvas} compactEntry />);

    expect(screen.getByRole('status')).toHaveTextContent('正在加载交互画布…');
    expect(await screen.findByTestId('genui-canvas')).toHaveTextContent('canvas-1');
    expect(loads.count).toBe(1);
  });
});
