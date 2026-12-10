import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Download, LoaderCircle, RotateCw } from 'lucide-react';
import type { ArtifactRendererProps } from '../MarkdownArtifactRenderer';
import {
  buildLegacyDocModel,
  isLegacyDocModelEmpty,
  loadLegacyDocModule,
  type LegacyDocModule,
} from './legacyDocModule';
import { classifyLegacyDocFailure, type LegacyDocFailure } from './legacyDocErrors';
import {
  LegacyDocForbiddenError,
  LegacyDocFileMissingError,
  assertLegacyDocPreviewSize,
} from './previewLimits';
import {
  calculateDocPreviewFit,
  isSameDocPreviewFit,
  type DocPreviewFit,
} from './previewFit';
import { installDocumentLinkSafety } from './documentLinkSafety';
import styles from './LegacyDocArtifactRenderer.module.css';

type RendererState = 'loading' | 'ready' | 'empty' | 'error';

interface LoadedDocument {
  module: LegacyDocModule;
  model: Awaited<ReturnType<typeof buildLegacyDocModel>>;
}

interface LegacyDocCanvasProps {
  module: LegacyDocModule;
  model: LoadedDocument['model'];
  zoomScale: number;
}

/**
 * 只读文档画布。
 *
 * 与 master `LegacyDocCanvas` 一致：不用轻量的 `ReactDocxViewer file=`（会走
 * worker 解析路径），而是用同一套 editor controller 驱动完整分页画布并固定只读。
 *
 * 外层用 transform 缩放页面时，必须把相同 zoomScale 传给虚拟列表；否则滚动坐标
 * 按未缩放页高计算，会出现闪白或末页不挂载。
 */
function LegacyDocCanvas({ module: mod, model, zoomScale }: LegacyDocCanvasProps) {
  const editor = mod.useDocxEditor({
    starterModel: model,
    initialDocumentTheme: 'light',
  });

  return (
    <mod.DocxEditorViewer
      className={styles.canvas}
      editor={editor}
      mode="read-only"
      pageGapBackgroundColor="transparent"
      pageVirtualization={{ zoomScale }}
    />
  );
}

/**
 * 旧版 `.doc` 产物 renderer。
 *
 * 数据链路：授权网关返回二进制 blob URL → 本 renderer `fetch` 成 ArrayBuffer
 * → 懒加载 react-docx（含 wasm）→ `parseDocx → buildDocModel` → 分页画布。
 * 状态机覆盖 loading / ready / empty / error，错误再细分缺文件、超限、无权限、
 * 网络、解析失败，并按任务卡文案展示重试与下载。
 */
export function LegacyDocArtifactRenderer({ preview, onDownload }: ArtifactRendererProps) {
  const objectUrl = preview.kind === 'binary' ? preview.objectUrl : undefined;
  const readerRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<RendererState>('loading');
  const [failure, setFailure] = useState<LegacyDocFailure | null>(null);
  const [loaded, setLoaded] = useState<LoadedDocument | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [fit, setFit] = useState<DocPreviewFit | null>(null);

  // 取数 + 解析。切换产物/关闭时 active=false，旧任务即使稍后完成也不能提交 DOM。
  useEffect(() => {
    if (!objectUrl) return;

    let active = true;
    const controller = new AbortController();
    setState('loading');
    setFailure(null);
    setLoaded(null);
    setFit(null);

    void (async () => {
      try {
        const response = await fetch(objectUrl, {
          signal: controller.signal,
          credentials: 'same-origin',
        });
        if (!active) return;
        if (response.status === 404) throw new LegacyDocFileMissingError();
        if (response.status === 403) throw new LegacyDocForbiddenError();
        if (!response.ok) {
          throw new Error(`预览内容请求失败（HTTP ${response.status}）`);
        }

        // 响应头可用时在读取前拒绝；拿不到头时读完按真实字节数兜底。
        const contentLength = Number(response.headers.get('Content-Length') ?? '');
        assertLegacyDocPreviewSize(Number.isFinite(contentLength) ? contentLength : null);
        const buffer = await response.arrayBuffer();
        assertLegacyDocPreviewSize(buffer.byteLength);
        if (!active) return;

        const [module, model] = await Promise.all([
          loadLegacyDocModule(),
          buildLegacyDocModel(buffer),
        ]);
        if (!active) return;

        if (isLegacyDocModelEmpty(model)) {
          setState('empty');
          return;
        }

        setLoaded({ module, model });
        setState('ready');
      } catch (error) {
        if (!active) return;
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setFailure(classifyLegacyDocFailure(error));
        setState('error');
      }
    })();

    return () => {
      // 快速切换产物时只允许最后一次解析提交可见 DOM。
      active = false;
      controller.abort();
      setLoaded(null);
    };
  }, [objectUrl, attempt]);

  // 错误态重试成功、文档就绪后，把焦点送回文档区，避免焦点停在已消失的重试按钮。
  useEffect(() => {
    if (state !== 'ready' || attempt === 0) return;
    readerRef.current?.focus({ preventScroll: true });
  }, [state, attempt]);

  const updateFit = useCallback(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!viewport || !content || state !== 'ready') return;

    const next = calculateDocPreviewFit({
      availableWidth: viewport.clientWidth,
      naturalHeight: content.offsetHeight,
      naturalWidth: content.offsetWidth,
    });
    if (!next) return;
    setFit((current) => (isSameDocPreviewFit(current, next) ? current : next));
  }, [state]);

  useLayoutEffect(() => {
    if (state !== 'ready') return;
    updateFit();
    if (typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(updateFit);
    if (viewportRef.current) observer.observe(viewportRef.current);
    if (contentRef.current) observer.observe(contentRef.current);
    return () => observer.disconnect();
  }, [state, updateFit]);

  // 文档内超链接来自不受信任内容：挂载后净化并阻断 `javascript:` 等协议。
  useEffect(() => {
    const host = hostRef.current;
    if (!host || state !== 'ready') return;
    return installDocumentLinkSafety(host);
  }, [state, loaded]);

  const contentStyle = useMemo(() => (fit ? {
    position: 'absolute' as const,
    left: 0,
    top: 0,
    transform: `scale(${fit.scale})`,
    transformOrigin: 'top left',
  } : undefined), [fit]);

  if (!objectUrl) return null;

  return (
    <div
      ref={readerRef}
      className={styles.reader}
      data-office-preview-kind="doc"
      data-testid="legacy-doc-reader"
      tabIndex={-1}
      aria-busy={state === 'loading' ? 'true' : undefined}
    >
      {state === 'ready' && loaded && <div className={styles.scroll}>
        <div ref={viewportRef} className={styles.viewport}>
          <div
            className={styles.frame}
            style={fit ? { width: fit.width, height: fit.height } : undefined}
          >
            <div ref={contentRef} className={styles.content} style={contentStyle}>
              <div ref={hostRef} className={styles.host}>
                <LegacyDocCanvas
                  module={loaded.module}
                  model={loaded.model}
                  zoomScale={fit?.scale ?? 1}
                />
              </div>
            </div>
          </div>
        </div>
      </div>}

      {state === 'loading' && <div className={styles.overlay} role="status">
        <LoaderCircle className={styles.spinner} size={22} aria-hidden="true" />
        <p>正在排版 Word 文档…</p>
      </div>}

      {state === 'empty' && <div className={styles.message} role="status">
        <p>这个文档没有可显示的页面</p>
        {onDownload && <div className={styles.actions}>
          <button type="button" onClick={onDownload}><Download size={15} />下载原件</button>
        </div>}
      </div>}

      {state === 'error' && failure && <div className={styles.message} role="alert">
        <p>{failure.message}</p>
        <div className={styles.actions}>
          {failure.retryable && <button type="button" onClick={() => setAttempt((value) => value + 1)}>
            <RotateCw size={15} />重试
          </button>}
          {onDownload && <button type="button" onClick={onDownload}>
            <Download size={15} />下载原件
          </button>}
        </div>
      </div>}
    </div>
  );
}
