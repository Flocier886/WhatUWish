import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { GenUiCanvasView } from './GenUiCanvasView';
import type { GenUiCanvas } from './projectGenUiCanvases';

vi.mock('./GenUiInline', () => ({ default: () => null }));

const canvas = {
  id: 'canvas-1', runId: 'run-1', sessionId: 'session-1', requestId: 'request-1', patchCount: 0,
} as GenUiCanvas;

describe('GenUiCanvasView 紧凑入口', () => {
  it('可访问名包含可见文本，不再设置 aria-label', () => {
    render(<GenUiCanvasView canvas={canvas} compactEntry onOpenWorkspace={vi.fn()} />);

    const button = screen.getByRole('button', { name: /交互画布/ });
    expect(button).not.toHaveAttribute('aria-label');
    expect(button).toHaveAccessibleName(/交互画布/);
    expect(button).toHaveAccessibleName(/打开画布/);
  });
});
