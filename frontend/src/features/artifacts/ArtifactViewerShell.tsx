import * as Dialog from '@radix-ui/react-dialog';
import {
  Check, ChevronDown, Copy, Download, FileCode2, FileSpreadsheet, FileText,
  Image as ImageIcon, Info, Maximize2, Presentation, RefreshCw, X,
} from 'lucide-react';
import type { MutableRefObject } from 'react';
import { useMemo, useRef, useState } from 'react';
import type { ArtifactReference } from '@/domain/runtime/types';
import { ArtifactPreviewContent } from './ArtifactPreviewContent';
import type { ArtifactContentDataSource } from './gateway/ArtifactContentDataSource';
import { artifactRendererRegistry } from './renderers/artifactRenderers';
import { useArtifactDownload } from './useArtifactDownload';
import { accessPresentation, fromReference, isPreviewAvailable, type ArtifactView } from './view/ArtifactView';
import styles from './ArtifactViewerShell.module.css';

export interface ArtifactViewerShellProps {
  artifact: ArtifactReference;
  runId: string;
  dataSource: ArtifactContentDataSource;
  mode?: 'inline' | 'dialog';
  open?: boolean;
  onClose?(): void;
  returnFocusRef?: MutableRefObject<HTMLElement | undefined>;
  onDownloaded?(): void;
  /** RunCompletedPayload.primaryArtifactId；view.primary 缺失时用于主交付标记。 */
  primaryArtifactId?: string;
}

function formatSize(size?: number): string | undefined {
  if (size === undefined) return undefined;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function ArtifactIcon({ view }: { view: ArtifactView }) {
  const kind = view.preview?.kind;
  const mime = view.mimeType ?? '';
  if (kind === 'image' || mime.startsWith('image/')) return <ImageIcon size={18} />;
  if (kind === 'spreadsheet' || mime.includes('spreadsheet')) return <FileSpreadsheet size={18} />;
  if (kind === 'html-slides' || mime.includes('presentation')) return <Presentation size={18} />;
  if (kind === 'html' || kind === 'text' && mime.includes('html')) return <FileCode2 size={18} />;
  return <FileText size={18} />;
}

interface ViewerPanelProps extends ArtifactViewerShellProps {
  view: ArtifactView;
  dialog: boolean;
  onExpand?(): void;
}

function ViewerPanel({ artifact, runId, dataSource, view, dialog, onDownloaded, onExpand }: ViewerPanelProps) {
  const [retryToken, setRetryToken] = useState(0);
  const [copied, setCopied] = useState(false);
  const boundArtifact = useMemo<ArtifactReference>(() => ({
    ...artifact,
    runId,
    name: view.name,
    artifactType: view.artifactType,
    mimeType: view.mimeType,
    size: view.size,
    summary: view.summary,
    visibility: view.visibility,
    accessState: view.access.state,
    previewSupported: view.capabilities.preview,
    downloadSupported: view.capabilities.download,
    preview: view.preview,
  }), [artifact, runId, view]);
  const { state: downloadState, download } = useArtifactDownload(dataSource, boundArtifact);
  const access = accessPresentation(view);
  const Renderer = view.preview ? artifactRendererRegistry.resolve(view.preview) : undefined;
  const previewReady = isPreviewAvailable(view) && view.capabilities.preview && Boolean(Renderer);
  const sizeLabel = formatSize(view.size);
  const typeLabel = view.mimeType ?? view.artifactType;

  const startDownload = async () => {
    if (await download()) onDownloaded?.();
  };

  const copyPath = async () => {
    if (!view.relativePath || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(view.relativePath);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // 复制失败不改变查看器状态；路径本身仍可见。
    }
  };

  return <div className={styles.shell} data-testid="artifact-viewer-shell">
    <header className={styles.header}>
      <span className={styles.icon} aria-hidden="true"><ArtifactIcon view={view} /></span>
      <div className={styles.identity}>
        <div className={styles.titleRow}>
          {dialog
            ? <Dialog.Title className={styles.name}>{view.name}</Dialog.Title>
            : <h2 className={styles.name}>{view.name}</h2>}
          {view.primary && <span className={styles.primaryBadge}>主交付</span>}
        </div>
        <p>{[typeLabel, sizeLabel].filter(Boolean).join(' · ') || '类型未知'}</p>
      </div>
      <div className={styles.actions}>
        {access.canDownload && <button type="button" aria-label={`下载文件 ${view.name}`}
          title={downloadState === 'ERROR' ? '下载失败，点击重试' : '下载文件'}
          disabled={downloadState === 'LOADING'} onClick={() => { void startDownload(); }}>
          <Download size={17} />
        </button>}
        {!dialog && onExpand && <button type="button" aria-label={`放大阅读 ${view.name}`} title="放大阅读" onClick={onExpand}>
          <Maximize2 size={17} />
        </button>}
        {dialog && <Dialog.Close className={styles.close} aria-label="关闭文件预览" title="关闭文件预览"><X size={18} /></Dialog.Close>}
      </div>
    </header>

    {downloadState === 'ERROR' && <p className={styles.downloadError} role="alert">下载失败，请重试</p>}

    {view.access.state !== 'AVAILABLE' && <div className={`${styles.accessBanner} ${styles[access.tone]}`} role="alert">
      <div>
        <strong>{access.title}</strong>
        <p>{access.message}</p>
      </div>
      <div className={styles.accessActions}>
        {access.canRetry && <button type="button" onClick={() => setRetryToken((value) => value + 1)}><RefreshCw size={15} />重试</button>}
        {access.canDownload && <button type="button" onClick={() => { void startDownload(); }}><Download size={15} />下载</button>}
      </div>
    </div>}

    <div className={styles.previewArea}>
      {previewReady && <ArtifactPreviewContent key={`${view.artifactId}:${retryToken}`} artifact={boundArtifact} dataSource={dataSource} className={styles.preview} />}
      {view.access.state === 'AVAILABLE' && !view.preview && <div className={styles.note} role="status">
        <Info size={18} />
        <p>此格式暂不支持预览{access.canDownload ? '，可下载后查看。' : '。'}</p>
      </div>}
      {view.access.state === 'AVAILABLE' && view.preview && !Renderer && <div className={styles.note} role="status">
        <Info size={18} />
        <p>当前客户端不支持在线预览此格式{access.canDownload ? '，可下载后查看。' : '。'}</p>
      </div>}
    </div>

    <details className={styles.details}>
      <summary><ChevronDown size={14} />详情</summary>
      <dl>
        {view.provenance.sourceName && <div><dt>来源</dt><dd>{view.provenance.sourceName}</dd></div>}
        {view.provenance.sourceType && <div><dt>来源类型</dt><dd>{view.provenance.sourceType}</dd></div>}
        {view.provenance.toolInvocationId && <div><dt>工具调用</dt><dd>{view.provenance.toolInvocationId}</dd></div>}
        {view.provenance.toolCallId && <div><dt>调用 ID</dt><dd>{view.provenance.toolCallId}</dd></div>}
        {view.provenance.stepNo !== undefined && <div><dt>步骤</dt><dd>{view.provenance.stepNo}</dd></div>}
        {view.provenance.stage && <div><dt>阶段</dt><dd>{view.provenance.stage}</dd></div>}
        {typeLabel && <div><dt>MIME</dt><dd>{typeLabel}</dd></div>}
        {view.relativePath && <div><dt>相对路径</dt><dd className={styles.path}>
          <code>{view.relativePath}</code>
          <button type="button" aria-label="复制相对路径" title="复制相对路径" onClick={() => { void copyPath(); }}>
            {copied ? <Check size={13} /> : <Copy size={13} />}
          </button>
        </dd></div>}
        <div><dt>访问状态</dt><dd>{access.title}</dd></div>
        {runId && <div><dt>Run</dt><dd>{runId}</dd></div>}
      </dl>
    </details>
  </div>;
}

/** 对话、检查器、移动端共用的产物查看器；inline 不抢焦点，dialog 负责焦点陷阱与返回。 */
export function ArtifactViewerShell(props: ArtifactViewerShellProps) {
  const { artifact, runId, mode = 'inline', open = true, onClose, returnFocusRef, primaryArtifactId } = props;
  const view = useMemo(() => fromReference(artifact, { runId, primaryArtifactId }), [artifact, primaryArtifactId, runId]);
  const [expanded, setExpanded] = useState(false);
  const expandTriggerRef = useRef<HTMLElement | undefined>(undefined);
  const dialogOpen = mode === 'dialog' ? open : expanded;

  const closeDialog = () => {
    if (mode === 'dialog') onClose?.();
    else setExpanded(false);
  };

  return <>
    {mode === 'inline' && <ViewerPanel {...props} view={view} dialog={false} onExpand={() => {
      expandTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
      setExpanded(true);
    }} />}
    <Dialog.Root open={dialogOpen} onOpenChange={(next) => { if (!next) closeDialog(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.overlay} />
        <Dialog.Content className={styles.dialog} aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const target = mode === 'dialog' ? returnFocusRef?.current : expandTriggerRef.current;
            target?.focus({ preventScroll: true });
          }}>
          <ViewerPanel {...props} view={view} dialog onClose={closeDialog} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </>;
}
