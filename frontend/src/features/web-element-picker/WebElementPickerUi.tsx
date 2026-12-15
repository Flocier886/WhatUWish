import { Crosshair, X } from 'lucide-react';
import type { RefObject } from 'react';
import type { WebElementAttachment } from '@/features/prompt-contexts/webElementContext';
import {
  PICKER_BANNER_CONFIRM_TEXT,
  PICKER_BANNER_PICKING_TEXT,
  PICKER_ENTRY_ACTIVE_LABEL,
  PICKER_ENTRY_LABEL,
} from './pickerAvailability';
import styles from './WebElementPickerUi.module.css';

export type PickerPhase = 'idle' | 'picking' | 'confirm' | 'error';

export interface PickerNoticeState {
  tone: 'info' | 'error';
  message: string;
}

export function WebElementPickerEntry({
  buttonRef, active, disabledReason, onClick,
}: {
  buttonRef: RefObject<HTMLButtonElement | null>;
  active: boolean;
  disabledReason?: string;
  onClick(): void;
}) {
  const label = active ? PICKER_ENTRY_ACTIVE_LABEL : PICKER_ENTRY_LABEL;
  return <button
    ref={buttonRef}
    type="button"
    className={styles.entry}
    data-picker-entry="true"
    aria-pressed={active}
    aria-label={label}
    title={disabledReason ?? label}
    disabled={Boolean(disabledReason) && !active}
    onClick={onClick}
  >
    <Crosshair size={15} aria-hidden="true" />
    <span>{label}</span>
  </button>;
}

export function WebElementPickerBanner({
  phase, onExit,
}: {
  phase: Extract<PickerPhase, 'picking' | 'confirm'>;
  onExit(): void;
}) {
  return <div className={styles.banner} role="region" aria-label="网页元素选择模式" data-testid="web-element-picker-banner">
    <span>{phase === 'confirm' ? PICKER_BANNER_CONFIRM_TEXT : PICKER_BANNER_PICKING_TEXT}</span>
    <button type="button" className={styles.bannerAction} onClick={onExit}>退出</button>
  </div>;
}

export function WebElementPickerNotice({ notice }: { notice: PickerNoticeState }) {
  return <p
    className={`${styles.notice} ${notice.tone === 'error' ? styles.noticeError : styles.noticeWarning}`}
    role={notice.tone === 'error' ? 'alert' : 'status'}
    data-testid="web-element-picker-notice"
  >
    {notice.message}
  </p>;
}

export function WebElementPickerReason({ reason }: { reason: string }) {
  return <p className={styles.reasonBar} role="status" data-testid="web-element-picker-reason">{reason}</p>;
}

function summaryExcerpt(text: string, max = 220): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  return normalized.length > max ? `${normalized.slice(0, max)}…` : normalized;
}

/** T-20261215-221 D5：优先可读 pageTitle，缺失时不把 about:srcdoc 等技术值露给用户。 */
function webElementPageLabel(candidate: WebElementAttachment): string {
  const title = candidate.pageTitle?.trim();
  if (title) return title;
  const url = candidate.pageUrl?.trim() || '';
  if (url && !/^about:/iu.test(url)) {
    return url.length > 80 ? `${url.slice(0, 80)}…` : url;
  }
  return '当前页面';
}

export function WebElementPickerDock({
  candidate,
  blocked,
  blockedReason,
  busy,
  overlay = false,
  dockRef,
  addButtonRef,
  onReselect,
  onCancel,
  onAdd,
}: {
  candidate: WebElementAttachment;
  blocked: boolean;
  blockedReason?: string;
  busy?: boolean;
  overlay?: boolean;
  dockRef: RefObject<HTMLDivElement | null>;
  addButtonRef: RefObject<HTMLButtonElement | null>;
  onReselect(): void;
  onCancel(): void;
  onAdd(): void;
}) {
  const name = candidate.accessibleName?.trim() || '（无可读名称）';
  const role = candidate.role?.trim() || '（无显式角色）';
  const selector = candidate.selector?.trim() || '（无选择器）';
  const pageTitle = webElementPageLabel(candidate);
  const frame = candidate.sourceFrameLabel?.trim() || '主页面';
  const size = candidate.rect
    ? `${Math.round(candidate.rect.width)}×${Math.round(candidate.rect.height)}`
    : '—';
  const textSummary = candidate.text?.trim() || '（无文本内容）';
  const htmlExcerpt = candidate.htmlExcerpt?.trim() || '';

  return <section
    ref={dockRef}
    className={overlay ? `${styles.dock} ${styles.dockOverlay}` : styles.dock}
    role="region"
    aria-label="确认网页元素"
    tabIndex={-1}
    data-testid="web-element-picker-dock"
    data-dock-placement={overlay ? 'viewport-overlay' : 'flow'}
  >
    <header className={styles.dockHeader}>
      <div>
        <h3 className={styles.dockTitle}>已选网页元素</h3>
        <p className={styles.dockSubtitle}>确认要加入对话的内容</p>
      </div>
      <button type="button" className={styles.dockClose} aria-label="取消选择网页元素" title="取消选择" onClick={onCancel}>
        <X size={14} aria-hidden="true" />
      </button>
    </header>

    <dl className={styles.fields}>
      <div><dt>标签</dt><dd>{candidate.tagName}</dd></div>
      <div><dt>名称</dt><dd className={styles.clampedValue} title={name}>{name}</dd></div>
      <div><dt>角色</dt><dd>{role}</dd></div>
      <div><dt>选择器</dt><dd className={`${styles.mono} ${styles.clampedValue}`} title={selector}>{selector}</dd></div>
      <div><dt>页面</dt><dd title={pageTitle}>{pageTitle}</dd></div>
      <div><dt>框架</dt><dd>{frame}</dd></div>
      <div><dt>尺寸</dt><dd>{size}</dd></div>
    </dl>

    <div className={styles.textSummary} tabIndex={0} role="group" aria-label="文本摘要"
      data-testid="web-element-text-summary">
      <span className={styles.summaryLabel}>文本摘要：</span>
      <span>{summaryExcerpt(textSummary)}</span>
    </div>

    <details className={styles.htmlDetails}>
      <summary>查看 HTML 摘要</summary>
      <pre className={styles.htmlContent} tabIndex={0} aria-label="HTML 摘要">{htmlExcerpt || '（无 HTML 摘要）'}</pre>
    </details>

    {blockedReason && <p className={styles.warning} role="alert">{blockedReason}</p>}

    <div className={styles.dockActions}>
      <div className={styles.dockActionsLeft}>
        <button type="button" className={styles.secondary} onClick={onReselect}>重新选择</button>
        <button type="button" className={styles.secondary} onClick={onCancel}>取消</button>
      </div>
      <div className={styles.dockActionsRight}>
        <button
          ref={addButtonRef}
          type="button"
          className={styles.primary}
          disabled={blocked || busy}
          aria-busy={busy || undefined}
          onClick={onAdd}
        >
          加入对话
        </button>
      </div>
    </div>
  </section>;
}

export function WebElementPickerLive({ live }: { live: { id: number; text: string } }) {
  return <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
    <span key={live.id}>{live.text}</span>
  </p>;
}
