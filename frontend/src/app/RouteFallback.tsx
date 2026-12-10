import { Component, Suspense, lazy, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';

export type PageLoader<P extends object> = () => Promise<{ default: ComponentType<P> }>;

/** 路由 chunk 加载中的可访问边界；不阻塞工作台 Provider 与侧栏。 */
export function RouteLoadingFallback() {
  return <main className="wb-route-state" role="status" aria-live="polite" aria-busy="true">
    <span className="auth-loading">
      <LoaderCircle size={18} className="spin" aria-hidden="true" />正在打开…
    </span>
  </main>;
}

/** 路由 chunk 失败态：说明原因并提供可键盘聚焦的重试入口。 */
export function RouteErrorFallback({ onRetry }: { onRetry: () => void }) {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const retryRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    retryRef.current?.focus();
  }, []);

  return <main className="wb-route-state" role="alert">
    <h1>{offline ? '网络不可用，请检查连接' : '页面加载失败，请重试'}</h1>
    <p>{offline
      ? '网络恢复后重试即可继续。'
      : '页面代码没有加载成功，可能是网络中断或版本已更新。'}</p>
    <div className="wb-route-actions">
      <button ref={retryRef} type="button" className="wb-route-button" onClick={onRetry}>重试</button>
      <a className="wb-route-button" href="/">回工作台</a>
    </div>
  </main>;
}

interface BoundaryProps {
  children?: ReactNode;
  onRetry: () => void;
}

/** 捕获 lazy() 的动态导入失败；重试由父级重建 lazy 组件。 */
class RouteChunkErrorBoundary extends Component<BoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) return <RouteErrorFallback onRetry={this.props.onRetry} />;
    return this.props.children;
  }
}

/**
 * 页面级 lazy 边界：loading 与失败重试都在路由元素内部处理，不把 Provider 移出入口。
 *
 * `page` 必须是模块级 `lazy()` 常量：如果在渲染期间创建 lazy，并发渲染重试会不断
 * 生成新的 lazy 并重复 import。重试在事件处理器里创建新 lazy，绕过 React.lazy 的
 * 失败缓存，同时不会进入渲染重试循环。
 */
export function LazyRoute<P extends object>({ page, loader, componentProps }: {
  page: ComponentType<P>;
  loader: PageLoader<P>;
  componentProps?: P;
}) {
  const [Page, setPage] = useState<ComponentType<P>>(() => page);
  const [attempt, setAttempt] = useState(0);
  const props = componentProps ?? ({} as P);

  const retry = () => {
    setPage(() => lazy(loader));
    setAttempt((value) => value + 1);
  };

  return <RouteChunkErrorBoundary key={attempt} onRetry={retry}>
    <Suspense fallback={<RouteLoadingFallback />}>
      <Page {...props} />
    </Suspense>
  </RouteChunkErrorBoundary>;
}
