import type { ReactNode } from 'react';

export function DesktopConsoleLayout({ navigation, main, detail }: { navigation: ReactNode; main: ReactNode; detail: ReactNode }) {
  return <div className="desktop-console-layout"><aside className="desktop-navigation">{navigation}</aside><main className="desktop-main">{main}</main><aside className="desktop-detail">{detail}</aside></div>;
}
