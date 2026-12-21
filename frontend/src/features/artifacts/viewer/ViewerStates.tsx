import {
  ArrowLeft, Braces, CircleAlert, Download, File, FileArchive, FileQuestion, FileText, Lock,
  RefreshCw, TriangleAlert, WifiOff,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Button, EmptyState, ErrorState, InlineNotice, Spinner } from '@/components/ui';
import type { ArtifactTypePresentation } from '../artifactTypePresentation';
import type { ArtifactView } from '../view/ArtifactView';
import type { ArtifactDownloadState } from '../useArtifactDownload';
import { formatByteSize } from '../preview/previewKindCatalog';
import { DOWNLOAD_FAILED_COPY, primaryDownloadCopy } from './downloadLabels';
import type { BinaryCardCopy, ViewerSurface } from './viewerSurface';
import styles from './ViewerStates.module.css';

export interface ViewerStatesProps {
  surface: ViewerSurface;
  view: ArtifactView;
  presentation: ArtifactTypePresentation;
  binaryCopy?: BinaryCardCopy;
  downloadState: ArtifactDownloadState;
  canDownload: boolean;
  onDownload(): void;
  onRetry(): void;
  onBack?(): void;
}

/** 顶部下载失败提示条（空态/普通内容/工具栏场景；二进制卡内自带 alert）。 */
export function ViewerDownloadAlert() {
  return <InlineNotice tone="error" layout="banner">{DOWNLOAD_FAILED_COPY}</InlineNotice>;
}

function StateIconTile({ tone = 'danger', children }: { tone?: 'danger' | 'warning' | 'neutral'; children: ReactNode }) {
  return <span className={styles.stateIcon} data-tone={tone} aria-hidden="true">{children}</span>;
}

function BackButton({ onBack }: { onBack?: () => void }) {
  if (!onBack) return null;
  return <Button variant="secondary" leadingIcon={<ArrowLeft size={15} aria-hidden="true" />} onClick={onBack}>
    返回全部产物
  </Button>;
}

function RetryButton({ onRetry }: { onRetry: () => void }) {
  return <Button variant="primary" leadingIcon={<RefreshCw size={15} aria-hidden="true" />} onClick={onRetry}>
    重试
  </Button>;
}

function PrimaryDownloadButton({ view, downloadState, onDownload }: {
  view: ArtifactView;
  downloadState: ArtifactDownloadState;
  onDownload: () => void;
}) {
  const copy = primaryDownloadCopy(downloadState, view.name);
  return <Button
    variant="primary"
    block
    className={styles.cardAction}
    leadingIcon={<Download size={15} aria-hidden="true" />}
    loading={downloadState === 'LOADING'}
    loadingLabel="下载中…"
    aria-label={copy.ariaLabel}
    title={copy.title}
    onClick={onDownload}
  >
    {downloadState === 'ERROR' ? '重新下载' : '下载文件'}
  </Button>;
}

function BinaryCardIcon({ copy, presentation }: { copy: BinaryCardCopy; presentation: ArtifactTypePresentation }) {
  if (copy.icon === 'zip') return <FileArchive size={24} aria-hidden="true" />;
  if (copy.icon === 'log') return <FileText size={24} aria-hidden="true" />;
  if (copy.icon === 'unknown') return <FileQuestion size={24} aria-hidden="true" />;
  if (copy.icon === 'oversize' || copy.icon === 'presentation') {
    const Icon = presentation.icon;
    return <Icon size={24} aria-hidden="true" />;
  }
  return <File size={24} aria-hidden="true" />;
}

/**
 * 查看器内容区状态面：ErrorState/EmptyState 复用 + 二进制下载卡（六态）+ 载入骨架。
 * `ready` 时返回 null，由宿主挂 renderer。
 */
export function ViewerStates({
  surface, view, presentation, binaryCopy, downloadState, canDownload, onDownload, onRetry, onBack,
}: ViewerStatesProps) {
  if (surface.kind === 'ready') return null;

  if (surface.kind === 'forbidden') {
    return <div className={styles.panelWrap} data-viewer-state="forbidden">
      <ErrorState
        className={styles.errorPanel}
        variant="page"
        title="没有权限查看这个文件"
        description="当前账号无权访问这个产物，下载也受权限限制。可返回产物列表查看其他文件，或联系文件所有者。"
        icon={<StateIconTile tone="danger"><Lock size={20} /></StateIconTile>}
        actions={<BackButton onBack={onBack} />}
      />
    </div>;
  }

  if (surface.kind === 'missing') {
    return <div className={styles.panelWrap} data-viewer-state="missing">
      <ErrorState
        className={styles.errorPanel}
        variant="page"
        title={surface.legacyMissing ? '这个文件不存在或已被删除' : '这个文件已不存在'}
        description="它可能已被删除，或本次运行没有保留这个文件。可返回产物列表查看其他文件。"
        icon={<StateIconTile tone="danger"><TriangleAlert size={20} /></StateIconTile>}
        actions={<BackButton onBack={onBack} />}
      />
    </div>;
  }

  if (surface.kind === 'unavailable') {
    const message = view.access.missingMessage || '产物暂时无法读取，请稍后重试';
    return <div className={styles.panelWrap} data-viewer-state="unavailable">
      <ErrorState
        className={styles.errorPanel}
        variant="page"
        title="产物暂时不可用"
        description={message}
        icon={<StateIconTile tone="warning"><CircleAlert size={20} /></StateIconTile>}
        actions={<>
          <RetryButton onRetry={onRetry} />
          <BackButton onBack={onBack} />
        </>}
      />
    </div>;
  }

  if (surface.kind === 'offline') {
    return <div className={styles.panelWrap} data-viewer-state="offline">
      <ErrorState
        className={styles.errorPanel}
        variant="offline"
        title="当前离线"
        description="网络已断开，无法加载预览，下载也暂不可用。恢复网络后点重试。"
        icon={<StateIconTile tone="warning"><WifiOff size={20} /></StateIconTile>}
        actions={<>
          <RetryButton onRetry={onRetry} />
          <BackButton onBack={onBack} />
        </>}
      />
    </div>;
  }

  if (surface.kind === 'error') {
    return <div className={styles.panelWrap} data-viewer-state="error">
      <ErrorState
        className={styles.errorPanel}
        variant="page"
        title="预览加载失败"
        description="预览服务暂时不可用，未加载任何内容。可重试，或直接下载文件后本地查看。"
        icon={<StateIconTile tone="danger"><CircleAlert size={20} /></StateIconTile>}
        actions={<>
          <RetryButton onRetry={onRetry} />
          <BackButton onBack={onBack} />
        </>}
      />
    </div>;
  }

  if (surface.kind === 'loading') {
    return <div className={styles.panelWrap} data-viewer-state="loading">
      <div className={styles.loadingPanel} role="status" aria-live="polite" data-testid="viewer-loading">
        <div className={styles.loadingLine}>
          <span className={styles.loadingSpinner} aria-hidden="true"><Spinner size={22} /></span>
          <span>正在加载产物…</span>
        </div>
        <div className={styles.skeleton} aria-hidden="true">
          <span /><span /><span />
        </div>
      </div>
    </div>;
  }

  if (surface.kind === 'empty') {
    const title = surface.emptyJson ? '这个 JSON 文件是空的' : '这个文件是空的';
    const copy = primaryDownloadCopy(downloadState, view.name);
    return <div className={styles.panelWrap} data-viewer-state="empty">
      <div className={styles.emptyWrap}>
        <EmptyState
          className={styles.emptyPanel}
          icon={<StateIconTile tone="neutral">{surface.emptyJson ? <Braces size={20} /> : <File size={20} />}</StateIconTile>}
          title={title}
          description="没有可显示的内容。可以下载原文件本地查看，或返回列表选择其他产物。"
          actions={<>{canDownload ? <Button
            variant="primary"
            leadingIcon={<Download size={15} aria-hidden="true" />}
            loading={downloadState === 'LOADING'}
            loadingLabel="下载中…"
            aria-label={copy.ariaLabel}
            title={copy.title}
            onClick={onDownload}
          >{downloadState === 'ERROR' ? '重新下载' : '下载文件'}</Button> : null}
          <BackButton onBack={onBack} /></>}
        />
      </div>
    </div>;
  }

  // binary / unsupported / oversize download card（唯一主下载）
  const copy = binaryCopy ?? {
    typeLabel: presentation.label,
    description: surface.oversize
      ? '文件超过预览上限，未加载预览。下载后可本地查看。'
      : '这个文件的格式无法在线预览。下载到本地后可查看内容。',
    tone: surface.oversize ? 'warning' as const : 'neutral' as const,
    icon: 'presentation' as const,
  };
  const sizeLabel = surface.binarySize !== undefined ? formatByteSize(surface.binarySize) : undefined;
  return <div className={styles.panelWrap} data-viewer-state="binary">
    <div className={styles.cardWrap}>
      <section
        className={styles.downloadCard}
        aria-label="文件下载"
        data-testid="download-card"
        data-oversize={surface.oversize ? 'true' : undefined}
      >
        <span className={styles.typeTile} data-tone={copy.tone} aria-hidden="true">
          {binaryCopy ? <BinaryCardIcon copy={copy} presentation={presentation} /> : <File size={24} />}
        </span>
        <strong className={styles.cardTitle}>{view.name}</strong>
        <dl className={styles.facts}>
          <div><dt>类型</dt><dd>{copy.typeLabel}</dd></div>
          <div><dt>大小</dt><dd>{sizeLabel ?? '大小未知'}</dd></div>
        </dl>
        <p className={styles.cardDesc}>{copy.description}</p>
        {downloadState === 'ERROR' && <InlineNotice tone="error" layout="compact">{DOWNLOAD_FAILED_COPY}</InlineNotice>}
        {canDownload && <PrimaryDownloadButton view={view} downloadState={downloadState} onDownload={onDownload} />}
      </section>
    </div>
  </div>;
}
