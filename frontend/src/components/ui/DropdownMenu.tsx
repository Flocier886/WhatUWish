import {
  createContext, forwardRef, useCallback, useContext, useEffect, useId, useRef,
  type ButtonHTMLAttributes, type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import styles from './ui.module.css';

export interface DropdownMenuTriggerProps {
  ref: (node: HTMLButtonElement | null) => void;
  'aria-haspopup': 'menu';
  'aria-expanded': boolean;
  'aria-controls': string | undefined;
  onClick(event: ReactMouseEvent<HTMLButtonElement>): void;
  onKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>): void;
}

export interface DropdownMenuProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  /** render prop 接收触发器必需语义/handlers；调用方决定用 Button/IconButton。 */
  trigger(props: DropdownMenuTriggerProps): ReactNode;
  /** 菜单可访问名称（role="menu" 的 aria-label）。 */
  label: string;
  children: ReactNode;
  className?: string;
  /** 缺省 portal 到 body；需要跟随父级定位的手写浮层设为 false。 */
  portal?: boolean;
  /** 打开后是否自动聚焦首个菜单项；缺省 true。 */
  autoFocus?: boolean;
  /** 可选外部 trigger ref（如需要在业务回调中显式归还焦点）。 */
  triggerRef?: RefObject<HTMLButtonElement | null>;
  /** 菜单项定位选择器；缺省 role=menuitem 且未禁用。 */
  itemSelector?: string;
  /** 菜单项 tabIndex；缺省 -1（箭头键漫游，Tab 关闭）。 */
  itemTabIndex?: number;
  /** Tab 时是否关闭菜单；缺省 true（旧 MoreMenu 语义）。 */
  closeOnTab?: boolean;
  /** 复杂工具面板：外层定位/样式类名，内层仍保持 role=menu 只含合法菜单子项。 */
  panelClassName?: string;
  /** 复杂工具面板：与 role=menu 并列在同层面板内的原生控件；仍参与方向键漫游。 */
  panelExtras?: ReactNode;
}

interface DropdownMenuContextValue {
  close(returnFocus: boolean): void;
  itemTabIndex: number;
}

const DropdownMenuContext = createContext<DropdownMenuContextValue | null>(null);

const DEFAULT_ITEM_SELECTOR = '[role="menuitem"]:not([disabled]):not([aria-disabled="true"])';
const PAGE_FOCUSABLE = 'a[href], area[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), '
  + 'textarea:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])';
const PAGE_LANDING_TIMEOUT = 2000;
let stopPendingPageLanding: (() => void) | null = null;

function isElementAvailable(element: HTMLElement | null | undefined): element is HTMLElement {
  if (!element || !element.isConnected) return false;
  if (element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true') return false;
  let node: HTMLElement | null = element;
  while (node) {
    if (node.hidden || node.hasAttribute('inert') || node.getAttribute('aria-hidden') === 'true') return false;
    const style = window.getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
    node = node.parentElement;
  }
  return true;
}

function focusElement(element: HTMLElement | null | undefined): boolean {
  if (!isElementAvailable(element)) return false;
  if (element.tabIndex < 0 && !element.hasAttribute('tabindex')) element.setAttribute('tabindex', '-1');
  element.focus({ preventScroll: true });
  return document.activeElement === element;
}

/** 路由导航后原触发器已卸载时的目标页落点：主标题 h1（tabIndex=-1），否则 main 或其主要可聚焦控件。 */
function focusPageLanding(): boolean {
  const main = document.querySelector<HTMLElement>('main, [role="main"]');
  const heading = main?.querySelector<HTMLElement>('h1') ?? document.querySelector<HTMLElement>('h1');
  if (focusElement(heading)) return true;
  const loadingRoute = Boolean(main && (main.getAttribute('role') === 'status' || main.getAttribute('aria-busy') === 'true'));
  if (loadingRoute) return false;
  if (focusElement(main)) return true;
  if (!main) return false;
  const first = Array.from(main.querySelectorAll<HTMLElement>(PAGE_FOCUSABLE)).find(isElementAvailable);
  return focusElement(first);
}

function clearPageLandingWatch() {
  stopPendingPageLanding?.();
  stopPendingPageLanding = null;
}

/**
 * 菜单关闭后的落焦观察：
 * - trigger 在 Suspense/路由过渡期间可能仍连接且获焦：保持现状，不抢焦（同页选择/持久导航）。
 * - trigger 随后因旧页面卸载而断开且焦点落空：聚焦目标页 h1/main；若仍是 loading main 则继续观察
 *   DOM，直到目标标题/main 挂载。用户已转向其他有效焦点元素时停止，避免抢焦。
 */
function watchPageLanding(trigger: HTMLButtonElement | null) {
  clearPageLandingWatch();
  let observer: MutationObserver | null = null;
  let timeout = 0;
  let finished = false;

  function finish() {
    if (finished) return;
    finished = true;
    observer?.disconnect();
    document.removeEventListener('focusin', onFocusIn, true);
    window.clearTimeout(timeout);
    if (stopPendingPageLanding === finish) stopPendingPageLanding = null;
  }

  function onFocusIn(event: FocusEvent) {
    if (finished) return;
    if (event.target === trigger) return;
    finish();
  }

  function attempt() {
    if (finished) return;
    const active = document.activeElement;
    const activeIsValid = active instanceof HTMLElement
      && active !== document.body && active !== document.documentElement && active.isConnected;
    if (trigger?.isConnected) {
      if (active === trigger) return;
      if (activeIsValid) {
        finish();
        return;
      }
      if (focusElement(trigger)) return;
    } else if (activeIsValid) {
      finish();
      return;
    }
    if (focusPageLanding()) {
      finish();
      return;
    }
    // 目标页若仍是 loading <main role=status aria-busy>，继续等 h1/main；页面已完全消失则停止，
    // 避免应用卸载后观察器误抢后续页面的焦点。
    if (!document.querySelector('main, [role="main"], h1')) finish();
  }

  observer = new MutationObserver(attempt);
  observer.observe(document.body, { childList: true, subtree: true });
  document.addEventListener('focusin', onFocusIn, true);
  stopPendingPageLanding = finish;
  timeout = window.setTimeout(finish, PAGE_LANDING_TIMEOUT);
  attempt();
}

/**
 * 关闭菜单后归还焦点：先同步聚焦仍连接可见的 trigger（Esc、同页选择与持久导航均保持此行为），
 * 同时安装观察器覆盖旧 UI 在 Suspense 期间保留、随后卸载的时序；若触发器已不可聚焦则直接落焦
 * 目标页主内容（其未挂载时继续观察），避免键盘用户丢失位置。
 */
function returnFocusToTriggerOrPage(trigger: HTMLButtonElement | null) {
  clearPageLandingWatch();
  if (focusElement(trigger)) {
    watchPageLanding(trigger);
    return;
  }
  if (!focusPageLanding()) watchPageLanding(trigger);
}

/** 通用下拉菜单：menu/menuitem 语义、方向键/Home/End、Esc、外点关闭、关闭焦点回触发点。 */
export function DropdownMenu({
  open, onOpenChange, trigger, label, children, className, portal = true,
  autoFocus = true, triggerRef, itemSelector = DEFAULT_ITEM_SELECTOR,
  itemTabIndex = -1, closeOnTab = true, panelClassName, panelExtras,
}: DropdownMenuProps) {
  const menuId = useId();
  const triggerNodeRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const pendingFocusRef = useRef<'first' | 'last' | null>(null);
  const outsideRestoreTimerRef = useRef<number | null>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  useEffect(() => () => {
    if (outsideRestoreTimerRef.current !== null) window.clearTimeout(outsideRestoreTimerRef.current);
  }, []);

  const setTriggerNode = useCallback((node: HTMLButtonElement | null) => {
    triggerNodeRef.current = node;
    if (triggerRef) triggerRef.current = node;
  }, [triggerRef]);

  const getItems = useCallback(() => {
    const root = panelRef.current ?? menuRef.current;
    if (!root) return [];
    return Array.from(root.querySelectorAll<HTMLElement>(itemSelector)).filter((item) =>
      !item.hasAttribute('disabled') && item.getAttribute('aria-disabled') !== 'true');
  }, [itemSelector]);

  const focusEdge = useCallback((edge: 'first' | 'last') => {
    const items = getItems();
    if (items.length === 0) return;
    (edge === 'first' ? items[0] : items[items.length - 1]).focus({ preventScroll: true });
  }, [getItems]);

  const close = useCallback((returnFocus: boolean) => {
    onOpenChangeRef.current(false);
    if (returnFocus) returnFocusToTriggerOrPage(triggerNodeRef.current);
  }, []);

  useEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    if (!menu) return;
    const panel = panelRef.current ?? menu;
    const pending = pendingFocusRef.current;
    pendingFocusRef.current = null;
    if (pending === 'last') focusEdge('last');
    else if (pending === 'first' || autoFocus) focusEdge('first');

    const onPointerDown = (event: MouseEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      if (!target) return;
      if (panel.contains(target) || (triggerNodeRef.current?.contains(target) ?? false)) return;
      const triggerNode = triggerNodeRef.current;
      const targetElement = target instanceof Element ? target : target.parentElement;
      const interactiveTarget = targetElement?.closest(
        'a[href], area[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), '
        + 'textarea:not([disabled]), summary, [contenteditable="true"], [tabindex]:not([tabindex="-1"])',
      );
      onOpenChangeRef.current(false);
      // 外点落在另一可交互目标时不抢焦点；若浏览器默认把焦点丢回 body，再回 trigger。
      if (interactiveTarget || !triggerNode) return;
      if (outsideRestoreTimerRef.current !== null) window.clearTimeout(outsideRestoreTimerRef.current);
      outsideRestoreTimerRef.current = window.setTimeout(() => {
        outsideRestoreTimerRef.current = null;
        const active = document.activeElement;
        if ((active === document.body || active === null) && triggerNode.isConnected) {
          triggerNode.focus({ preventScroll: true });
        }
      }, 0);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      const active = document.activeElement;
      const target = event.target instanceof Node ? event.target : null;
      const triggerNode = triggerNodeRef.current;
      const ownsFocus = Boolean(
        (active instanceof Node && panel.contains(active))
          || (target && panel.contains(target))
          || (triggerNode && ((active instanceof Node && triggerNode.contains(active))
            || (target && triggerNode.contains(target)))),
      );
      // 其他顶层浮层（对话框/账号菜单/非 DropdownMenu 菜单）拥有焦点时交给它们。
      if (!ownsFocus && document.querySelector(
        '[role="dialog"], [role="listbox"], .wb-menu[role="menu"]:not([data-dropdown-menu]), [role="menu"]:not([data-dropdown-menu])',
      )) return;
      // window capture 先于宿主 Dialog/抽屉的 document capture/bubble，只关菜单不关下层。
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      close(true);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onEscape, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onEscape, true);
    };
  }, [autoFocus, close, focusEdge, open]);

  const onTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const edge = event.key === 'ArrowDown' ? 'first' : 'last';
    if (open) focusEdge(edge);
    else {
      pendingFocusRef.current = edge;
      onOpenChangeRef.current(true);
    }
  };

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); close(true); return; }
    if (event.key === 'Tab') {
      if (closeOnTab) close(false);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const items = getItems();
      if (items.length === 0) return;
      const current = items.indexOf(document.activeElement as HTMLElement);
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const next = current < 0
        ? (event.key === 'ArrowDown' ? 0 : items.length - 1)
        : (current + delta + items.length) % items.length;
      items[next]?.focus({ preventScroll: true });
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      focusEdge(event.key === 'Home' ? 'first' : 'last');
    }
  };

  const triggerProps: DropdownMenuTriggerProps = {
    ref: setTriggerNode,
    'aria-haspopup': 'menu',
    'aria-expanded': open,
    'aria-controls': open ? menuId : undefined,
    onClick: () => onOpenChangeRef.current(!open),
    onKeyDown: onTriggerKeyDown,
  };

  const hasPanelExtras = panelExtras != null;
  const menu = <div ref={menuRef} id={menuId} role="menu" aria-label={label} className={className}
    data-dropdown-menu="true" onKeyDown={hasPanelExtras ? undefined : onMenuKeyDown}>
    <DropdownMenuContext.Provider value={{ close, itemTabIndex }}>
      {children}
    </DropdownMenuContext.Provider>
  </div>;
  const surface = hasPanelExtras
    ? <div ref={panelRef} className={panelClassName} data-dropdown-panel="true" onKeyDown={onMenuKeyDown}>
      {menu}{panelExtras}
    </div>
    : menu;

  return <>
    {trigger(triggerProps)}
    {open && (portal ? createPortal(surface, document.body) : surface)}
  </>;
}

export interface DropdownMenuItemProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'disabled' | 'onSelect' | 'tabIndex'> {
  selected?: boolean;
  disabled?: boolean;
  /** 禁用原因：写入 title，并向读屏/用户可见展示。 */
  disabledReason?: string;
  onSelect?(): void;
  tabIndex?: number;
  closeOnSelect?: boolean;
}

/** 菜单项：role=menuitem；禁用项不可聚焦/触发，选中项输出 aria-current。 */
export const DropdownMenuItem = forwardRef<HTMLButtonElement, DropdownMenuItemProps>(function DropdownMenuItem({
  selected = false, disabled = false, disabledReason, onSelect, tabIndex, closeOnSelect = true,
  className, children, title, onClick, type = 'button', ...rest
}, ref) {
  const context = useContext(DropdownMenuContext);
  if (!context) throw new Error('DropdownMenuItem 必须在 DropdownMenu 内使用');
  const handleClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    onClick?.(event);
    if (disabled || event.defaultPrevented) return;
    onSelect?.();
    if (closeOnSelect) context.close(true);
  };
  return <button {...rest} ref={ref} type={type} role="menuitem"
    tabIndex={disabled ? -1 : (tabIndex ?? context.itemTabIndex)}
    disabled={disabled}
    aria-disabled={disabled || undefined}
    aria-current={selected ? 'true' : undefined}
    data-selected={selected ? 'true' : undefined}
    title={title ?? (disabled ? disabledReason : undefined)}
    className={className}
    onClick={handleClick}>
    {children}
    {disabled && disabledReason && <span className={styles.menuReason}>{disabledReason}</span>}
  </button>;
});
