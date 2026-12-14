import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { copyText } from '@/features/artifacts/clipboard';
import type { ConversationSelectionAddResult } from './conversationSelectionContext';
import styles from './MarkdownSelectionMenu.module.css';

interface MarkdownSelection {
  text: string;
  top: number;
  bottom: number;
  center: number;
}

export interface MarkdownSelectionMenuProps {
  rootRef: RefObject<HTMLElement | null>;
  /** 引用回调；返回拒绝原因时菜单保持打开并就地说明，不静默丢。 */
  onQuote: (text: string) => ConversationSelectionAddResult | void;
}

function inspectSelection(root: HTMLElement | null): MarkdownSelection | null {
  // Selection API 不可用（旧浏览器/无 DOM 环境）时隐藏菜单，不报错。
  if (!root || typeof window.getSelection !== 'function' || typeof document.createRange !== 'function') return null;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  const text = selection.toString().trim();
  if (!text) return null;
  let rect: DOMRect;
  try {
    rect = range.getBoundingClientRect();
  } catch {
    return null;
  }
  if (!rect || (!rect.width && !rect.height)) return null;
  return { text, top: rect.top, bottom: rect.bottom, center: rect.left + rect.width / 2 };
}

/**
 * T-20261214-181：助手 Markdown 选段菜单（复制 / 引用到输入框）。
 *
 * - 选区落在 rootRef 内且非空时出现；外部点击、滚动、Esc、选区清空关闭；
 * - 菜单按钮是原生 button，可 Tab 到达；菜单自身不抢选区；
 * - 只消费 Selection API，不劫持普通点击/链接。
 */
export function MarkdownSelectionMenu({ rootRef, onQuote }: MarkdownSelectionMenuProps) {
  const [selection, setSelection] = useState<MarkdownSelection>();
  const [notice, setNotice] = useState<string>();
  const [copied, setCopied] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const selectionRef = useRef<MarkdownSelection | undefined>(undefined);
  selectionRef.current = selection;
  // 菜单打开前的焦点元素：Esc 关闭时归还，避免焦点留在已卸载的菜单按钮上。
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);

  const inspect = useCallback(() => inspectSelection(rootRef.current), [rootRef]);

  useEffect(() => {
    const update = () => {
      const next = inspect();
      if (!next) {
        wasOpenRef.current = false;
        setSelection(undefined);
        setNotice(undefined);
        setCopied(false);
        return;
      }
      // 只在菜单从关闭变为打开时记录原焦点；菜单打开期间重新划选不覆盖它。
      if (!wasOpenRef.current) {
        wasOpenRef.current = true;
        previousFocusRef.current = document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      }
      // 同一段选区重复 selectionchange（例如点击菜单后浏览器补发）不重置“已复制/拒绝原因”。
      if (selectionRef.current?.text === next.text) {
        setSelection(next);
        return;
      }
      setSelection(next);
      setNotice(undefined);
      setCopied(false);
    };
    const close = () => {
      wasOpenRef.current = false;
      setSelection(undefined);
      setNotice(undefined);
      setCopied(false);
    };
    const onOutside = (event: Event) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      close();
    };
    document.addEventListener('selectionchange', update);
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('mousedown', onOutside, true);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('selectionchange', update);
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('mousedown', onOutside, true);
      window.removeEventListener('scroll', close, true);
    };
  }, [inspect]);

  // 仅在菜单打开期间捕获键盘：Tab 收进菜单并在按钮间循环，Esc 关闭并归还焦点；其它键放行。
  useEffect(() => {
    if (!selection) return;
    const menu = menuRef.current;
    if (!menu) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        const focusInsideMenu = menu.contains(document.activeElement);
        wasOpenRef.current = false;
        setSelection(undefined);
        setNotice(undefined);
        setCopied(false);
        const previous = previousFocusRef.current;
        if (focusInsideMenu) {
          // T-20261214-186 O1：打开前焦点仍是真实元素时归还；若它已卸载/仍是 BODY，
          // 退回 composer，避免焦点落在已卸载按钮后掉到文档起点。
          if (previous?.isConnected && previous !== document.body) previous.focus();
          else document.getElementById('task-input')?.focus({ preventScroll: true });
        }
        return;
      }
      if (event.key !== 'Tab') return;
      // 菜单 portal 在 body 末尾，原生 Tab 会先经过输入框并折叠选区；显式接管以保持选区与菜单。
      const buttons = Array.from(menu.querySelectorAll<HTMLButtonElement>('button'));
      if (buttons.length === 0) return;
      event.preventDefault();
      const active = document.activeElement;
      const index = active instanceof HTMLButtonElement ? buttons.indexOf(active) : -1;
      if (index === -1) {
        (event.shiftKey ? buttons[buttons.length - 1] : buttons[0]).focus();
        return;
      }
      const nextIndex = event.shiftKey
        ? (index - 1 + buttons.length) % buttons.length
        : (index + 1) % buttons.length;
      buttons[nextIndex].focus();
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [selection]);

  // 菜单宽度依赖内容；首帧测量后再 clamp 到视口，避免 390 横向溢出。
  useLayoutEffect(() => {
    if (!selection) return;
    const menu = menuRef.current;
    if (!menu) return;
    const position = () => {
      const rect = menu.getBoundingClientRect();
      const width = rect.width || 200;
      const height = rect.height || 40;
      menu.style.left = `${Math.max(12, Math.min(window.innerWidth - width - 12, selection.center - width / 2))}px`;
      const preferredTop = selection.top - height - 8 >= 12 ? selection.top - height - 8 : selection.bottom + 8;
      menu.style.top = `${Math.max(12, Math.min(window.innerHeight - height - 12, preferredTop))}px`;
    };
    position();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(position);
    observer.observe(menu);
    return () => observer.disconnect();
  }, [selection]);

  if (!selection) return null;

  const close = () => {
    wasOpenRef.current = false;
    setSelection(undefined);
    setNotice(undefined);
    setCopied(false);
  };

  // 焦点移出菜单（relatedTarget 不在菜单内）时关闭；点击菜单外仍由 document 监听处理。
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget as Node | null;
    if (next && menuRef.current?.contains(next)) return;
    close();
  };

  const copy = async () => {
    const ok = await copyText(selection.text);
    setCopied(ok);
    setNotice(ok ? undefined : '复制失败，请检查浏览器权限。');
  };

  // T-20261214-186 O1：菜单卸载前把焦点交还 composer；打开前焦点可用时作为兜底。
  // 先清空文档选区，避免聚焦触发的 selectionchange 让菜单按旧选区重新打开。
  const focusAfterClose = () => {
    window.getSelection?.()?.removeAllRanges();
    const composer = document.getElementById('task-input');
    const previous = previousFocusRef.current;
    const fallback = previous?.isConnected && previous !== document.body ? previous : undefined;
    (composer ?? fallback)?.focus({ preventScroll: true });
  };

  const quote = () => {
    const result = onQuote(selection.text);
    if (result && !result.ok) {
      setNotice(result.message ?? '无法引用这段内容。');
      return;
    }
    if (result?.duplicate) {
      setNotice('已引用过这段内容。');
      return;
    }
    close();
    focusAfterClose();
  };

  return createPortal(<div ref={menuRef} className={styles.menu} role="toolbar" aria-label="选中文本操作"
    data-markdown-selection-menu="true"
    onBlur={onBlur}
    onMouseDown={(event) => event.preventDefault()}
    onPointerDown={(event) => event.preventDefault()}>
    <button type="button" className={styles.action} onClick={() => { void copy(); }}>
      {copied ? '已复制' : '复制'}
    </button>
    <button type="button" className={styles.action} onClick={quote}>引用到输入框</button>
    {notice && <span className={styles.notice} role="status">{notice}</span>}
  </div>, document.body);
}
