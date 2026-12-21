import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { IconButton } from './IconButton';
import styles from './ui.module.css';

export interface ModalFocusEvent {
  preventDefault(): void;
  readonly defaultPrevented: boolean;
}

function createFocusEvent(): ModalFocusEvent {
  let prevented = false;
  return {
    preventDefault() { prevented = true; },
    get defaultPrevented() { return prevented; },
  };
}

interface ModalLayer {
  token: symbol;
  surface: HTMLElement | null;
  panel: HTMLElement | null;
  modal: boolean;
}

/** 所有打开中的 ModalBase；Esc/Tab 只由最上层处理（检查器 + 命令面板等嵌套）。 */
const modalLayers: ModalLayer[] = [];

interface SavedAttribute {
  present: boolean;
  value: string;
}

interface SavedBackground {
  inert: SavedAttribute;
  ariaHidden: SavedAttribute;
}

const NON_BACKGROUND_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'NOSCRIPT', 'BASE', 'TITLE']);
const savedBackground = new Map<HTMLElement, SavedBackground>();

function readAttribute(element: HTMLElement, name: string): SavedAttribute {
  return { present: element.hasAttribute(name), value: element.getAttribute(name) ?? '' };
}

function restoreAttribute(element: HTMLElement, name: string, saved: SavedAttribute) {
  if (saved.present) element.setAttribute(name, saved.value);
  else element.removeAttribute(name);
}

/** 收集当前模态表面之外的背景节点（逐层向上找兄弟节点），不把模态自身/祖先变 inert。 */
function collectBackgroundElements(surface: HTMLElement): Set<HTMLElement> {
  const targets = new Set<HTMLElement>();
  if (!surface.isConnected) return targets;
  let branch: Element = surface;
  let parent = branch.parentElement;
  while (parent) {
    for (const child of Array.from(parent.children)) {
      if (child === branch || !(child instanceof HTMLElement)) continue;
      if (NON_BACKGROUND_TAGS.has(child.tagName)) continue;
      targets.add(child);
    }
    if (parent === document.body) break;
    branch = parent;
    parent = parent.parentElement;
  }
  return targets;
}

/** 仅最上层 aria-modal 弹层生效；按当前栈重算并对新增/移除节点保留原始属性。 */
function syncModalBackground() {
  const top = [...modalLayers].reverse().find((layer) => layer.modal && layer.surface);
  const targets = top?.surface ? collectBackgroundElements(top.surface) : new Set<HTMLElement>();
  const appRoot = document.getElementById('root');
  if (top?.surface && appRoot && !appRoot.contains(top.surface) && !top.surface.contains(appRoot)) {
    targets.add(appRoot);
  }

  for (const [element, saved] of Array.from(savedBackground.entries())) {
    if (targets.has(element)) continue;
    restoreAttribute(element, 'inert', saved.inert);
    restoreAttribute(element, 'aria-hidden', saved.ariaHidden);
    savedBackground.delete(element);
  }

  for (const element of targets) {
    let saved = savedBackground.get(element);
    if (!saved) {
      saved = {
        inert: readAttribute(element, 'inert'),
        ariaHidden: readAttribute(element, 'aria-hidden'),
      };
      savedBackground.set(element, saved);
    }
    if (!element.hasAttribute('inert')) element.setAttribute('inert', '');
    const shouldAriaHide = appRoot
      ? element === appRoot || !element.contains(appRoot)
      : false;
    if (shouldAriaHide && element.getAttribute('aria-hidden') !== 'true') {
      element.setAttribute('aria-hidden', 'true');
    }
  }
}

interface ModalBaseProps {
  open: boolean;
  onClose(): void;
  title?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  kind: 'dialog' | 'sheet';
  size?: 'sm' | 'md' | 'lg';
  dismissible?: boolean;
  closeLabel: string;
  panelVariant?: 'bottom' | 'side';
  className?: string;
  /** 危险操作用“保留/取消”作为默认焦点；缺省仍聚焦首个可聚焦控件。 */
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** false 时用于 docked 检查器等停靠面板：不锁滚动、不限制 Tab、不输出 aria-modal。 */
  modal?: boolean;
  /** false 时原地渲染（docked 面板），缺省 portal 到 body。 */
  portal?: boolean;
  /** false 时不渲染遮罩层。 */
  overlay?: boolean;
  /** 自定义遮罩类（替换 ui.module.css 默认遮罩，保留调用方层级/样式）。 */
  overlayClassName?: string;
  /** 提升到移动会话抽屉（z65）等页面级浮层之上；仍走 portal/inert/焦点陷阱。 */
  elevated?: boolean;
  overlayTestId?: string;
  /** none 时只渲染面板壳，由调用方提供 header/body 与类名。 */
  chrome?: 'default' | 'none';
  ariaLabel?: string;
  labelledBy?: string;
  tone?: 'default' | 'danger';
  describedBy?: string;
  contentRef?: RefObject<HTMLDivElement | null>;
  /** previousFocus 已卸载/不可聚焦时（如触发按钮随背景面板关闭消失）使用的稳定回退焦点。 */
  fallbackFocusRef?: RefObject<HTMLElement | null>;
  onOpenAutoFocus?(event: ModalFocusEvent): void;
  onCloseAutoFocus?(event: ModalFocusEvent): void;
  onEscapeKeyDown?(event: KeyboardEvent): void;
}

const FOCUSABLE = [
  'a[href]:not([tabindex="-1"])',
  'area[href]:not([tabindex="-1"])',
  'button:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  'iframe:not([tabindex="-1"])',
  '[contenteditable]:not([contenteditable="false"]):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/** 过滤 hidden/inert/aria-hidden 祖先、display/visibility 隐藏与 tabindex<0 的元素。 */
function getFocusableElements(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((element) => {
    if (!element.isConnected) return false;
    if (element.tabIndex < 0) return false;
    if (element.matches(':disabled')) return false;
    if (element instanceof HTMLInputElement && element.type === 'hidden') return false;
    let node: HTMLElement | null = element;
    while (node && node !== panel.parentElement) {
      if (node.hidden || node.hasAttribute('inert') || node.getAttribute('aria-hidden') === 'true') return false;
      if (node instanceof HTMLInputElement && node.type === 'hidden') return false;
      const style = window.getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
      node = node.parentElement;
    }
    return true;
  });
}

function focusIfConnected(element: HTMLElement | null | undefined): boolean {
  if (!element || !element.isConnected || element === document.body) return false;
  if (element.hasAttribute('disabled') || element.getAttribute('aria-hidden') === 'true') return false;
  element.focus({ preventScroll: true });
  return document.activeElement === element;
}

/** 上层模态关闭后仍有下层模态：优先原焦点（若在下层内），否则下层首个可聚焦项或 dialog 自身（tabIndex=-1）。 */
function focusLowerModal(layer: ModalLayer, preferred: HTMLElement | null): boolean {
  const panel = layer.panel?.isConnected ? layer.panel : null;
  if (!panel || !layer.surface?.contains(panel)) return false;
  if (preferred && panel.contains(preferred) && focusIfConnected(preferred)) return true;
  const first = getFocusableElements(panel)[0];
  if (first && focusIfConnected(first)) return true;
  return focusIfConnected(panel);
}

/** Dialog/Sheet 共用：焦点进入与循环、Esc、遮罩关闭、关闭后焦点返回触发点。 */
export function ModalBase({
  open, onClose, title, description, children, footer, kind, size = 'md',
  dismissible = true, closeLabel, panelVariant, className, initialFocusRef,
  modal = true, portal = true, overlay = true, overlayClassName, elevated = false, overlayTestId,
  chrome = 'default', ariaLabel, labelledBy, describedBy, contentRef, tone = 'default',
  fallbackFocusRef, onOpenAutoFocus, onCloseAutoFocus, onEscapeKeyDown,
}: ModalBaseProps) {
  const autoId = useId();
  const titleId = `${autoId}-title`;
  const descriptionId = `${autoId}-description`;
  const panelRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const tokenRef = useRef<symbol | null>(null);
  const fallbackFocusRefLatest = useRef(fallbackFocusRef);
  fallbackFocusRefLatest.current = fallbackFocusRef;
  if (!tokenRef.current) tokenRef.current = Symbol('modal');
  // 保存最新回调/可关闭状态，避免调用方内联函数或 submitting/deleting 变化导致 effect 重跑并抢走输入焦点。
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const dismissibleRef = useRef(dismissible);
  dismissibleRef.current = dismissible;
  const onOpenAutoFocusRef = useRef(onOpenAutoFocus);
  onOpenAutoFocusRef.current = onOpenAutoFocus;
  const onCloseAutoFocusRef = useRef(onCloseAutoFocus);
  onCloseAutoFocusRef.current = onCloseAutoFocus;
  const onEscapeKeyDownRef = useRef(onEscapeKeyDown);
  onEscapeKeyDownRef.current = onEscapeKeyDown;

  useEffect(() => {
    if (!open) return;
    const token = tokenRef.current!;
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    const isModal = modal;
    const surface = overlay ? overlayRef.current : panel;
    const layer: ModalLayer = { token, surface, panel, modal: isModal };
    modalLayers.push(layer);
    if (isModal) syncModalBackground();
    const previousOverflow = document.body.style.overflow;
    if (isModal) document.body.style.overflow = 'hidden';

    const openEvent = createFocusEvent();
    onOpenAutoFocusRef.current?.(openEvent);
    if (!openEvent.defaultPrevented) {
      const first = initialFocusRef?.current
        ?? (panel ? getFocusableElements(panel)[0] : null)
        ?? panel;
      first?.focus({ preventScroll: true });
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      // 嵌套浮层只交给最上层处理；window capture 的本地浮层（chips/评论/菜单）已先行拦截。
      if (modalLayers[modalLayers.length - 1]?.token !== token) return;
      if (event.key === 'Escape') {
        if (event.isComposing) return;
        onEscapeKeyDownRef.current?.(event);
        if (event.defaultPrevented) return;
        // 顶层模态即使提交中不可关闭，也应吞掉 Esc，避免关闭下层抽屉/菜单。
        event.preventDefault();
        if (!dismissibleRef.current) return;
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !isModal || !panel) return;
      const focusable = getFocusableElements(panel);
      if (focusable.length === 0) { event.preventDefault(); panel.focus(); return; }
      const firstItem = focusable[0];
      const lastItem = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (!(active instanceof Node) || !panel.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? lastItem : firstItem).focus();
        return;
      }
      if (event.shiftKey && active === firstItem) { event.preventDefault(); lastItem.focus(); }
      else if (!event.shiftKey && active === lastItem) { event.preventDefault(); firstItem.focus(); }
    };

    // Radix DismissableLayer 在 document capture 处理 Escape，晚于 window capture 的本地层，
    // 早于 document bubble 的抽屉/菜单/工具详情逻辑；迁移后保持同一层次。
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      const index = modalLayers.findIndex((candidate) => candidate.token === token);
      if (index >= 0) modalLayers.splice(index, 1);
      if (isModal) syncModalBackground();
      if (isModal) document.body.style.overflow = previousOverflow;
      const closeEvent = createFocusEvent();
      onCloseAutoFocusRef.current?.(closeEvent);
      const lowerModal = [...modalLayers].reverse().find(
        (candidate) => candidate.modal && candidate.surface?.isConnected,
      );
      if (lowerModal) {
        const active = document.activeElement;
        const activeIsBody = active === null || active === document.body || active === document.documentElement;
        const activeInLower = active instanceof Node && Boolean(lowerModal.surface?.contains(active));
        // 上层关闭时若调用方显式把焦点移到了下层之外（如自定义 onCloseAutoFocus 目标），保留该目标；
        // 真实浏览器中 inert #root 内的触发点 focus 会失败并落回 body，此时必须接住并恢复到下层模态。
        if (activeIsBody) focusLowerModal(lowerModal, previousFocus.current);
        else if (!activeInLower) return;
        return;
      }
      if (closeEvent.defaultPrevented) return;
      // T-20261212-148 R2：调用方可能在关闭动画/同一帧内把焦点显式交给面板外的
      // 稳定控件（如 composer）。此时 passive cleanup 晚于该转移执行，若仍盲 focus
      // 触发点就会把焦点抢回（或抢到即将卸载的菜单项、body）。仅当焦点尚未离开
      // 面板且仍落在面板内/未指定（body/null）时才归还触发点；正常 Esc/取消不变。
      const active = document.activeElement;
      const focusLeftPanel = active instanceof HTMLElement
        && active !== document.body
        && !(panel?.contains(active) ?? false);
      if (focusLeftPanel) return;
      if (focusIfConnected(previousFocus.current)) return;
      focusIfConnected(fallbackFocusRefLatest.current?.current);
    };
  }, [initialFocusRef, modal, open, overlay]);

  if (!open) return null;

  const setPanelNode = (node: HTMLDivElement | null) => {
    panelRef.current = node;
    if (contentRef) contentRef.current = node;
  };

  const panelClass = chrome === 'none'
    ? className
    : `${kind === 'dialog' ? styles.dialog : styles.sheet} ${className ?? ''}`;

  const panel = <div ref={setPanelNode} role="dialog" aria-modal={modal ? 'true' : undefined} tabIndex={-1}
    className={panelClass} data-tone={tone === 'danger' ? 'danger' : undefined}
    data-kind={kind} data-size={kind === 'dialog' ? size : undefined} data-variant={panelVariant}
    aria-label={chrome === 'none' ? ariaLabel : undefined}
    aria-labelledby={chrome === 'none' ? labelledBy : titleId}
    aria-describedby={chrome === 'none' ? describedBy : (description ? descriptionId : undefined)}>
    {chrome === 'none' ? children : <>
      <div className={styles.dialogHeader}>
        <div>
          <h2 className={styles.dialogTitle} id={titleId}>{title}</h2>
          {description && <p className={styles.dialogDescription} id={descriptionId}>{description}</p>}
        </div>
        <IconButton label={closeLabel} size="sm" onClick={() => onCloseRef.current()} disabled={!dismissible}>
          <X size={17} aria-hidden="true" />
        </IconButton>
      </div>
      <div className={styles.dialogBody}>{children}</div>
      {footer && <div className={styles.dialogFooter}>{footer}</div>}
    </>}
  </div>;

  const surface = overlay
    ? <div ref={overlayRef} className={overlayClassName ?? styles.overlay} data-kind={kind} data-panel-variant={panelVariant}
      data-elevated={elevated ? 'true' : undefined}
      data-testid={overlayTestId}
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return;
        // 阻止浏览器 mousedown 默认把焦点挪到 body；否则关闭 cleanup 的焦点归还会被默认动作覆盖。
        event.preventDefault();
        if (dismissibleRef.current) onCloseRef.current();
      }}>
      {panel}
    </div>
    : panel;

  return portal ? createPortal(surface, document.body) : surface;
}
