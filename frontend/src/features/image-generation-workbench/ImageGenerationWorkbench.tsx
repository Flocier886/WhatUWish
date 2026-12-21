import { ArrowUp, Brush, Download, Eraser, ImagePlus, Paperclip, RefreshCw, Settings2, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import {
  HttpImageGenerationWorkbenchDataSource,
  WorkbenchApiError,
  type ImageGenerationWorkbenchDataSource,
  type WorkbenchGenerationResult,
  type WorkbenchHistoryItem,
  type WorkbenchImageArtifact,
} from './ImageGenerationWorkbenchDataSource';
import { useOnlineStatus } from './useOnlineStatus';
import { Badge, Dialog, InlineNotice, Spinner, type BadgeTone, type NoticeTone } from '@/components/ui';
import styles from './ImageGenerationWorkbench.module.css';

type Mode = 'images' | 'edits';
type EditorTool = 'brush' | 'eraser';
type Draft = { id: string; file: File; objectUrl: string; width: number; height: number; mask?: File };
type Batch = {
  id: string;
  executionId?: string;
  prompt: string;
  referenceName?: string;
  status: string;
  summary?: string;
  errorMessage?: string;
  requestedCount?: number;
  generatedCount?: number;
  artifacts: WorkbenchImageArtifact[];
  createdAt?: string;
};

const PAGE_SIZE = 12;
const supported = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp']);
const defaultDataSource = new HttpImageGenerationWorkbenchDataSource();
const identifier = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;

function hasPaint(canvas: HTMLCanvasElement): boolean {
  const pixels = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data;
  if (!pixels) return false;
  for (let index = 3; index < pixels.length; index += 4) if (pixels[index] > 0) return true;
  return false;
}

function canvasBlob(canvas: HTMLCanvasElement): Blob {
  const bytes = atob(canvas.toDataURL('image/png').split(',', 2)[1] || '');
  const value = new Uint8Array(bytes.length);
  for (let index = 0; index < bytes.length; index += 1) value[index] = bytes.charCodeAt(index);
  return new Blob([value], { type: 'image/png' });
}

function emptyMask(draft: Draft): File {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, draft.width);
  canvas.height = Math.max(1, draft.height);
  return new File([canvasBlob(canvas)], `${draft.file.name.replace(/\.[^.]+$/, '') || 'reference'}-mask.png`, { type: 'image/png' });
}

function normalizeStatus(status: string): string {
  return status.toLowerCase();
}

function historyBatch(item: WorkbenchHistoryItem): Batch {
  return {
    id: `history-${item.executionId}`, executionId: item.executionId, prompt: item.summary || '图片生成',
    status: normalizeStatus(item.status), summary: item.summary, errorMessage: item.errorMessage,
    requestedCount: item.requestedCount, generatedCount: item.generatedCount,
    artifacts: item.artifacts ?? [], createdAt: item.startedAt,
  };
}

function previewable(artifact: WorkbenchImageArtifact): boolean {
  return artifact.accessState === 'AVAILABLE' && artifact.previewSupported === true
    && artifact.preview?.kind === 'image' && artifact.preview.schemaVersion === 'v1';
}

function statusLabel(status: string): string {
  const normalized = normalizeStatus(status);
  if (normalized === 'generating' || normalized === 'running') return '生成中';
  if (normalized === 'cancelling') return '取消中';
  if (normalized === 'cancelled') return '已取消';
  if (normalized === 'completed') return '已完成';
  if (normalized === 'failed') return '失败';
  return status;
}

function isActiveStatus(status: string): boolean {
  const normalized = normalizeStatus(status);
  return normalized === 'generating' || normalized === 'running' || normalized === 'cancelling';
}

function isCancellableStatus(status: string): boolean {
  const normalized = normalizeStatus(status);
  return normalized === 'generating' || normalized === 'running';
}

function isTerminalStatus(status: string): boolean {
  const normalized = normalizeStatus(status);
  return normalized === 'completed' || normalized === 'failed' || normalized === 'cancelled';
}

/** 与全站状态语义一致：生成中=info、取消中=warning、完成=success、失败=danger，文案由 Badge 子节点给出。 */
function statusTone(status: string): BadgeTone {
  if (status === 'generating' || status === 'running') return 'info';
  if (status === 'cancelling') return 'warning';
  if (status === 'completed') return 'success';
  if (status === 'failed') return 'danger';
  return 'neutral';
}

function cancelErrorMessage(error: unknown): string {
  if (error instanceof WorkbenchApiError) {
    if (error.code === 'RESOURCE_NOT_FOUND') return '图片生成记录不存在或已被删除，已刷新当前状态。';
    return error.message || '停止图片生成失败，请稍后重试。';
  }
  return error instanceof Error && error.message ? error.message : '停止图片生成失败，请稍后重试。';
}

/** 遮罩笔触取主题 danger 色，透明度用 globalAlpha，避免画布代码内嵌私色。 */
function maskStrokeColor(): string {
  if (typeof document === 'undefined') return 'currentColor';
  return getComputedStyle(document.documentElement).getPropertyValue('--danger').trim() || 'currentColor';
}

/** 单张与批量下载共用：文件名来自服务端 artifact.name，下载后立即释放临时 URL。 */
async function saveImage(dataSource: ImageGenerationWorkbenchDataSource, executionId: string, artifact: WorkbenchImageArtifact): Promise<void> {
  const objectUrl = URL.createObjectURL(await dataSource.download(executionId, artifact.artifactId));
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = artifact.name || 'image.png';
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
}

type DownloadCandidate = { executionId: string; artifact: WorkbenchImageArtifact };
type BulkDownloadSummary = { success: number; failed: string[] };

function ImageCard({ executionId, artifact, dataSource, online, selected, disabled, onSelect, onPreview }: {
  executionId: string;
  artifact: WorkbenchImageArtifact;
  dataSource: ImageGenerationWorkbenchDataSource;
  online: boolean;
  selected: boolean;
  disabled: boolean;
  onSelect(artifactId: string, selected: boolean): void;
  onPreview: (src: string, name: string) => void;
}) {
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState(false);

  useEffect(() => {
    if (!previewable(artifact)) { setUrl(undefined); return; }
    const controller = new AbortController();
    let objectUrl: string | undefined;
    setFailed(false);
    void dataSource.loadPreview(executionId, artifact.artifactId, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [artifact, dataSource, executionId]);

  const download = async () => {
    if (!online || !artifact.downloadSupported || downloading) return;
    setDownloading(true);
    setDownloadError(false);
    try { await saveImage(dataSource, executionId, artifact); }
    catch { setDownloadError(true); }
    finally { setDownloading(false); }
  };

  const name = artifact.name || '生成图片';
  const selectable = Boolean(executionId) && artifact.downloadSupported === true;
  return <article className={styles.imageCard} data-selected={selected ? 'true' : undefined}>
    <div className={styles.imagePreview}>
      {url && <button type="button" className={styles.previewButton} aria-label={`预览 ${name}`} onClick={() => onPreview(url, name)}><img src={url} alt={name} /></button>}
      {!url && previewable(artifact) && !failed && <Spinner size={22} label="正在加载图片" />}
      {(!previewable(artifact) || failed) && <span>{artifact.accessState === 'NOT_FOUND' ? '图片已不可用' : '图片预览不可用'}</span>}
      {selectable && <label className={styles.selectBox}>
        <input type="checkbox" checked={selected} disabled={!online || disabled} aria-label={`选择 ${name}`}
          onChange={(event) => onSelect(artifact.artifactId, event.target.checked)} />
      </label>}
      {artifact.downloadSupported && <button type="button" className={styles.downloadButton}
        title={online ? '下载图片' : '网络不可用，恢复后再下载。'} aria-label={`下载 ${name}`}
        disabled={!online || downloading} onClick={() => { void download(); }}><Download size={16} /></button>}
    </div>
    <div className={styles.imageName} title={name}>{name}</div>
    {downloadError && <InlineNotice tone="error" className={styles.cardNotice}>下载失败，请检查网络后重试。</InlineNotice>}
  </article>;
}

export function ImageGenerationWorkbench({ sessionId, onCreateSession, dataSource = defaultDataSource }: {
  sessionId: string;
  onCreateSession?(): void;
  dataSource?: ImageGenerationWorkbenchDataSource;
}) {
  const [mode, setMode] = useState<Mode>('images');
  const [prompt, setPrompt] = useState('');
  const [size, setSize] = useState('1024x1024');
  const [count, setCount] = useState(1);
  const [batchMode, setBatchMode] = useState(true);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [local, setLocal] = useState<Batch[]>([]);
  const [history, setHistory] = useState<Batch[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string>();
  const [inputError, setInputError] = useState<string>();
  const [starting, setStarting] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [preview, setPreview] = useState<{ src: string; name: string }>();
  const [tool, setTool] = useState<EditorTool>('brush');
  const [brushSize, setBrushSize] = useState(36);
  const [drawing, setDrawing] = useState(false);
  const [editorReady, setEditorReady] = useState(false);
  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  const [bulkDownloading, setBulkDownloading] = useState(false);
  const [bulkSummary, setBulkSummary] = useState<BulkDownloadSummary>();
  const [cancelPending, setCancelPending] = useState<Set<string>>(() => new Set());
  const [cancelNotices, setCancelNotices] = useState<Record<string, { tone: NoticeTone; message: string }>>({});
  const online = useOnlineStatus();
  const fileInput = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const draftsRef = useRef<Draft[]>([]);
  const lastPoint = useRef<{ x: number; y: number } | undefined>(undefined);
  const sessionRef = useRef(sessionId);
  const historyRequestRef = useRef(0);
  const failedHistoryRef = useRef<{ page: number; append: boolean } | undefined>(undefined);
  const cancelPendingRef = useRef<Set<string>>(new Set());
  const cancellingRef = useRef<Set<string>>(new Set());
  sessionRef.current = sessionId;
  const selected = drafts.find((draft) => draft.id === selectedId);

  useEffect(() => { draftsRef.current = drafts; }, [drafts]);
  useEffect(() => () => { draftsRef.current.forEach((draft) => URL.revokeObjectURL(draft.objectUrl)); }, []);

  const loadHistory = useCallback(async (nextPage: number, append: boolean) => {
    const requestId = ++historyRequestRef.current;
    const requestedSession = sessionId;
    if (!requestedSession) {
      setHistory([]); setHasMore(false); setHistoryError(undefined); setLoadingHistory(false);
      return;
    }
    if (!online) { setLoadingHistory(false); setHistoryError(undefined); return; }
    setLoadingHistory(true);
    setHistoryError(undefined);
    try {
      const result = await dataSource.history(requestedSession, nextPage, PAGE_SIZE);
      if (requestId !== historyRequestRef.current || requestedSession !== sessionRef.current) return;
      const incoming = result.items.map((item) => {
        const batch = historyBatch(item);
        if (!batch.executionId) return batch;
        if (isTerminalStatus(batch.status)) {
          cancellingRef.current.delete(batch.executionId);
          return batch;
        }
        // 服务端取消信号受理后记录可能短暂仍是 running；保留取消中状态直到终态落账。
        return cancellingRef.current.has(batch.executionId) ? { ...batch, status: 'cancelling' } : batch;
      });
      setHistory((current) => append
        ? [...current, ...incoming.filter((item) => !current.some((value) => value.executionId === item.executionId))]
        : incoming);
      setPage(result.pageNo);
      setHasMore(result.hasMore);
      failedHistoryRef.current = undefined;
    } catch (error) {
      if (requestId !== historyRequestRef.current || requestedSession !== sessionRef.current) return;
      failedHistoryRef.current = { page: nextPage, append };
      setHistoryError(error instanceof Error ? error.message : '无法加载图片历史。');
    } finally {
      if (requestId === historyRequestRef.current) setLoadingHistory(false);
    }
  }, [dataSource, online, sessionId]);

  // 会话切换清空本地批次、历史与选择，避免旧会话图片进入新会话；在线状态变化只重新拉取历史。
  useEffect(() => {
    setLocal([]);
    setHistory([]);
    setPage(1);
    setHasMore(false);
    setHistoryError(undefined);
    setSelection(new Set());
    setBulkSummary(undefined);
    setBulkDownloading(false);
    setCancelPending(new Set());
    setCancelNotices({});
    cancelPendingRef.current = new Set();
    cancellingRef.current = new Set();
  }, [sessionId]);

  useEffect(() => { void loadHistory(1, false); }, [loadHistory]);

  const updateBatchStatus = useCallback((executionId: string, status: string) => {
    if (isTerminalStatus(status)) cancellingRef.current.delete(executionId);
    setLocal((current) => current.map((item) => item.executionId === executionId ? { ...item, status } : item));
    setHistory((current) => current.map((item) => item.executionId === executionId ? { ...item, status } : item));
  }, []);

  const setCancelNotice = useCallback((executionId: string, tone: NoticeTone, message: string) => {
    setCancelNotices((current) => ({ ...current, [executionId]: { tone, message } }));
  }, []);

  const cancelExecution = async (executionId: string) => {
    if (!online || !executionId || cancelPendingRef.current.has(executionId)) return;
    cancelPendingRef.current.add(executionId);
    setCancelPending(new Set(cancelPendingRef.current));
    setCancelNotices((current) => {
      if (!(executionId in current)) return current;
      const next = { ...current };
      delete next[executionId];
      return next;
    });
    const requestSession = sessionRef.current;
    try {
      const result = await dataSource.cancel(executionId);
      if (requestSession !== sessionRef.current) return;
      const status = normalizeStatus(result.status);
      if (result.accepted) {
        cancellingRef.current.add(executionId);
        updateBatchStatus(executionId, 'cancelling');
        setCancelNotice(executionId, 'info', '已请求停止，正在等待图片生成结束。');
      } else {
        cancellingRef.current.delete(executionId);
        updateBatchStatus(executionId, status);
        setCancelNotice(executionId, status === 'cancelled' ? 'info' : 'warning',
          `图片生成已结束（${statusLabel(status)}），已刷新当前状态。`);
      }
      void loadHistory(1, false);
    } catch (error) {
      if (requestSession !== sessionRef.current) return;
      setCancelNotice(executionId, 'error', cancelErrorMessage(error));
      void loadHistory(1, false);
    } finally {
      cancelPendingRef.current.delete(executionId);
      if (requestSession === sessionRef.current) setCancelPending(new Set(cancelPendingRef.current));
    }
  };

  const retryHistory = () => {
    if (!online) return;
    const failed = failedHistoryRef.current ?? { page: 1, append: false };
    void loadHistory(failed.page, failed.append);
  };

  const batches = useMemo(() => {
    const localIds = new Set(local.map((item) => item.executionId).filter(Boolean));
    return [...local, ...history.filter((item) => !item.executionId || !localIds.has(item.executionId))];
  }, [history, local]);

  const downloadCandidates = useMemo(() => {
    const byArtifact = new Map<string, DownloadCandidate>();
    batches.forEach((batch) => {
      if (!batch.executionId) return;
      batch.artifacts.forEach((artifact) => {
        if (artifact.downloadSupported) byArtifact.set(artifact.artifactId, { executionId: batch.executionId!, artifact });
      });
    });
    return [...byArtifact.values()];
  }, [batches]);

  useEffect(() => {
    setSelection((current) => {
      if (current.size === 0) return current;
      const valid = new Set([...current].filter((id) => downloadCandidates.some((item) => item.artifact.artifactId === id)));
      return valid.size === current.size ? current : valid;
    });
  }, [downloadCandidates]);

  const selectedCandidates = downloadCandidates.filter((item) => selection.has(item.artifact.artifactId));
  const allSelected = downloadCandidates.length > 0 && selectedCandidates.length === downloadCandidates.length;
  const downloadDisabledReason = !online ? '网络不可用，恢复后再下载。'
    : bulkDownloading ? '正在下载所选图片。'
      : selectedCandidates.length === 0 ? '先选择要下载的图片。' : '';

  const toggleSelectAll = () => {
    setSelection(allSelected ? new Set() : new Set(downloadCandidates.map((item) => item.artifact.artifactId)));
  };

  const downloadSelected = async () => {
    if (!online || bulkDownloading) return;
    const chosen = downloadCandidates.filter((item) => selection.has(item.artifact.artifactId));
    if (chosen.length === 0) return;
    setBulkDownloading(true);
    setBulkSummary(undefined);
    const bulkSession = sessionRef.current;
    const failed: DownloadCandidate[] = [];
    let success = 0;
    // 顺序下载，避免并发触发浏览器多文件拦截；每张的失败单独记录，最后统一汇总。
    for (const item of chosen) {
      if (sessionRef.current !== bulkSession) break;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) { failed.push(item); continue; }
      try { await saveImage(dataSource, item.executionId, item.artifact); success += 1; }
      catch { failed.push(item); }
    }
    setBulkDownloading(false);
    if (sessionRef.current !== bulkSession) return;
    setBulkSummary({ success, failed: failed.map((item) => item.artifact.name || '未命名图片') });
    setSelection(new Set(failed.map((item) => item.artifact.artifactId)));
  };

  useEffect(() => {
    const target = canvas.current;
    if (!target || !selected || !editorReady) return;
    target.width = Math.max(1, selected.width);
    target.height = Math.max(1, selected.height);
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
    const incoming = Array.from(files ?? []);
    if (incoming.some((file) => !supported.has(file.type))) setInputError('只支持 PNG、JPEG、WebP、GIF 和 BMP 图片。');
    else setInputError(undefined);
    const loaded = await Promise.all(incoming.filter((file) => supported.has(file.type)).map(async (file) => {
      const objectUrl = URL.createObjectURL(file);
      const dimensions = await new Promise<{ width: number; height: number }>((resolve) => {
        const image = new Image();
        image.onload = () => resolve({ width: image.naturalWidth || 1, height: image.naturalHeight || 1 });
        image.onerror = () => resolve({ width: 1, height: 1 });
        image.src = objectUrl;
      });
      return { id: identifier(), file, objectUrl, ...dimensions };
    }));
    if (loaded.length === 0) return;
    setDrafts((current) => [...current, ...loaded]);
    setSelectedId((current) => current ?? loaded[0].id);
    setMode('edits');
  };

  const removeDraft = (id: string) => {
    const next = drafts.filter((draft) => draft.id !== id);
    const removed = drafts.find((draft) => draft.id === id);
    if (removed) URL.revokeObjectURL(removed.objectUrl);
    setDrafts(next);
    if (selectedId === id) setSelectedId(next[0]?.id);
    if (editing && selectedId === id) setEditing(false);
    if (next.length === 0) setMode('images');
  };

  const persistMask = (): File | undefined => {
    const target = canvas.current;
    if (!target || !selected) return undefined;
    if (!hasPaint(target)) {
      setDrafts((current) => current.map((draft) => draft.id === selected.id ? { ...draft, mask: undefined } : draft));
      return undefined;
    }
    const mask = new File([canvasBlob(target)], `${selected.file.name.replace(/\.[^.]+$/, '') || 'reference'}-mask.png`, { type: 'image/png' });
    setDrafts((current) => current.map((draft) => draft.id === selected.id ? { ...draft, mask } : draft));
    return mask;
  };

  const closeEditor = () => { persistMask(); setEditing(false); setDrawing(false); };
  const point = (event: PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * (event.currentTarget.width / rect.width), y: (event.clientY - rect.top) * (event.currentTarget.height / rect.height) };
  };
  const paint = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    context.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    context.strokeStyle = maskStrokeColor();
    context.globalAlpha = 0.56;
    context.lineWidth = brushSize;
    context.lineCap = 'round';
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.stroke();
    context.globalAlpha = 1;
  };

  const submit = async () => {
    const value = prompt.trim();
    if (starting || !value || (mode === 'edits' && drafts.length === 0)) return;
    if (!online) { setInputError('网络不可用，恢复后再生成图片。'); return; }
    if (!sessionId) { setInputError('请先新建一个对话，再生成图片。'); return; }
    const submitSession = sessionId;
    const id = identifier();
    setStarting(true);
    setInputError(undefined);
    try {
      const currentMask = editing ? persistMask() : undefined;
      const prepared = drafts.map((draft) => draft.id === selected?.id && currentMask ? { ...draft, mask: currentMask } : draft);
      // 与 master 的批处理相同：多图编辑逐张提交，保留每张图的遮罩和独立结果。
      if (mode === 'edits' && batchMode && prepared.length > 1) {
        const requests = prepared.map((draft) => ({ draft, id: identifier() }));
        setLocal((current) => [
          ...requests.map(({ draft, id }) => ({ id, executionId: id, prompt: value, referenceName: draft.file.name, status: 'generating', artifacts: [], createdAt: new Date().toISOString() })),
          ...current,
        ]);
        const succeeded = await Promise.all(requests.map(async ({ draft, id }) => {
          try {
            const result = await dataSource.generate({
              executionId: id, sessionId, prompt: value, mode: 'edits', size, count,
              outputFileName: draft.file.name.replace(/\.[^.]+$/, '') || draft.file.name,
              references: [draft.file], masks: draft.mask ? [draft.mask] : [],
            });
            if (isTerminalStatus(result.status)) cancellingRef.current.delete(result.executionId || id);
            setLocal((current) => current.map((item) => item.id === id
              ? { ...item, executionId: result.executionId, status: normalizeStatus(result.status), summary: result.summary, errorMessage: result.errorMessage, requestedCount: result.requestedCount, generatedCount: result.generatedCount, artifacts: result.artifacts ?? [] }
              : item));
            return normalizeStatus(result.status) === 'completed';
          } catch (error) {
            cancellingRef.current.delete(id);
            setLocal((current) => current.map((item) => item.id === id
              ? { ...item, status: 'failed', errorMessage: error instanceof Error ? error.message : '图片生成请求失败。' }
              : item));
            return false;
          }
        }));
        if (succeeded.every(Boolean)) setPrompt('');
        if (submitSession === sessionRef.current) void loadHistory(1, false);
        return;
      }
      setLocal((current) => [{ id, executionId: id, prompt: value, status: 'generating', artifacts: [], createdAt: new Date().toISOString() }, ...current]);
      const masks = mode === 'edits' && prepared.some((draft) => draft.mask)
        ? prepared.map((draft) => draft.mask ?? emptyMask(draft)) : [];
      const result: WorkbenchGenerationResult = await dataSource.generate({ executionId: id, sessionId, prompt: value, mode, size, count, references: mode === 'edits' ? prepared.map((draft) => draft.file) : [], masks });
      if (isTerminalStatus(result.status)) cancellingRef.current.delete(result.executionId || id);
      setLocal((current) => current.map((item) => item.id === id ? { ...item, executionId: result.executionId, status: normalizeStatus(result.status), summary: result.summary, errorMessage: result.errorMessage, requestedCount: result.requestedCount, generatedCount: result.generatedCount, artifacts: result.artifacts ?? [] } : item));
      if (normalizeStatus(result.status) !== 'failed') setPrompt('');
      if (submitSession === sessionRef.current) void loadHistory(1, false);
    } catch (error) {
      cancellingRef.current.delete(id);
      setLocal((current) => current.map((item) => item.id === id ? { ...item, status: 'failed', errorMessage: error instanceof Error ? error.message : '图片生成请求失败。' } : item));
    } finally { setStarting(false); }
  };

  const onPromptKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(); }
  };

  return <section className={styles.workbench} aria-label="图片生成工作台">
    <div className={styles.content}>
      <header className={styles.header}>
        <h1>图片</h1>
        <button type="button" className={styles.iconButton} aria-label="生成设置" title="生成设置" onClick={() => setSettingsOpen(true)}><Settings2 size={18} /></button>
      </header>

      {!online && <InlineNotice tone="warning" className={styles.offlineNotice}>网络不可用：生成、刷新与下载已暂停，恢复后可继续。</InlineNotice>}

      <div className={styles.composer}>
        <div className={styles.modeSwitch} role="group" aria-label="生成模式">
          <button type="button" aria-pressed={mode === 'images'} className={mode === 'images' ? styles.modeActive : ''} onClick={() => setMode('images')}>文生图</button>
          <button type="button" aria-pressed={mode === 'edits'} className={mode === 'edits' ? styles.modeActive : ''} onClick={() => setMode('edits')}>图生图 / 编辑</button>
        </div>
        <div className={styles.promptRow}>
          <button type="button" className={styles.attachButton} aria-label="添加参考图片" title="添加参考图片" onClick={() => fileInput.current?.click()}><Paperclip size={18} /></button>
          <input ref={fileInput} type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" multiple onChange={(event) => { void addFiles(event.target.files); event.currentTarget.value = ''; }} />
          <textarea aria-label="图片描述" value={prompt} onChange={(event) => setPrompt(event.target.value)} onKeyDown={onPromptKeyDown} placeholder={mode === 'edits' ? '描述如何修改这些图片' : '描述新图片'} rows={2} />
          <button type="button" className={styles.generateButton} aria-label="生成"
            title={!online ? '网络不可用，恢复后再生成。' : '生成'}
            disabled={!online || starting || !prompt.trim() || (mode === 'edits' && drafts.length === 0)}
            onClick={() => { void submit(); }}>{starting ? <Spinner size={18} /> : <ArrowUp size={18} />}</button>
        </div>
        {!sessionId && <p className={styles.sessionNotice}>图片生成需要一个会话。{onCreateSession && <button type="button" onClick={onCreateSession}>新建对话</button>}</p>}
        {inputError && <InlineNotice tone="error" className={styles.formNotice}>{inputError}</InlineNotice>}
        {mode === 'edits' && drafts.length > 1 && <label className={styles.batchToggle}>
          <input type="checkbox" checked={batchMode} onChange={(event) => setBatchMode(event.target.checked)} />
          多图批处理
        </label>}
        {drafts.length > 0 && <div className={styles.references} aria-label="参考图片">
          {drafts.map((draft, index) => <div className={styles.reference} key={draft.id}>
            <img src={draft.objectUrl} alt={`参考图 ${index + 1}`} />
            {draft.mask && <span className={styles.maskBadge}>已涂抹</span>}
            <div className={styles.referenceActions}>
              <button type="button" aria-label={`编辑 ${draft.file.name}`} title="编辑遮罩" onClick={() => { setSelectedId(draft.id); setEditorReady(false); setEditing(true); }}><Brush size={15} /></button>
              <button type="button" aria-label={`移除 ${draft.file.name}`} title="移除参考图" onClick={() => removeDraft(draft.id)}><X size={15} /></button>
            </div>
          </div>)}
          <button type="button" className={styles.addReference} aria-label="继续添加参考图片" title="继续添加参考图片" onClick={() => fileInput.current?.click()}><ImagePlus size={19} /></button>
        </div>}
      </div>

      {(batches.length > 0 || loadingHistory || historyError || !online) && <section className={styles.results} aria-label="我的图片">
        <div className={styles.resultsHeader}>
          <h2>我的图片</h2>
          <div className={styles.resultsActions}>
            {downloadCandidates.length > 0 && <button type="button" className={styles.selectAllButton}
              disabled={!online || bulkDownloading} onClick={toggleSelectAll}>{allSelected ? '取消全选' : '全选'}</button>}
            <button type="button" className={styles.bulkButton}
              disabled={!online || bulkDownloading || selectedCandidates.length === 0}
              title={downloadDisabledReason || undefined}
              onClick={() => { void downloadSelected(); }}>
              {bulkDownloading ? '正在下载…' : `下载所选${selectedCandidates.length > 0 ? ` (${selectedCandidates.length})` : ''}`}
            </button>
            <button type="button" className={styles.refreshButton} aria-label="刷新图片历史"
              title={!online ? '网络不可用，恢复后再刷新。' : '刷新图片历史'}
              disabled={loadingHistory || !online} onClick={() => { void loadHistory(1, false); }}><RefreshCw size={16} /></button>
          </div>
        </div>
        {historyError && <InlineNotice tone="error" className={styles.historyNotice} actions={
          <button type="button" className={styles.noticeAction} onClick={retryHistory} disabled={!online || loadingHistory}
            title={!online ? '网络不可用，恢复后再重试。' : undefined}>重试</button>
        }>{historyError}</InlineNotice>}
        {bulkSummary && <InlineNotice tone={bulkSummary.failed.length > 0 ? 'error' : 'success'} className={styles.bulkNotice} actions={
          bulkSummary.failed.length > 0 ? <button type="button" className={styles.noticeAction} onClick={() => { void downloadSelected(); }}
            disabled={!online || bulkDownloading} title={!online ? '网络不可用，恢复后再重试。' : undefined}>重试失败项</button> : undefined
        }>
          {bulkSummary.failed.length === 0
            ? `已下载 ${bulkSummary.success} 张图片。`
            : bulkSummary.success === 0
              ? `下载失败 ${bulkSummary.failed.length} 张：${bulkSummary.failed.slice(0, 3).join('、')}${bulkSummary.failed.length > 3 ? ' 等' : ''}。`
              : `已下载 ${bulkSummary.success} 张，${bulkSummary.failed.length} 张失败：${bulkSummary.failed.slice(0, 3).join('、')}${bulkSummary.failed.length > 3 ? ' 等' : ''}。`}
        </InlineNotice>}
        {!online && <InlineNotice tone="warning" className={styles.offlineNotice}>网络不可用：生成、刷新和下载已暂停；恢复后可重试。</InlineNotice>}
        {batches.map((item) => {
          const status = normalizeStatus(item.status);
          const executionId = item.executionId;
          const pending = executionId ? cancelPending.has(executionId) : false;
          const cancelling = status === 'cancelling';
          const notice = executionId ? cancelNotices[executionId] : undefined;
          const showCancel = Boolean(executionId) && isActiveStatus(status);
          return <section className={styles.batch} key={item.id}>
          <div className={styles.batchHeader}>
            <p>{item.prompt}{item.referenceName && <small className={styles.referenceName}>{item.referenceName}</small>}</p>
            <div className={styles.batchHeaderActions}>
              {showCancel && executionId && <button type="button" className={styles.cancelButton}
                aria-label={`${cancelling || pending ? '取消中' : '停止生成'}：${item.prompt}`}
                title={!online ? '网络不可用，恢复后再停止。' : cancelling ? '正在等待图片生成停止。' : pending ? '正在提交停止请求。' : '停止生成'}
                disabled={!online || pending || cancelling || !isCancellableStatus(status)}
                onClick={() => { void cancelExecution(executionId); }}>
                {(pending || cancelling) && <Spinner size={13} />}
                {cancelling || pending ? '取消中…' : '停止生成'}
              </button>}
              <span data-status={status} className={styles.statusBadge}><Badge tone={statusTone(status)} size="sm">{isActiveStatus(status) && <Spinner size={12} />}{statusLabel(item.status)}</Badge></span>
            </div>
          </div>
          {notice && <InlineNotice tone={notice.tone} className={styles.batchNotice}>{notice.message}</InlineNotice>}
          {item.errorMessage && <InlineNotice tone="error" className={styles.batchNotice}>{item.errorMessage}</InlineNotice>}
          {status === 'failed' && <InlineNotice tone="info" className={styles.batchNotice}>请检查模型配置或稍后重试；也可以刷新历史查看状态。</InlineNotice>}
          {normalizeStatus(item.status) === 'completed' && item.requestedCount != null && item.generatedCount != null && item.generatedCount < item.requestedCount &&
            <InlineNotice tone="warning" className={styles.batchNotice}>请求 {item.requestedCount} 张，实际生成 {item.generatedCount} 张。</InlineNotice>}
          {item.summary && item.summary !== item.prompt && item.summary !== item.errorMessage && <p className={styles.summary}>{item.summary}</p>}
          <div className={styles.gallery}>{item.executionId && item.artifacts.map((artifact) => <ImageCard key={artifact.artifactId}
            executionId={item.executionId!} artifact={artifact} dataSource={dataSource} online={online}
            selected={selection.has(artifact.artifactId)} disabled={bulkDownloading}
            onSelect={(artifactId, checked) => setSelection((current) => {
              const next = new Set(current);
              if (checked) next.add(artifactId); else next.delete(artifactId);
              return next;
            })}
            onPreview={(src, name) => setPreview({ src, name })} />)}</div>
        </section>;
        })}
        {hasMore && <button type="button" className={styles.loadMore} disabled={loadingHistory || !online}
          title={!online ? '网络不可用，恢复后再加载。' : undefined}
          onClick={() => { void loadHistory(page + 1, true); }}>{loadingHistory ? '正在加载' : '加载更多'}</button>}
      </section>}
    </div>

    <Dialog open={settingsOpen} onClose={() => setSettingsOpen(false)} chrome="none"
      className={styles.settings} overlayClassName={styles.overlay} ariaLabel="生成设置" title="生成设置">
      <div className={styles.dialogHeader}><h2>生成设置</h2><button type="button" className={styles.iconButton} aria-label="关闭生成设置" onClick={() => setSettingsOpen(false)}><X size={18} /></button></div>
      <label>图片尺寸<input aria-label="图片尺寸" value={size} onChange={(event) => setSize(event.target.value)} /></label>
      <label>输出数量<input aria-label="输出数量" type="number" min={1} max={10} value={count} onChange={(event) => setCount(Math.max(1, Math.min(10, Number(event.target.value) || 1)))} /></label>
    </Dialog>

    <Dialog open={editing && Boolean(selected)} onClose={closeEditor} chrome="none"
      className={styles.editorDialog} overlayClassName={styles.editorOverlay}
      ariaLabel={selected?.file.name ?? '编辑参考图片'} title={selected?.file.name ?? '编辑参考图片'}>
        <div className={styles.editorHeader}><h2>{selected?.file.name ?? '编辑参考图片'}</h2><button type="button" className={styles.iconButton} aria-label="关闭遮罩编辑" onClick={closeEditor}><X size={18} /></button></div>
        <div className={styles.editorCanvas}>
          {selected && <div className={styles.editorImage}><img src={selected.objectUrl} alt="编辑中的参考图片" onLoad={() => setEditorReady(true)} draggable={false} /><canvas ref={canvas}
            onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); const next = point(event); lastPoint.current = next; setDrawing(true); paint(next, next); }}
            onPointerMove={(event) => { if (!drawing || !lastPoint.current) return; const next = point(event); paint(lastPoint.current, next); lastPoint.current = next; }}
            onPointerUp={() => { setDrawing(false); lastPoint.current = undefined; persistMask(); }}
            onPointerCancel={() => { setDrawing(false); lastPoint.current = undefined; persistMask(); }} /></div>}
        </div>
        <div className={styles.editorToolbar}>
          <div className={styles.toolGroup}><button type="button" aria-label="绘制遮罩" aria-pressed={tool === 'brush'} onClick={() => setTool('brush')}><Brush size={17} /></button><button type="button" aria-label="擦除遮罩" aria-pressed={tool === 'eraser'} onClick={() => setTool('eraser')}><Eraser size={17} /></button></div>
          <input aria-label="遮罩笔刷大小" type="range" min={8} max={120} value={brushSize} onChange={(event) => setBrushSize(Number(event.target.value))} />
          <button type="button" className={styles.iconButton} aria-label="清空遮罩" title="清空遮罩" onClick={() => { const context = canvas.current?.getContext('2d'); if (canvas.current && context) context.clearRect(0, 0, canvas.current.width, canvas.current.height); if (selected) setDrafts((current) => current.map((draft) => draft.id === selected.id ? { ...draft, mask: undefined } : draft)); }}><Trash2 size={17} /></button>
          <button type="button" className={styles.doneButton} onClick={closeEditor}>完成</button>
        </div>
    </Dialog>

    <Dialog open={Boolean(preview)} onClose={() => setPreview(undefined)} chrome="none"
      className={styles.previewDialog} overlayClassName={styles.previewOverlay}
      ariaLabel={preview?.name ?? '图片预览'} title={preview?.name ?? '图片预览'}>
      <h2 className={styles.visuallyHidden}>{preview?.name ?? '图片预览'}</h2>
      <button type="button" className={styles.previewClose} aria-label="关闭图片预览" onClick={() => setPreview(undefined)}><X size={20} /></button>
      {preview && <img src={preview.src} alt={preview.name} />}
    </Dialog>
  </section>;
}
