import { Menu, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useMatch, useNavigate } from 'react-router-dom';
import { IconButton } from '@/components/ui';
import { useRuntimeContext } from '@/app/RuntimeProvider';
import { SessionSidebar } from '@/features/sessions/SessionSidebar';
import { AccountMenu } from '@/features/auth/AccountMenu';

interface WorkbenchLayoutProps {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}

/** 工作台外壳：侧栏、顶栏与移动端抽屉；页面只负责 stage 内容与顶栏操作。 */
export function WorkbenchLayout({ title, subtitle, actions, children }: WorkbenchLayoutProps) {
  const { state, sessions, sessionsHasMore, sessionsLoadingMore, loadMoreSessions } = useRuntimeContext();
  const navigate = useNavigate();
  const chatMatch = useMatch('/c/:sessionId');
  const runMatch = useMatch('/c/:sessionId/runs/:runId');
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sessionSearchQuery, setSessionSearchQuery] = useState('');
  const mobileNavReturnFocusRef = useRef<HTMLElement | null>(null);
  const previousMobileNavOpenRef = useRef(false);
  const desktopSearchRef = useRef<HTMLInputElement>(null);
  const mobileSearchRef = useRef<HTMLInputElement>(null);
  const focusSearchOnMobileOpenRef = useRef(false);
  const activeSessionId = chatMatch?.params.sessionId ?? runMatch?.params.sessionId ?? state.activeSessionId;

  useEffect(() => {
    if (mobileNavOpen && focusSearchOnMobileOpenRef.current) {
      mobileSearchRef.current?.focus();
      focusSearchOnMobileOpenRef.current = false;
    }
    if (previousMobileNavOpenRef.current && !mobileNavOpen) mobileNavReturnFocusRef.current?.focus({ preventScroll: true });
    previousMobileNavOpenRef.current = mobileNavOpen;
  }, [mobileNavOpen]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCollapsed(false);
        if (window.matchMedia('(max-width: 760px)').matches) {
          mobileNavReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          focusSearchOnMobileOpenRef.current = true;
          setMobileNavOpen(true);
        } else {
          window.requestAnimationFrame(() => desktopSearchRef.current?.focus());
        }
      } else if (event.key === 'Escape') {
        setMobileNavOpen(false);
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

  const navigation = (searchInputRef: RefObject<HTMLInputElement | null>, mobile = false) => (
    <SessionSidebar
      sessions={sessions}
      activeSessionId={activeSessionId}
      collapsed={mobile ? false : collapsed}
      mobile={mobile}
      hasMore={sessionsHasMore}
      loadingMore={sessionsLoadingMore}
      searchQuery={sessionSearchQuery}
      onSearchQueryChange={setSessionSearchQuery}
      searchInputRef={searchInputRef}
      footer={<AccountMenu />}
      onToggle={() => setCollapsed((value) => !value)}
      onCreate={createAndOpenSession}
      onSelect={selectSession}
      onLoadMore={() => { void loadMoreSessions(); }}
    />
  );

  return <div className="wb-app">
    {navigation(desktopSearchRef)}
    <div className="wb-main">
      <header className="wb-topbar">
        <IconButton className="wb-mobile-nav" label="打开会话导航" size="sm" onClick={(event) => {
          mobileNavReturnFocusRef.current = event.currentTarget;
          setCollapsed(false);
          setMobileNavOpen(true);
        }}><Menu size={18} aria-hidden="true" /></IconButton>
        <div className="wb-title">
          <h1>{title}</h1>
          {subtitle && <small>{subtitle}</small>}
        </div>
        <div className="wb-top-actions">{actions}</div>
      </header>
      <main className="wb-stage">{children}</main>
    </div>
    {mobileNavOpen && <>
      <button type="button" className="mobile-session-backdrop" aria-label="点击遮罩关闭会话导航" onClick={() => setMobileNavOpen(false)} />
      <div className="mobile-session-layer" role="dialog" aria-modal="true" aria-label="会话导航">
        <IconButton className="sheet-dismiss" label="关闭会话导航" size="sm" onClick={() => setMobileNavOpen(false)}><X size={18} aria-hidden="true" /></IconButton>
        {navigation(mobileSearchRef, true)}
      </div>
    </>}
  </div>;
}
