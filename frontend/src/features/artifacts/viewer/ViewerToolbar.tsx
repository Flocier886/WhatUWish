import {
  Check, ChevronLeft, ChevronRight, Download, Link as LinkIcon, Maximize2, RefreshCw, ZoomIn, ZoomOut,
} from 'lucide-react';
import {
  forwardRef, type ButtonHTMLAttributes, type ReactNode, type Ref,
} from 'react';
import { Spinner } from '@/components/ui';
import type { ArtifactDownloadState } from '../useArtifactDownload';
import { toolbarDownloadCopy } from './downloadLabels';
import styles from './ViewerToolbar.module.css';

export interface ToolbarIconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'aria-label' | 'aria-pressed'> {
  label: string;
  title?: string;
  pressed?: boolean;
  busy?: boolean;
  children: ReactNode;
}

/** 共享工具栏图标按钮：30×30 桌面 / 40×40 ≤640；title 默认同名。 */
export const ToolbarIconButton = forwardRef<HTMLButtonElement, ToolbarIconButtonProps>(function ToolbarIconButton({
  label, title, pressed, busy, className, children, ...rest
}, ref) {
  return <button
    {...rest}
    ref={ref}
    type="button"
    className={[styles.toolButton, className].filter(Boolean).join(' ')}
    aria-label={label}
    title={title ?? label}
    aria-pressed={pressed}
    aria-busy={busy || undefined}
  >{children}</button>;
});

export interface ViewerModeToggleProps {
  mode: 'preview' | 'source';
  onChange(mode: 'preview' | 'source'): void;
}

export function ViewerModeToggle({ mode, onChange }: ViewerModeToggleProps) {
  return <div className={styles.modeGroup} role="group" aria-label="查看方式">
    <button type="button" className={styles.modeButton} aria-pressed={mode === 'preview'}
      onClick={() => onChange('preview')}>预览</button>
    <button type="button" className={styles.modeButton} aria-pressed={mode === 'source'}
      onClick={() => onChange('source')}>源码</button>
  </div>;
}

export interface ViewerPageGroupProps {
  pageInput: string;
  total: number | string;
  inputRef?: Ref<HTMLInputElement>;
  inputType?: 'number' | 'text';
  min?: number;
  max?: number;
  totalTestId?: string;
  prevDisabled?: boolean;
  nextDisabled?: boolean;
  disabled?: boolean;
  onPageInputChange(value: string): void;
  onCommit(trigger: 'blur' | 'enter'): void;
  onPrev(): void;
  onNext(): void;
}

/** 翻页组：上一页 + 页码输入 + / 总数 + 下一页；回车/失焦由调用方统一提交夹取。 */
export function ViewerPageGroup({
  pageInput, total, inputRef, inputType = 'text', min, max, totalTestId,
  prevDisabled = false, nextDisabled = false, disabled = false,
  onPageInputChange, onCommit, onPrev, onNext,
}: ViewerPageGroupProps) {
  return <div className={styles.pageGroup} role="group" aria-label="翻页">
    <ToolbarIconButton label="上一页" disabled={disabled || prevDisabled} onClick={onPrev}>
      <ChevronLeft size={16} aria-hidden="true" />
    </ToolbarIconButton>
    <span className={styles.pageInputWrap}>
      <input
        ref={inputRef}
        className={styles.pageInput}
        type={inputType}
        inputMode="numeric"
        aria-label="页码"
        min={inputType === 'number' ? min : undefined}
        max={inputType === 'number' ? max : undefined}
        value={pageInput}
        disabled={disabled}
        onChange={(event) => onPageInputChange(event.target.value)}
        onBlur={() => onCommit('blur')}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          onCommit('enter');
        }}
      />
      <span className={styles.pageTotal} data-testid={totalTestId}>/ {total}</span>
    </span>
    <ToolbarIconButton label="下一页" disabled={disabled || nextDisabled} onClick={onNext}>
      <ChevronRight size={16} aria-hidden="true" />
    </ToolbarIconButton>
  </div>;
}

export interface ViewerZoomFitOption {
  label: string;
  pressed: boolean;
  onToggle(): void;
  iconOnly?: boolean;
  before?: boolean;
}

export interface ViewerZoomGroupProps {
  zoomPercent: number;
  canZoomOut?: boolean;
  canZoomIn?: boolean;
  disabled?: boolean;
  fit?: ViewerZoomFitOption;
  /** 可选测试标识（PPTX 外部工具栏保留 pptx-zoom）。 */
  zoomTestId?: string;
  onZoomOut(): void;
  onZoomIn(): void;
}

/** 缩放组：缩小 / 百分比 / 放大（可选适应宽度按钮）。 */
export function ViewerZoomGroup({
  zoomPercent, canZoomOut = true, canZoomIn = true, disabled = false,
  fit, zoomTestId, onZoomOut, onZoomIn,
}: ViewerZoomGroupProps) {
  const fitButton = fit ? (
    fit.iconOnly
      ? <ToolbarIconButton label={fit.label} pressed={fit.pressed} disabled={disabled} onClick={fit.onToggle}>
          <Maximize2 size={16} aria-hidden="true" />
        </ToolbarIconButton>
      : <button type="button" className={`${styles.toolButton} ${styles.fitText}`}
          aria-label={fit.label} title={fit.label} aria-pressed={fit.pressed} disabled={disabled}
          onClick={fit.onToggle}>{fit.label}</button>
  ) : null;
  return <div className={styles.zoomGroup} role="group" aria-label="缩放">
    {fit?.before && fitButton}
    <ToolbarIconButton label="缩小" disabled={disabled || !canZoomOut} onClick={onZoomOut}>
      <ZoomOut size={16} aria-hidden="true" />
    </ToolbarIconButton>
    <span className={styles.zoomValue} aria-live="polite" data-testid={zoomTestId}>{Math.round(zoomPercent)}%</span>
    <ToolbarIconButton label="放大" disabled={disabled || !canZoomIn} onClick={onZoomIn}>
      <ZoomIn size={16} aria-hidden="true" />
    </ToolbarIconButton>
    {!fit?.before && fitButton}
  </div>;
}

export interface ViewerToolbarProps {
  /** 静态上下文控件（模式切换/缩放/picker 入口）。 */
  context?: ReactNode;
  /** PDF/PPTX 通过 portal 注入专属控件的上下文组节点。 */
  contextRef?: (node: HTMLDivElement | null) => void;
  showCopyLink?: boolean;
  copied?: boolean;
  onCopyLink?(): void;
  showRefresh?: boolean;
  refreshing?: boolean;
  onRefresh?(): void;
  showDownload?: boolean;
  downloadState?: ArtifactDownloadState;
  downloadName?: string;
  offline?: boolean;
  onDownload?(): void;
}

/**
 * 方向 A 顶部命令栏：上下文组靠左、操作组靠右。
 * 能力由宿主按结算出的查看器状态传入；不渲染禁用的假动作。
 */
export function ViewerToolbar({
  context, contextRef, showCopyLink = false, copied = false, onCopyLink,
  showRefresh = false, refreshing = false, onRefresh,
  showDownload = false, downloadState = 'IDLE', downloadName = '', offline = false, onDownload,
}: ViewerToolbarProps) {
  const hasContext = Boolean(context) || Boolean(contextRef);
  const hasActions = showCopyLink || showRefresh || showDownload;
  if (!hasContext && !hasActions) return null;
  const copy = toolbarDownloadCopy(downloadState, downloadName, offline);
  return <div className={styles.toolbar} role="toolbar" aria-label="查看器工具栏" data-testid="viewer-toolbar">
    <div className={styles.row}>
      {hasContext && <div ref={contextRef} className={styles.contextGroup} role="group" aria-label="渲染器控件">
        {context}
      </div>}
      {hasActions && <div className={styles.actions} role="group" aria-label="文件操作">
        {showCopyLink && <ToolbarIconButton label="复制链接" onClick={onCopyLink}>
          {copied ? <Check size={16} aria-hidden="true" /> : <LinkIcon size={16} aria-hidden="true" />}
        </ToolbarIconButton>}
        {showRefresh && <ToolbarIconButton label="刷新预览" title={refreshing ? '正在加载预览' : '刷新预览'}
          disabled={refreshing} busy={refreshing} onClick={onRefresh}>
          <RefreshCw size={16} aria-hidden="true" className={refreshing ? styles.spin : undefined} />
        </ToolbarIconButton>}
        {showDownload && <button
          type="button"
          className={`${styles.toolButton} ${styles.labeled}`}
          aria-label={copy.ariaLabel}
          title={copy.title}
          aria-busy={downloadState === 'LOADING' || undefined}
          disabled={downloadState === 'LOADING' || offline}
          onClick={onDownload}
        >
          {downloadState === 'LOADING'
            ? <Spinner size={14} />
            : <Download size={15} aria-hidden="true" />}
          <span>{copy.label}</span>
        </button>}
      </div>}
    </div>
  </div>;
}

/** 查看器内 role=status 状态行；空文本时 CSS 隐藏。 */
export function ViewerStatusLine({ message }: { message: string }) {
  return <p className={styles.status} role="status" aria-live="polite" data-testid="viewer-status">{message}</p>;
}
