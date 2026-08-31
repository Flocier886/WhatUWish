import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImageGenerationWorkbench } from './ImageGenerationWorkbench';

const startImageGenerationRun = vi.fn();
const loadReplay = vi.fn();
const selectRun = vi.fn();
let runtimeState = {
  activeSessionId: 'session-image', selectedRunId: undefined as string | undefined,
  runIdsBySession: { 'session-image': [] as string[] }, runsById: {}, eventsByRunId: {}, artifactsById: {}, streamState: 'IDLE' as const,
};

vi.mock('@/app/useRuntimeConsole', () => ({
  useRuntimeConsole: () => ({
    state: runtimeState,
    startImageGenerationRun,
    loadReplay,
    selectRun,
  }),
}));

describe('ImageGenerationWorkbench', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    startImageGenerationRun.mockReset();
    loadReplay.mockReset();
    selectRun.mockReset();
    runtimeState = {
      activeSessionId: 'session-image', selectedRunId: undefined,
      runIdsBySession: { 'session-image': [] }, runsById: {}, eventsByRunId: {}, artifactsById: {}, streamState: 'IDLE',
    };
  });

  it('多参考图编辑时为未绘制项补透明 mask，维持与参考图的有序关联', async () => {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:test-image') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    vi.stubGlobal('Image', class {
      naturalWidth = 100;
      naturalHeight = 100;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) { queueMicrotask(() => this.onload?.()); }
    });
    Object.defineProperty(HTMLCanvasElement.prototype, 'setPointerCapture', { configurable: true, value: vi.fn() });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 255]) }),
      globalCompositeOperation: 'source-over', strokeStyle: '', lineWidth: 0, lineCap: 'round',
      beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), clearRect: vi.fn(), drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,iVBORw0KGgo=');
    startImageGenerationRun.mockResolvedValue({ runId: 'image-run-1' });

    render(<ImageGenerationWorkbench />);
    fireEvent.change(screen.getByLabelText('生成模式'), { target: { value: 'edits' } });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const first = new File(['one'], 'one.png', { type: 'image/png' });
    const second = new File(['two'], 'two.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [first, second] } });

    const image = await screen.findByAltText('参考图片');
    fireEvent.load(image);
    const canvas = document.querySelector('canvas') as HTMLCanvasElement;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, width: 1, height: 1, top: 0, right: 1, bottom: 1, left: 0, toJSON: () => ({}) });
    fireEvent.pointerDown(canvas, { clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerUp(canvas, { pointerId: 1 });
    fireEvent.change(screen.getByPlaceholderText('描述需要保留和需要修改的内容'), { target: { value: '替换其中的主体' } });
    fireEvent.click(screen.getByRole('button', { name: '生成' }));

    await waitFor(() => expect(startImageGenerationRun).toHaveBeenCalledTimes(1));
    const command = startImageGenerationRun.mock.calls[0][0];
    expect(command.references.map((file: File) => file.name)).toEqual(['one.png', 'two.png']);
    expect(command.masks).toHaveLength(2);
    expect(command.masks.every((file: File) => file.type === 'image/png')).toBe(true);
  });

  it('选择历史图片 Run 时从服务端 Replay 恢复，而不依赖浏览器缓存', async () => {
    runtimeState = {
      ...runtimeState,
      runIdsBySession: { 'session-image': ['image-run-history'] },
      runsById: {
        'image-run-history': {
          runId: 'image-run-history', requestId: 'request-history', sessionId: 'session-image', agentId: 'image_generation_workbench',
          task: '历史海报生成', status: 'COMPLETED', startedAt: '2026-08-29T12:00:00Z',
        },
      },
      eventsByRunId: { 'image-run-history': [] },
    };
    render(<ImageGenerationWorkbench />);

    fireEvent.click(screen.getByRole('button', { name: /历史海报生成/ }));

    await waitFor(() => expect(loadReplay).toHaveBeenCalledWith('image-run-history'));
    expect(selectRun).toHaveBeenCalledWith('image-run-history');
  });

  it('运行部分失败时仍展示已登记的 output Artifact', () => {
    const artifact = {
      artifactId: 'artifact-image-1', runId: 'image-run-partial', reference: 'artifact-image-1', name: '已生成图片.png',
      artifactType: 'image', mimeType: 'image/png', visibility: 'VISIBLE' as const, accessState: 'AVAILABLE' as const,
      previewSupported: true, downloadSupported: true, preview: { kind: 'image', schemaVersion: 'v1' },
    };
    runtimeState = {
      ...runtimeState,
      runIdsBySession: { 'session-image': ['image-run-partial'] },
      runsById: {
        'image-run-partial': {
          runId: 'image-run-partial', requestId: 'request-partial', sessionId: 'session-image', agentId: 'image_generation_workbench',
          task: '多图编辑', status: 'FAILED', startedAt: '2026-08-29T12:00:00Z', error: { message: '后续图片生成失败' },
        },
      },
      eventsByRunId: {
        'image-run-partial': [{
          schemaVersion: 'v1', eventId: 'artifact-event-1', sequence: 1, eventType: 'ARTIFACT_CREATED', occurredAt: '2026-08-29T12:01:00Z',
          sessionId: 'session-image', runId: 'image-run-partial', requestId: 'request-partial', agentId: 'image_generation_workbench', payload: artifact,
        }],
      },
      artifactsById: { [artifact.artifactId]: artifact },
    };
    render(<ImageGenerationWorkbench />);

    expect(screen.getAllByText('FAILED')).toHaveLength(2);
    expect(screen.getByText('已生成图片.png')).toBeInTheDocument();
  });
});
