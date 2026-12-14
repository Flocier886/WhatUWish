import { X } from 'lucide-react';
import {
  useCallback, useEffect, useLayoutEffect, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import type { ArtifactBrowserItem } from './artifactBrowserModel';
import { browserItemTabKey } from './artifactTabs';
import styles from './OpenArtifactSwitcher.module.css';

export interface OpenArtifactSwitcherProps {
  open: boolean;
  triggerRef: RefObject<HTMLElement | null>;
  tabs: ArtifactBrowserItem[];
  activeKey?: string;
  draftKeys?: ReadonlySet<string>;
  onClose(): void;
  onActivate(item: ArtifactBrowserItem): void;
  onCloseTab(item: ArtifactBrowserItem): void;
  onCloseOthers(): void;
  onCloseAll(): void;
}

function useCompactSwitcher(): boolean {
  const [compact, setCompact] = useState(() => typeof window !== 'undefined'
    && Boolean(window.matchMedia?.('(max-width: 640px)').matches));
  useEffect(() => {
    if (!window.matchMedia) return;
    const query = window.matchMedia('(max-width: 640px)');
    const update = () => setCompact(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return compact;
}

/**
 * T-20261214-211 FAIL-5：390 宿主检查器是 Radix Dialog.Content（`.wb-inspector-panel`，z-index 70）。
 * compact sheet 若 portal 到 body，会被宿主 scrim/panel 遮挡且落在 FocusScope 之外被弹回。
 * 从触发按钮向上找宿主 dialog 作为 portal 容器，找不到时回退 body。
 */
function findHostDialog(node: HTMLElement | null): HTMLElement | null {
  if (!node) return null;
  return node.closest<HTMLElement>('[role="dialog"], .wb-inspector-panel');
}

function sheetFocusables(panel: HTMLElement | null): HTMLElement[] {
  if (!panel) return [];
  return [...panel.querySelectorAll<HTMLElement>(
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )].filter((element) => element.tabIndex >= 0);
}

/**
 * T-20261214-192 B：已打开产物切换器。
 * 桌面为右对齐浮层；≤640 为带 scrim 的底部 sheet。行内主按钮与关闭按钮是兄弟，
 * 不使用 button 套 button；当前行用 aria-current 表达。
 */
export function OpenArtifactSwitcher({
  open, triggerRef, tabs, activeKey, draftKeys, onClose, onActivate, onCloseTab, onCloseOthers, onCloseAll,
}: OpenArtifactSwitcherProps) {
  const compact = useCompactSwitcher();
  const panelRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const restoreFocusRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [position, setPosition] = useState<{ top: number; right: number }>();
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

  // compact sheet 挂到宿主 Dialog.Content 内以留在 Radix FocusScope 子树中；桌面浮层仍挂 body。
  useLayoutEffect(() => {
    if (!open || typeof document === 'undefined') {
      setPortalTarget(null);
      return;
    }
    setPortalTarget(compact ? findHostDialog(triggerRef.current) ?? document.body : document.body);
  }, [compact, open, triggerRef]);

  const focusRow = useCallback((key?: string) => {
    if (!key) return;
    rowRefs.current.get(key)?.focus({ preventScroll: true });
  }, []);

  // 打开时定位：桌面浮层锚定触发按钮，底部 sheet 不依赖坐标。
  useLayoutEffect(() => {
    if (!open || compact) { setPosition(undefined); return; }
    const update = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      setPosition({
        top: Math.min(window.innerHeight - 80, rect.bottom + 4),
        right: Math.max(8, window.innerWidth - rect.right),
      });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [compact, open, triggerRef]);

  // 打开后焦点进入当前行；关闭后归还触发按钮。
  useEffect(() => {
    if (!open || !portalTarget) return;
    const current = tabs.find((item) => browserItemTabKey(item) === activeKey);
    const key = (current ? browserItemTabKey(current) : tabs[0] ? browserItemTabKey(tabs[0]) : undefined);
    const frame = window.requestAnimationFrame(() => focusRow(key));
    return () => window.cancelAnimationFrame(frame);
  }, [activeKey, focusRow, open, portalTarget, tabs]);

  useEffect(() => {
    if (open) return;
    if (!restoreFocusRef.current) return;
    restoreFocusRef.current = false;
    const focusTrigger = () => triggerRef.current?.focus({ preventScroll: true });
    focusTrigger();
    // 卸载焦点所在行会触发宿主 FocusScope 的 childList mutation 兜底；下一帧再确认一次。
    const frame = window.requestAnimationFrame(focusTrigger);
    return () => window.cancelAnimationFrame(frame);
  }, [open, triggerRef]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const confirmOpen = typeof document !== 'undefined'
        && Boolean(document.querySelector('[data-artifact-close-confirm]'));
      if (confirmOpen) return;
      event.preventDefault();
      event.stopPropagation();
      restoreFocusRef.current = true;
      onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open]);

  useEffect(() => {
    if (!open || compact) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (triggerRef.current?.contains(target)) return;
      if (document.querySelector('[data-artifact-close-confirm]')) return;
      restoreFocusRef.current = true;
      onCloseRef.current();
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [compact, open, triggerRef]);

  // 打开集合变化后：空集合关闭切换器；当前行被移除时把焦点交给活动/相邻行。
  useEffect(() => {
    if (!open || !portalTarget) return;
    if (tabs.length === 0) { restoreFocusRef.current = true; onCloseRef.current(); return; }
    if (document.querySelector('[data-artifact-close-confirm]')) return;
    const current = tabs.find((item) => browserItemTabKey(item) === activeKey);
    focusRow(browserItemTabKey(current ?? tabs[0]));
  }, [activeKey, focusRow, open, portalTarget, tabs]);

  if (!open || typeof document === 'undefined' || !portalTarget) return null;

  const handlePanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!compact || event.key !== 'Tab') return;
    const panel = panelRef.current;
    const focusables = sheetFocusables(panel);
    if (!panel || focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (!panel.contains(active)) {
      event.preventDefault();
      first.focus();
      return;
    }
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const panel = <div
    className={compact ? styles.compactRoot : styles.popoverRoot}
    data-artifact-switcher={compact ? 'sheet' : 'popover'}
  >
    {compact && <div className={styles.scrim} aria-hidden="true"
      onMouseDown={(event) => { if (event.target === event.currentTarget) { restoreFocusRef.current = true; onClose(); } }} />}
    <div
      ref={panelRef}
      id="open-artifact-switcher"
      className={styles.panel}
      role="dialog"
      aria-modal={compact ? 'true' : 'false'}
      aria-labelledby="open-artifact-switcher-title"
      data-artifact-switcher-panel
      style={compact ? undefined : position}
      onKeyDown={handlePanelKeyDown}
    >
      <header className={styles.header}>
        <div>
          <strong id="open-artifact-switcher-title">已打开的产物</strong>
          <small>已打开 {tabs.length}</small>
        </div>
        <button type="button" className={styles.closeButton}
          aria-label="关闭打开列表" title="关闭打开列表"
          onClick={() => { restoreFocusRef.current = true; onClose(); }}><X size={16} /></button>
      </header>
      <ul className={styles.list} role="list">
        {tabs.map((item) => {
          const key = browserItemTabKey(item);
          const current = key === activeKey;
          const draft = draftKeys?.has(key) === true;
          const Icon = item.presentation.icon;
          const meta = [item.presentation.label, item.view.primary ? '主产物' : ''].filter(Boolean).join(' · ');
          // T-20261214-201 FAIL-3：可访问名称直接由可见内容（名称 + 类型/主产物）计算，
          // 不再用只含名称的 aria-label（WCAG 2.5.3 label-in-name 不匹配）；当前/草稿状态用 sr-only 文本补充。
          return <li key={key} role="listitem" className={styles.row} data-current={current ? 'true' : undefined}>
            <button
              ref={(node) => { if (node) rowRefs.current.set(key, node); else rowRefs.current.delete(key); }}
              type="button"
              className={styles.rowMain}
              aria-current={current ? 'true' : undefined}
              title={`${item.view.name}${meta ? ` · ${meta}` : ''}`}
              onClick={() => onActivate(item)}
              onAuxClick={(event) => {
                if (event.button !== 1) return;
                event.preventDefault();
                onCloseTab(item);
              }}
            >
              <span className={styles.icon} data-tone={item.presentation.tone} aria-hidden="true"><Icon size={16} /></span>
              <span className={styles.copy}>
                <strong>{item.view.name}</strong>
                <small>{meta}</small>
              </span>
              {current && <span className="sr-only">，当前查看</span>}
              {draft && <>
                <span className={styles.draftDot} aria-hidden="true" />
                <span className="sr-only">，有未提交的草稿</span>
              </>}
            </button>
            <button type="button" className={styles.rowClose}
              aria-label={`关闭 ${item.view.name}`} title={`关闭 ${item.view.name}`}
              onClick={() => onCloseTab(item)}><X size={14} /></button>
          </li>;
        })}
      </ul>
      <footer className={styles.footer}>
        <button type="button" onClick={onCloseOthers} disabled={tabs.length <= 1}>关闭其他标签</button>
        <button type="button" onClick={onCloseAll}>关闭全部标签</button>
      </footer>
    </div>
  </div>;

  return createPortal(panel, portalTarget);
}
