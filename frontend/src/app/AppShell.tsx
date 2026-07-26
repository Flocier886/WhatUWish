import type { ReactNode } from 'react';
import { Activity } from 'lucide-react';
import { DesktopConsoleLayout } from '@/components/layout/DesktopConsoleLayout';
import { MobileWorkspaceSheets } from '@/components/layout/MobileWorkspaceSheets';

export function AppShell({ navigation, main, detail }: { navigation: ReactNode; main: ReactNode; detail: ReactNode }) {
  return <div className="app-shell"><header className="app-topbar"><div className="brand"><span className="brand-mark"><Activity size={18} /></span><span><strong>Agent Station</strong><small>Runtime Console</small></span></div><div className="topbar-status"><span className="live-dot" />Demo runtime · 结构化事件</div><MobileWorkspaceSheets navigation={navigation} detail={detail} /></header><DesktopConsoleLayout navigation={navigation} main={main} detail={detail} /></div>;
}
