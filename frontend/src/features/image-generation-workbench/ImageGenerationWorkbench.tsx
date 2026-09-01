import {
  Brush,
  Download,
  Eraser,
  ImagePlus,
  LoaderCircle,
  RotateCcw,
  SendHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import {
  HttpImageGenerationWorkbenchDataSource,
  type ImageGenerationWorkbenchDataSource,
  type WorkbenchGenerationResult,
  type WorkbenchHistoryItem,
  type WorkbenchImageArtifact,
} from './ImageGenerationWorkbenchDataSource';
import styles from './ImageGenerationWorkbench.module.css';

type Mode = 'images' | 'edits';
type EditorTool = 'brush' | 'eraser';
type Draft = {
  id: string;
  file: File;
  objectUrl: string;
  width: number;
  height: number;
  mask?: File;
};
type Batch = {
  id: string;
  executionId?: string;
  prompt: string;
  status: string;
  summary?: string;
  errorMessage?: string;
  artifacts: WorkbenchImageArtifact[];
  createdAt?: string;
  source: 'local' | 'history';
};
const PAGE_SIZE = 12;
const supported = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp']);
const defaultDataSource = new HttpImageGenerationWorkbenchDataSource();
const identifier = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;

function hasPaint(canvas: HTMLCanvasElement): boolean {
  const context = canvas.getContext('2d');
  if (!context) return false;
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  for (let index = 3; index < pixels.length; index += 4) {
    if (pixels[index] > 0) return true;
  }
  return false;
}

function canvasBlob(canvas: HTMLCanvasElement): Blob {
  const data = canvas.toDataURL('image/png');
  const bytes = atob(data.split(',', 2)[1] || '');
  const value = new Uint8Array(bytes.length);
  for (let index = 0; index < bytes.length; index += 1) value[index] = bytes.charCodeAt(index);
  return new Blob([value], { type: 'image/png' });
}

function emptyMask(draft: Draft): File {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, draft.width);
  canvas.height = Math.max(1, draft.height);
  const name = draft.file.name.replace(/\.[^.]+$/, '') || 'reference';
  return new File([canvasBlob(canvas)], `${name}-mask.png`, { type: 'image/png' });
}

function batch(item: WorkbenchHistoryItem): Batch {
  return {
    id: `history-${item.executionId}`,
    executionId: item.executionId,
    prompt: item.summary || '图片生成',
    status: item.status,
    summary: item.summary,
    errorMessage: item.errorMessage,
    artifacts: item.artifacts ?? [],
    createdAt: item.startedAt,
    source: 'history',
  };
}

function previewable(artifact: WorkbenchImageArtifact): boolean {
  return artifact.accessState === 'AVAILABLE'
    && artifact.previewSupported === true
    && artifact.preview?.kind === 'image';
}

function ImageCard({
  executionId,
  artifact,
  dataSource,
}: {
  executionId: string;
  artifact: WorkbenchImageArtifact;
  dataSource: ImageGenerationWorkbenchDataSource;
}) {
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (!previewable(artifact)) {
      setUrl(undefined);
      return;
    }
    const controller = new AbortController();
    let objectUrl: string | undefined;
    setFailed(false);
    void dataSource.loadPreview(executionId, artifact.artifactId, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [artifact, dataSource, executionId]);

  const download = async () => {
    if (!artifact.downloadSupported || downloading) return;
    setDownloading(true);
    try {
      const objectUrl = URL.createObjectURL(await dataSource.download(executionId, artifact.artifactId));
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = artifact.name || 'image.png';
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
    } catch {
      setFailed(true);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <article className={styles.imageCard}>
      <div className={styles.imagePreview}>
        {url && <img src={url} alt={artifact.name || '生成图片'} />}
        {!url && previewable(artifact) && !failed && (
          <LoaderCircle className={styles.spinner} size={20} aria-label="正在加载图片" />
        )}
        {(!previewable(artifact) || failed) && (
          <span>{artifact.accessState === 'NOT_FOUND' ? '图片已不可用' : '图片预览不可用'}</span>
        )}
      </div>
      <footer>
        <span title={artifact.name}>{artifact.name || '生成图片'}</span>
        {artifact.downloadSupported && (
          <button type="button" title="下载图片" aria-label={`下载 ${artifact.name || '生成图片'}`} disabled={downloading} onClick={() => { void download(); }}>
            <Download size={15} />
          </button>
        )}
      </footer>
    </article>
  );
}

export function ImageGenerationWorkbench({
  sessionId,
  dataSource = defaultDataSource,
}: {
  sessionId: string;
  dataSource?: ImageGenerationWorkbenchDataSource;
}) {
  const [mode, setMode] = useState<Mode>('images');
  const [prompt, setPrompt] = useState('');
  const [size, setSize] = useState('1024x1024');
  const [count, setCount] = useState(1);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [selectedBatchId, setSelectedBatchId] = useState<string>();
  const [local, setLocal] = useState<Batch[]>([]);
  const [history, setHistory] = useState<Batch[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string>();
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

  useEffect(() => {
    draftsRef.current = drafts;
  }, [drafts]);
  useEffect(() => () => {
    draftsRef.current.forEach((draft) => URL.revokeObjectURL(draft.objectUrl));
  }, []);

  const loadHistory = async (nextPage: number, append: boolean) => {
    setLoadingHistory(true);
    setHistoryError(undefined);
    try {
      const result = await dataSource.history(sessionId, nextPage, PAGE_SIZE);
      const incoming = result.items.map(batch);
      setHistory((current) => append
        ? [...current, ...incoming.filter((item) => !current.some((value) => value.executionId === item.executionId))]
        : incoming);
      setPage(result.pageNo);
      setHasMore(result.hasMore);
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : '无法加载图片工作台历史。');
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    setLocal([]);
    setHistory([]);
    setSelectedBatchId(undefined);
    void loadHistory(1, false);
  }, [dataSource, sessionId]);

  const batches = useMemo(() => {
    const localIds = new Set(local.map((item) => item.executionId).filter(Boolean));
    return [...local, ...history.filter((item) => !item.executionId || !localIds.has(item.executionId))];
  }, [history, local]);
  const selectedBatch = batches.find((item) => item.id === selectedBatchId) ?? batches.at(0);

  useEffect(() => {
    if (!selectedBatchId && batches[0]) setSelectedBatchId(batches[0].id);
    if (selectedBatchId && !batches.some((item) => item.id === selectedBatchId)) {
      setSelectedBatchId(batches[0]?.id);
    }
  }, [batches, selectedBatchId]);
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
    image.onload = () => {
      context.drawImage(image, 0, 0, target.width, target.height);
      URL.revokeObjectURL(url);
    };
    image.onerror = () => URL.revokeObjectURL(url);
    image.src = url;
  }, [editorReady, selected]);

  const addFiles = async (files: FileList | null) => {
    const loaded = await Promise.all(
      Array.from(files ?? [])
        .filter((file) => supported.has(file.type))
        .map(async (file) => {
          const objectUrl = URL.createObjectURL(file);
          const dimensions = await new Promise<{ width: number; height: number }>((resolve) => {
            const image = new Image();
            image.onload = () => resolve({ width: image.naturalWidth || 1, height: image.naturalHeight || 1 });
            image.onerror = () => resolve({ width: 1, height: 1 });
            image.src = objectUrl;
          });
          return { id: identifier(), file, objectUrl, ...dimensions };
        }),
    );
    setDrafts((current) => [...current, ...loaded]);
    setSelectedId((current) => current ?? loaded[0]?.id);
  };

  const persistMask = (): File | undefined => {
    const target = canvas.current;
    if (!target || !selected || !hasPaint(target)) return undefined;
    const name = selected.file.name.replace(/\.[^.]+$/, '') || 'reference';
    const mask = new File([canvasBlob(target)], `${name}-mask.png`, { type: 'image/png' });
    setDrafts((current) => current.map((draft) => draft.id === selected.id ? { ...draft, mask } : draft));
    return mask;
  };

  const point = (event: PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * (event.currentTarget.width / rect.width),
      y: (event.clientY - rect.top) * (event.currentTarget.height / rect.height),
    };
  };

  const paint = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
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
    const value = prompt.trim();
    if (!value || (mode === 'edits' && drafts.length === 0)) return;
    const id = identifier();
    setLocal((current) => [{ id, prompt: value, status: 'generating', artifacts: [], createdAt: new Date().toISOString(), source: 'local' }, ...current]);
    setSelectedBatchId(id);
    setPrompt('');
    setStarting(true);
    try {
      const currentMask = persistMask();
      const prepared = drafts.map((draft) => draft.id === selected?.id && currentMask ? { ...draft, mask: currentMask } : draft);
      const masks = mode === 'edits' && prepared.some((draft) => draft.mask)
        ? prepared.map((draft) => draft.mask ?? emptyMask(draft))
        : [];
      const result: WorkbenchGenerationResult = await dataSource.generate({ sessionId, prompt: value, mode, size, count, references: mode === 'edits' ? prepared.map((draft) => draft.file) : [], masks });
      setLocal((current) => current.map((item) => item.id === id ? { ...item, executionId: result.executionId, status: result.status, summary: result.summary, errorMessage: result.errorMessage, artifacts: result.artifacts ?? [] } : item));
      void loadHistory(1, false);
    } catch (error) {
      setLocal((current) => current.map((item) => item.id === id ? { ...item, status: 'failed', errorMessage: error instanceof Error ? error.message : '图片工作台请求失败。' } : item));
    } finally {
      setStarting(false);
    }
  };
  return <section className={styles.workbench} aria-label="图片生成工作台"><header className={styles.header}><div><span>RICH TOOL</span><h1>图片生成工作台</h1></div><p>独立提交创作请求，图片结果通过受控 Artifact 服务交付。</p></header><div className={styles.layout}><aside className={styles.controls}><label>生成模式<select aria-label="生成模式" value={mode} onChange={(event) => setMode(event.target.value as Mode)}><option value="images">文生图</option><option value="edits">图生图 / 编辑</option></select></label><label>图片尺寸<input value={size} onChange={(event) => setSize(event.target.value)} /></label><label>输出数量<input type="number" min="1" max="10" value={count} onChange={(event) => setCount(Math.max(1, Math.min(10, Number(event.target.value) || 1)))} /></label>{mode === 'edits' && <><button type="button" className={styles.upload} onClick={() => fileInput.current?.click()}><ImagePlus size={16} />添加参考图片</button><input ref={fileInput} hidden type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" multiple onChange={(event) => { void addFiles(event.target.files); event.currentTarget.value = ''; }} /><div className={styles.queue}>{drafts.map((draft, index) => <article key={draft.id} className={draft.id === selectedId ? styles.selected : ''}><button type="button" onClick={() => { persistMask(); setSelectedId(draft.id); setEditorReady(false); }}>{index + 1}. {draft.file.name}</button><button type="button" aria-label={`移除 ${draft.file.name}`} onClick={() => setDrafts((current) => { const item = current.find((value) => value.id === draft.id); if (item) URL.revokeObjectURL(item.objectUrl); return current.filter((value) => value.id !== draft.id); })}><X size={14} /></button></article>)}</div></>}</aside><main className={styles.canvasPane}>{mode === 'edits' && selected ? <><div className={styles.editorToolbar}><button type="button" className={tool === 'brush' ? styles.active : ''} onClick={() => setTool('brush')} title="绘制遮罩"><Brush size={15} /></button><button type="button" className={tool === 'eraser' ? styles.active : ''} onClick={() => setTool('eraser')} title="擦除遮罩"><Eraser size={15} /></button><input aria-label="遮罩笔刷大小" type="range" min="8" max="120" value={brushSize} onChange={(event) => setBrushSize(Number(event.target.value))} /><button type="button" title="清空遮罩" onClick={() => { const context = canvas.current?.getContext('2d'); if (canvas.current && context) context.clearRect(0, 0, canvas.current.width, canvas.current.height); setDrafts((current) => current.map((draft) => draft.id === selected.id ? { ...draft, mask: undefined } : draft)); }}><Trash2 size={15} /></button></div><div className={styles.editor}><img src={selected.objectUrl} alt="参考图片" onLoad={() => setEditorReady(true)} /><canvas ref={canvas} onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); const next = point(event); lastPoint.current = next; setDrawing(true); paint(next, next); }} onPointerMove={(event) => { if (!drawing || !lastPoint.current) return; const next = point(event); paint(lastPoint.current, next); lastPoint.current = next; }} onPointerUp={() => { setDrawing(false); lastPoint.current = undefined; persistMask(); }} /></div></> : <div className={styles.empty}><ImagePlus size={30} /><p>{mode === 'edits' ? '添加一张参考图片后可绘制红色编辑遮罩。' : '输入描述后开始生成正式图片 Artifact。'}</p></div>}<label className={styles.prompt}><textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder={mode === 'edits' ? '描述需要保留和需要修改的内容' : '描述希望生成的画面、主体和风格'} rows={4} /><button type="button" disabled={starting || !prompt.trim() || (mode === 'edits' && drafts.length === 0)} onClick={() => { void submit(); }}><SendHorizontal size={17} />生成</button></label></main><aside className={styles.results}><div className={styles.resultHeader}><h2>创作结果</h2>{selectedBatch && <span>{selectedBatch.status === 'generating' ? <LoaderCircle size={15} className={styles.spinner} /> : <RotateCcw size={15} />}{selectedBatch.status}</span>}</div>{selectedBatch ? <section className={styles.batch}><p className={styles.batchPrompt}>{selectedBatch.prompt}</p>{selectedBatch.summary && <p className={styles.muted}>{selectedBatch.summary}</p>}{selectedBatch.status === 'generating' && <p className={styles.muted}>图片正在生成，已完成的创作仍可继续查看。</p>}{selectedBatch.errorMessage && <p className={styles.error}>{selectedBatch.errorMessage}</p>}<div className={styles.gallery}>{selectedBatch.executionId && selectedBatch.artifacts.map((artifact) => <ImageCard key={artifact.artifactId} executionId={selectedBatch.executionId!} artifact={artifact} dataSource={dataSource} />)}</div></section> : <p className={styles.muted}>本次会话还没有图片生成记录。</p>}<div className={styles.history}><h3>历史创作</h3>{historyError && <p className={styles.error}>{historyError}</p>}{batches.map((item) => <button type="button" key={item.id} className={item.id === selectedBatch?.id ? styles.historySelected : ''} onClick={() => setSelectedBatchId(item.id)}><span>{item.prompt}<small>{item.createdAt ? new Date(item.createdAt).toLocaleString('zh-CN') : '刚刚'}</small></span><small>{item.status}</small></button>)}{hasMore && <button type="button" className={styles.loadMore} disabled={loadingHistory} onClick={() => { void loadHistory(page + 1, true); }}>{loadingHistory ? '正在加载' : '加载更多'}</button>}</div></aside></div></section>;
}
