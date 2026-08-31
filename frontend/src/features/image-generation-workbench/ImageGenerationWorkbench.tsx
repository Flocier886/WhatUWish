import { Brush, Eraser, ImagePlus, LoaderCircle, RotateCcw, SendHorizontal, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { useRuntimeConsole } from '@/app/useRuntimeConsole';
import { ArtifactReferenceList } from '@/features/artifacts/ArtifactReferenceList';
import { RuntimeOperationList } from '@/features/conversation/RuntimeOperationList';
import { projectRuntimeOperations } from '@/domain/runtime/runtime-operation';
import type { ArtifactReference, RunSummary } from '@/domain/runtime/types';
import styles from './ImageGenerationWorkbench.module.css';

type Mode = 'images' | 'edits';
type EditorTool = 'brush' | 'eraser';
type Draft = { id: string; file: File; objectUrl: string; width: number; height: number; mask?: File };

const HISTORY_PAGE_SIZE = 6;
const supported = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp']);

function identifier(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function hasPaint(canvas: HTMLCanvasElement): boolean {
  const context = canvas.getContext('2d');
  if (!context) return false;
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  for (let index = 3; index < pixels.length; index += 4) if (pixels[index] > 0) return true;
  return false;
}

function artifactsForRun(runId: string, events: ReturnType<typeof useRuntimeConsole>['state']['eventsByRunId'][string], byId: Record<string, ArtifactReference>): ArtifactReference[] {
  const ids = new Set<string>();
  return events.flatMap((event) => {
    if (event.eventType !== 'ARTIFACT_CREATED') return [];
    const artifactId = (event.payload as { artifactId?: string }).artifactId;
    const artifact = artifactId ? byId[artifactId] : undefined;
    if (!artifact || artifact.visibility !== 'VISIBLE' || ids.has(artifact.artifactId)) return [];
    ids.add(artifact.artifactId);
    return [{ ...artifact, runId }];
  });
}

function canvasBlob(canvas: HTMLCanvasElement): Blob {
  const data = canvas.toDataURL('image/png');
  const bytes = atob(data.split(',', 2)[1] || '');
  const value = new Uint8Array(bytes.length);
  for (let index = 0; index < bytes.length; index += 1) value[index] = bytes.charCodeAt(index);
  return new Blob([value], { type: 'image/png' });
}

function createEmptyMask(draft: Draft): File {
  const mask = document.createElement('canvas');
  mask.width = Math.max(1, draft.width);
  mask.height = Math.max(1, draft.height);
  return new File([canvasBlob(mask)], `${draft.file.name.replace(/\.[^.]+$/, '') || 'reference'}-mask.png`, { type: 'image/png' });
}

function resolveWorkbenchRuns(state: ReturnType<typeof useRuntimeConsole>['state']): RunSummary[] {
  return (state.runIdsBySession[state.activeSessionId] ?? [])
    .map((runId) => state.runsById[runId])
    .filter((run): run is RunSummary => run?.agentId === 'image_generation_workbench')
    .sort((left, right) => (right.startedAt ?? '').localeCompare(left.startedAt ?? ''));
}

export function ImageGenerationWorkbench() {
  const { state, startImageGenerationRun, loadReplay, selectRun } = useRuntimeConsole();
  const [mode, setMode] = useState<Mode>('images');
  const [prompt, setPrompt] = useState('');
  const [size, setSize] = useState('1024x1024');
  const [count, setCount] = useState(1);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [viewedRunId, setViewedRunId] = useState<string>();
  const [historyPage, setHistoryPage] = useState(1);
  const [starting, setStarting] = useState(false);
  const [tool, setTool] = useState<EditorTool>('brush');
  const [brushSize, setBrushSize] = useState(36);
  const [drawing, setDrawing] = useState(false);
  const [editorReady, setEditorReady] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const draftsRef = useRef<Draft[]>([]);
  const lastPoint = useRef<{ x: number; y: number } | undefined>(undefined);
  const selected = drafts.find((draft) => draft.id === selectedId);
  const history = useMemo(() => resolveWorkbenchRuns(state), [state]);
  const selectedRun = history.find((run) => run.runId === viewedRunId) ?? history.at(0);
  const selectedRunId = selectedRun?.runId;
  const activeEvents = useMemo(() => selectedRunId ? state.eventsByRunId[selectedRunId] ?? [] : [], [selectedRunId, state.eventsByRunId]);
  const artifacts = selectedRunId ? artifactsForRun(selectedRunId, activeEvents, state.artifactsById) : [];
  const operations = useMemo(() => projectRuntimeOperations(activeEvents, state.artifactsById), [activeEvents, state.artifactsById]);
  const visibleHistory = history.slice(0, historyPage * HISTORY_PAGE_SIZE);
  const hasMoreHistory = visibleHistory.length < history.length;
  const generationActive = history.some((run) => run.status === 'CONNECTING' || run.status === 'RUNNING' || run.status === 'QUEUED');

  useEffect(() => { draftsRef.current = drafts; }, [drafts]);
  useEffect(() => () => { draftsRef.current.forEach((draft) => URL.revokeObjectURL(draft.objectUrl)); }, []);
  useEffect(() => {
    if (viewedRunId && history.some((run) => run.runId === viewedRunId)) return;
    setViewedRunId(history.at(0)?.runId);
  }, [history, viewedRunId]);

  useEffect(() => {
    const target = canvas.current;
    if (!target || !selected || !editorReady) return;
    target.width = selected.width || 1;
    target.height = selected.height || 1;
    const context = target.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, target.width, target.height);
    if (!selected.mask) return;
    const url = URL.createObjectURL(selected.mask);
    const image = new Image();
    image.onload = () => { context.drawImage(image, 0, 0, target.width, target.height); URL.revokeObjectURL(url); };
    image.onerror = () => URL.revokeObjectURL(url);
    image.src = url;
  }, [editorReady, selected]);

  const addFiles = async (files: FileList | null) => {
    const candidates = Array.from(files ?? []).filter((file) => supported.has(file.type));
    const loaded = await Promise.all(candidates.map(async (file) => {
      const objectUrl = URL.createObjectURL(file);
      const dimensions = await new Promise<{ width: number; height: number }>((resolve) => {
        const image = new Image();
        image.onload = () => resolve({ width: image.naturalWidth || 1, height: image.naturalHeight || 1 });
        image.onerror = () => resolve({ width: 1, height: 1 });
        image.src = objectUrl;
      });
      return { id: identifier(), file, objectUrl, ...dimensions };
    }));
    setDrafts((current) => [...current, ...loaded]);
    setSelectedId((current) => current ?? loaded.at(0)?.id);
  };

  const remove = (id: string) => setDrafts((current) => {
    const target = current.find((draft) => draft.id === id);
    if (target) URL.revokeObjectURL(target.objectUrl);
    const next = current.filter((draft) => draft.id !== id);
    if (selectedId === id) setSelectedId(next.at(0)?.id);
    return next;
  });

  const persistMask = (): File | undefined => {
    const target = canvas.current;
    if (!target || !selected || !hasPaint(target)) return undefined;
    const mask = new File([canvasBlob(target)], `${selected.file.name.replace(/\.[^.]+$/, '') || 'reference'}-mask.png`, { type: 'image/png' });
    setDrafts((current) => current.map((draft) => draft.id === selected.id ? { ...draft, mask } : draft));
    return mask;
  };

  const point = (event: PointerEvent<HTMLCanvasElement>) => {
    const target = event.currentTarget;
    const rect = target.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * (target.width / rect.width), y: (event.clientY - rect.top) * (target.height / rect.height) };
  };

  const paint = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const target = canvas.current;
    const context = target?.getContext('2d');
    if (!target || !context) return;
    context.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    context.strokeStyle = 'rgba(225, 50, 50, .56)';
    context.lineWidth = brushSize;
    context.lineCap = 'round';
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.stroke();
  };

  const submit = async () => {
    if (!prompt.trim() || (mode === 'edits' && drafts.length === 0)) return;
    setStarting(true);
    try {
      const currentMask = persistMask();
      const preparedDrafts = drafts.map((draft) => draft.id === selected?.id && currentMask ? { ...draft, mask: currentMask } : draft);
      // 上游多图接口按下标读取 mask；任一图有遮罩时补透明 PNG，保证它与参考图一一对应。
      const masks = mode === 'edits' && preparedDrafts.some((draft) => draft.mask)
        ? preparedDrafts.map((draft) => draft.mask ?? createEmptyMask(draft))
        : [];
      const run = await startImageGenerationRun({
        sessionId: state.activeSessionId,
        prompt: prompt.trim(),
        mode,
        size,
        count,
        references: mode === 'edits' ? preparedDrafts.map((draft) => draft.file) : [],
        masks,
      });
      if (run) {
        setViewedRunId(run.runId);
        setHistoryPage(1);
      }
    } finally {
      setStarting(false);
    }
  };

  const openHistory = async (runId: string) => {
    setViewedRunId(runId);
    selectRun(runId);
    await loadReplay(runId);
  };

  return <section className={styles.workbench} aria-label="图片生成工作台">
    <header className={styles.header}><div><span>RICH TOOL</span><h1>图片生成工作台</h1></div><p>过程、结果和历史均由 Run、Artifact 与 Replay 提供。</p></header>
    <div className={styles.layout}>
      <aside className={styles.controls}>
        <label>生成模式<select value={mode} onChange={(event) => setMode(event.target.value as Mode)}><option value="images">文生图</option><option value="edits">图生图 / 编辑</option></select></label>
        <label>图片尺寸<input value={size} onChange={(event) => setSize(event.target.value)} /></label>
        <label>输出数量<input type="number" min="1" max="10" value={count} onChange={(event) => setCount(Math.max(1, Math.min(10, Number(event.target.value) || 1)))} /></label>
        {mode === 'edits' && <><button type="button" className={styles.upload} onClick={() => fileInput.current?.click()}><ImagePlus size={16} />添加参考图片</button><input ref={fileInput} hidden type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" multiple onChange={(event) => { void addFiles(event.target.files); event.currentTarget.value = ''; }} />
          <div className={styles.queue}>{drafts.map((draft, index) => <article key={draft.id} className={draft.id === selectedId ? styles.selected : ''}><button type="button" onClick={() => { persistMask(); setSelectedId(draft.id); setEditorReady(false); }}>{index + 1}. {draft.file.name}</button><button type="button" title="移除图片" aria-label={`移除 ${draft.file.name}`} onClick={() => remove(draft.id)}><X size={14} /></button></article>)}</div></>}
      </aside>
      <main className={styles.canvasPane}>
        {mode === 'edits' && selected ? <><div className={styles.editorToolbar}><button type="button" className={tool === 'brush' ? styles.active : ''} onClick={() => setTool('brush')} title="绘制遮罩"><Brush size={15} /></button><button type="button" className={tool === 'eraser' ? styles.active : ''} onClick={() => setTool('eraser')} title="擦除遮罩"><Eraser size={15} /></button><input aria-label="遮罩笔刷大小" type="range" min="8" max="120" value={brushSize} onChange={(event) => setBrushSize(Number(event.target.value))} /><button type="button" title="清空遮罩" onClick={() => { const context = canvas.current?.getContext('2d'); if (canvas.current && context) context.clearRect(0, 0, canvas.current.width, canvas.current.height); setDrafts((current) => current.map((draft) => draft.id === selected.id ? { ...draft, mask: undefined } : draft)); }}><Trash2 size={15} /></button></div><div className={styles.editor}><img src={selected.objectUrl} alt="参考图片" onLoad={() => setEditorReady(true)} /><canvas ref={canvas} onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); const next = point(event); lastPoint.current = next; setDrawing(true); paint(next, next); }} onPointerMove={(event) => { if (!drawing || !lastPoint.current) return; const next = point(event); paint(lastPoint.current, next); lastPoint.current = next; }} onPointerUp={() => { setDrawing(false); lastPoint.current = undefined; persistMask(); }} /></div></> : <div className={styles.empty}><ImagePlus size={30} /><p>{mode === 'edits' ? '添加一张参考图片后可绘制红色编辑遮罩。' : '输入描述后开始生成正式图片 Artifact。'}</p></div>}
        <label className={styles.prompt}><textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder={mode === 'edits' ? '描述需要保留和需要修改的内容' : '描述希望生成的画面、主体和风格'} rows={4} /><button type="button" disabled={starting || generationActive || !prompt.trim() || (mode === 'edits' && drafts.length === 0)} onClick={() => { void submit(); }}><SendHorizontal size={17} />生成</button></label>
      </main>
      <aside className={styles.results}><div className={styles.resultHeader}><h2>运行结果</h2>{selectedRun && <span>{selectedRun.status === 'RUNNING' || selectedRun.status === 'CONNECTING' ? <LoaderCircle size={15} className={styles.spinner} /> : <RotateCcw size={15} />}{selectedRun.status}</span>}</div>
        {selectedRun ? <><RuntimeOperationList runId={selectedRun.runId} operations={operations} active={selectedRun.status === 'RUNNING' || selectedRun.status === 'CONNECTING'} onSelect={(target) => selectRun(target.runId)} /><ArtifactReferenceList artifacts={artifacts} compact heading="生成图片" /></> : <p className={styles.muted}>本次会话还没有图片生成记录。</p>}
        {history.length > 0 && <div className={styles.history}><h3>历史图片 Run</h3>{visibleHistory.map((run) => <button type="button" key={run.runId} className={run.runId === selectedRunId ? styles.historySelected : ''} onClick={() => { void openHistory(run.runId); }}><span>{run.task || '图片生成'}<small>{run.startedAt ? new Date(run.startedAt).toLocaleString('zh-CN') : '刚刚'}</small></span><small>{run.status}</small></button>)}{hasMoreHistory && <button type="button" className={styles.loadMore} onClick={() => setHistoryPage((page) => page + 1)}>加载更多</button>}</div>}
      </aside>
    </div>
  </section>;
}
