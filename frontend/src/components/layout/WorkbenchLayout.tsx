import { Menu, Search, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { useMatch, useNavigate } from 'react-router-dom';
import { IconButton, InlineNotice } from '@/components/ui';
import { useRuntimeContext } from '@/app/RuntimeProvider';
import { useWorkspaceContext } from '@/app/providers/WorkspaceProvider';
import { SessionSidebar } from '@/features/sessions/SessionSidebar';
import { AccountMenu } from '@/features/auth/AccountMenu';
import { CapabilityMenu } from './CapabilityMenu';
import { CommandPalette } from '@/features/command/CommandPalette';
import { MoreMenu } from '@/features/command/MoreMenu';
import { ResizeHandle } from './ResizeHandle';
import {
  DESKTOP_NAV_COLLAPSED_STORAGE_KEY,
  RAIL_DESKTOP_MIN_VIEWPORT,
  RAIL_MIN_WIDTH,
} from './panelResize';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export { DESKTOP_NAV_COLLAPSED_STORAGE_KEY };

interface WorkbenchLayoutProps {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  /** 页面内容自带 h1 时，顶栏只显示文字，避免同页两个一级标题。 */
  titleAs?: 'h1' | 'div';
}

/** 工作台外壳：侧栏、顶栏与移动端抽屉；页面只负责 stage 内容与顶栏操作。 */
export function WorkbenchLayout({ title, subtitle, actions, children, titleAs = 'h1' }: WorkbenchLayoutProps) {
  const { state, sessions, sessionsLoading, sessionsError, sessionsHasMore, sessionsLoadingMore, loadMoreSessions } = useRuntimeContext();
  const navigate = useNavigate();
  const chatMatch = useMatch('/c/:sessionId');
  const runMatch = useMatch('/c/:sessionId/runs/:runId');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const workspace = useWorkspaceContext();
  const {
    railWidth, railMaxWidth, railCollapsed: desktopNavCollapsed, setRailCollapsed: setDesktopNavCollapsed,
    changeRailWidth, viewportWidth, width: inspectorWidth,
  } = workspace;
  const desktopSidebarId = useId();
  const railHandleFocusedRef = useRef(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);
  const [sessionSearchQuery, setSessionSearchQuery] = useState('');
  const commandTriggerRef = useRef<HTMLButtonElement>(null);
  const mobileNavReturnFocusRef = useRef<HTMLElement | null>(null);
  const mobileLayerRef = useRef<HTMLDivElement>(null);
  const previousMobileNavOpenRef = useRef(false);
  const desktopSearchRef = useRef<HTMLInputElement>(null);
  const mobileSearchRef = useRef<HTMLInputElement>(null);
  const focusSearchOnMobileOpenRef = useRef(false);
  const activeSessionId = chatMatch?.params.sessionId ?? runMatch?.params.sessionId ?? state.activeSessionId;

  /** 收起左栏时若焦点仍在分隔线手柄上，先归还到“展开会话导航”按钮再卸载手柄。 */
  useEffect(() => {
    if (!desktopNavCollapsed) return;
    const handleFocused = railHandleFocusedRef.current;
    railHandleFocusedRef.current = false;
    if (!handleFocused) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    document.querySelector<HTMLButtonElement>('button[aria-label="展开会话导航"]')?.focus({ preventScroll: true });
  }, [desktopNavCollapsed]);

  useEffect(() => {
    if (mobileNavOpen && focusSearchOnMobileOpenRef.current) {
      mobileSearchRef.current?.focus();
      focusSearchOnMobileOpenRef.current = false;
    }
    if (previousMobileNavOpenRef.current && !mobileNavOpen) mobileNavReturnFocusRef.current?.focus({ preventScroll: true });
    previousMobileNavOpenRef.current = mobileNavOpen;
  }, [mobileNavOpen]);

  /** 窄屏抽屉：进入时聚焦首个控件，Tab 限制在抽屉内，Esc 关闭。 */
  useEffect(() => {
    if (!mobileNavOpen) return;
    const layer = mobileLayerRef.current;
    if (!focusSearchOnMobileOpenRef.current) {
      layer?.querySelector<HTMLElement>(FOCUSABLE)?.focus({ preventScroll: true });
    }
    const onKeyDown = (event: KeyboardEvent) => {
      // 上层菜单（账号菜单/对话框）处理过 Esc 后不得再关闭抽屉。
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') { setMobileNavOpen(false); return; }
      if (event.key !== 'Tab' || !layer) return;
      const focusable = Array.from(layer.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (focusable.length === 0) { event.preventDefault(); layer.focus(); return; }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [mobileNavOpen]);

  useEffect(() => {
    const online = () => setOffline(false);
    const offlineHandler = () => setOffline(true);
    window.addEventListener('online', online);
    window.addEventListener('offline', offlineHandler);
    return () => {
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offlineHandler);
    };
  }, []);

  /** T-28：⌘K/Ctrl+K 统一打开命令面板，不再抢占侧栏搜索焦点。 */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setMobileNavOpen(false);
        setMoreOpen(false);
        setCommandOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  /** 新建入口回到首页的新对话输入；不在发送前预建空会话，避免空会话占位与生命周期 404。 */
  const createAndOpenSession = () => {
    setMobileNavOpen(false);
    navigate('/');
  };

  const selectSession = (sessionId: string) => {
    setMobileNavOpen(false);
    navigate(`/c/${sessionId}`);
  };

  const navigation = (searchInputRef: RefObject<HTMLInputElement | null>, mobile = false, id?: string) => (
    <SessionSidebar
      id={id}
      sessions={sessions}
      activeSessionId={activeSessionId}
      collapsed={mobile ? false : desktopNavCollapsed}
      collapsible={!mobile}
      mobile={mobile}
      hasMore={sessionsHasMore}
      loadingMore={sessionsLoadingMore}
      searchQuery={sessionSearchQuery}
      onSearchQueryChange={setSessionSearchQuery}
      searchInputRef={searchInputRef}
      footer={<AccountMenu />}
      onToggle={() => { if (!mobile) setDesktopNavCollapsed(!desktopNavCollapsed); }}
      onCreate={createAndOpenSession}
      onSelect={selectSession}
      onLoadMore={() => { void loadMoreSessions(); }}
    />
  );

  const rootStyle = {
    '--shell-rail-width': `${railWidth}px`,
    '--inspector-width': `${inspectorWidth}px`,
  } as CSSProperties;

  return <div className="wb-app" style={rootStyle}>
    {navigation(desktopSearchRef, false, desktopSidebarId)}
    {viewportWidth >= RAIL_DESKTOP_MIN_VIEWPORT && !desktopNavCollapsed && (
      <ResizeHandle
        side="rail"
        label="调整会话栏宽度"
        value={railWidth}
        min={RAIL_MIN_WIDTH}
        max={railMaxWidth}
        cssVariable="--shell-rail-width"
        controlsId={desktopSidebarId}
        onChange={changeRailWidth}
        onFocus={() => { railHandleFocusedRef.current = true; }}
      />
    )}
    <div className="wb-main">
      <header className="wb-topbar">
        <IconButton className="wb-mobile-nav" label="打开会话导航" size="sm" onClick={(event) => {
          mobileNavReturnFocusRef.current = event.currentTarget;
          setMobileNavOpen(true);
        }}><Menu size={18} aria-hidden="true" /></IconButton>
        <div className="wb-title" data-title-as={titleAs}>
          {title && (titleAs === 'h1'
            ? <h1 className="wb-title-text" title={title}>{title}</h1>
            : <div className="wb-title-text" title={title}>{title}</div>)}
          {subtitle && <small>{subtitle}</small>}
        </div>
        <button ref={commandTriggerRef} type="button" className="wb-command-trigger" aria-label="搜索或命令 ⌘K"
          aria-keyshortcuts="Control+K Meta+K" onClick={() => { setMoreOpen(false); setCommandOpen(true); }}>
          <Search size={15} aria-hidden="true" />
          <span className="wb-command-trigger-text">搜索或命令</span>
          <kbd>⌘K</kbd>
        </button>
        <div className="wb-top-actions">{actions}</div>
        <CapabilityMenu className="wb-capability-menu" />
        <MoreMenu open={moreOpen} onOpenChange={setMoreOpen} />
      </header>
      {offline && <div className="wb-offline-banner">
        <InlineNotice tone="warning" title="网络已断开">草稿会保存在本机，恢复网络后可以继续发送。</InlineNotice>
      </div>}
      <main className="wb-stage">{children}</main>
    </div>
    {mobileNavOpen && <>
      <button type="button" className="wb-mobile-session-backdrop" aria-label="点击遮罩关闭会话导航" onClick={() => setMobileNavOpen(false)} />
      <div ref={mobileLayerRef} className="wb-mobile-session-layer" role="dialog" aria-modal="true" aria-label="会话导航" tabIndex={-1}>
        <IconButton className="wb-sheet-dismiss" label="关闭会话导航" size="sm" onClick={() => setMobileNavOpen(false)}><X size={18} aria-hidden="true" /></IconButton>
        {navigation(mobileSearchRef, true)}
      </div>
    </>}
    <CommandPalette open={commandOpen} onOpenChange={setCommandOpen} sessions={sessions}
      sessionsLoading={sessionsLoading} sessionsError={sessionsError}
      onReturnFocus={() => commandTriggerRef.current?.focus({ preventScroll: true })} />
  </div>;
}
