import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject,
} from 'react';
import { InlineNotice, type NoticeTone } from './InlineNotice';
import styles from './ui.module.css';

export interface ToastProps {
  tone?: NoticeTone;
  title?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  onDismiss?(): void;
  dismissLabel?: string;
}

/** Toast 卡片：不抢焦点；错误用 alert 播报，成功/信息用 status。 */
export function Toast({ tone = 'info', title, children, actions, onDismiss, dismissLabel = '关闭通知' }: ToastProps) {
  return <div className={styles.toast}>
    <InlineNotice tone={tone} title={title} actions={actions} onDismiss={onDismiss} dismissLabel={dismissLabel}>
      {children}
    </InlineNotice>
  </div>;
}

/** Toast 容器：底部居中，最多同时展示少量消息；不进入 Tab 顺序。 */
export function ToastRegion({ children, regionRef }: { children: ReactNode; regionRef?: RefObject<HTMLDivElement | null> }) {
  return <div ref={regionRef} className={styles.toastRegion} aria-live="polite" aria-atomic="false">{children}</div>;
}

export interface ToastInput {
  tone?: NoticeTone;
  title?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  dismissLabel?: string;
  /** 自动消失毫秒数；<=0 表示手动关闭。默认沿用 Provider 的 defaultDuration。 */
  duration?: number;
}

export interface ToastContextValue {
  notify(toast: ToastInput): void;
  dismiss(): void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

/** 全局反馈层：单 region、同一时刻一条、4 tone，默认 4200ms 自动消失，出现与消失都不抢焦点。 */
export function ToastProvider({ children, defaultDuration = 4200 }: { children: ReactNode; defaultDuration?: number }) {
  const [current, setCurrent] = useState<(ToastInput & { id: number })>();
  const nextId = useRef(0);
  const regionRef = useRef<HTMLDivElement>(null);
  // C5：手动关闭 toast 时把焦点还给触发/原控件，避免关闭按钮卸载后落到 BODY；自动消失不动焦点。
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const dismiss = useCallback(() => {
    const active = document.activeElement;
    const region = regionRef.current;
    const fromToast = active === null || active === document.body || active === document.documentElement
      || (active instanceof Node && Boolean(region?.contains(active)));
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    if (fromToast && target && target.isConnected && !target.hasAttribute('disabled')
      && target.getAttribute('aria-hidden') !== 'true') {
      target.focus({ preventScroll: true });
    }
    setCurrent(undefined);
  }, []);
  const notify = useCallback((toast: ToastInput) => {
    const active = document.activeElement;
    const region = regionRef.current;
    if (active instanceof HTMLElement && active !== document.body && active !== document.documentElement
      && !(region?.contains(active) ?? false)) {
      returnFocusRef.current = active;
    } else if (!(active instanceof Node && (region?.contains(active) ?? false))) {
      returnFocusRef.current = null;
    }
    nextId.current += 1;
    setCurrent({ ...toast, id: nextId.current });
  }, []);
  const value = useMemo(() => ({ notify, dismiss }), [notify, dismiss]);

  useEffect(() => {
    if (!current) return;
    const duration = current.duration ?? defaultDuration;
    if (duration <= 0) return;
    const timer = window.setTimeout(() => {
      setCurrent((value) => {
        if (value?.id !== current.id) return value;
        returnFocusRef.current = null;
        return undefined;
      });
    }, duration);
    return () => window.clearTimeout(timer);
  }, [current, defaultDuration]);

  return <ToastContext.Provider value={value}>
    {children}
    <ToastRegion regionRef={regionRef}>
      {current && <Toast key={current.id} tone={current.tone} title={current.title}
        actions={current.actions} onDismiss={dismiss} dismissLabel={current.dismissLabel}>
        {current.children}
      </Toast>}
    </ToastRegion>
  </ToastContext.Provider>;
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast 必须在 ToastProvider 内使用');
  return context;
}
