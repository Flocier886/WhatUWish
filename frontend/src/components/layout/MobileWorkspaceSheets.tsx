import * as Dialog from '@radix-ui/react-dialog';
import { PanelRight, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { MobileNavigation } from './MobileNavigation';

export function MobileWorkspaceSheets({ navigation, detail }: { navigation: ReactNode; detail: ReactNode }) {
  return <div className="mobile-workspace-tools"><Dialog.Root><Dialog.Trigger asChild><span><MobileNavigation onOpen={() => undefined} /></span></Dialog.Trigger><Dialog.Portal><Dialog.Overlay className="sheet-overlay" /><Dialog.Content className="mobile-sheet mobile-sheet-navigation"><Dialog.Title>Agent 与会话</Dialog.Title><Dialog.Close className="icon-button sheet-close" aria-label="关闭导航"><X size={18} /></Dialog.Close>{navigation}</Dialog.Content></Dialog.Portal></Dialog.Root><Dialog.Root><Dialog.Trigger asChild><button type="button" className="mobile-tool-button" aria-label="打开事件详情" title="打开事件详情"><PanelRight size={18} /></button></Dialog.Trigger><Dialog.Portal><Dialog.Overlay className="sheet-overlay" /><Dialog.Content className="mobile-sheet mobile-sheet-detail"><Dialog.Title>事件详情</Dialog.Title><Dialog.Close className="icon-button sheet-close" aria-label="关闭事件详情"><X size={18} /></Dialog.Close>{detail}</Dialog.Content></Dialog.Portal></Dialog.Root></div>;
}
