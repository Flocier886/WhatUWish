import { Activity, FileText, Files, Monitor, PanelTop } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import { useEffect, useRef } from 'react';
import type { InspectorPanel } from '../runtime-workspace-target';
import styles from './InspectorTabs.module.css';

export interface InspectorTabsProps {
  panel: InspectorPanel;
  processCount: number;
  artifactCount: number;
  fileCount?: number;
  showDesktop: boolean;
  showCanvas: boolean;
  onChange(panel: InspectorPanel): void;
}

interface TabDefinition {
  panel: InspectorPanel;
  label: string;
  icon: typeof Activity;
  count?: number;
}

/** A 固定顺序：过程/产物/文件；画布、桌面按需出现，不出现概览。 */
export function InspectorTabs({ panel, processCount, artifactCount, fileCount, showDesktop, showCanvas, onChange }: InspectorTabsProps) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const tabs: TabDefinition[] = [
    { panel: 'process', label: '过程', icon: Activity, count: processCount },
    { panel: 'artifacts', label: '产物', icon: FileText, count: artifactCount },
    { panel: 'files', label: '文件', icon: Files, count: fileCount },
    ...(showCanvas ? [{ panel: 'canvas' as const, label: '画布', icon: PanelTop }] : []),
    ...(showDesktop ? [{ panel: 'desktop' as const, label: '桌面', icon: Monitor }] : []),
  ];

  useEffect(() => {
    const index = tabs.findIndex((tab) => tab.panel === panel);
    refs.current[index]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [panel, showCanvas, showDesktop]); // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = tabs.findIndex((tab) => tab.panel === panel);
    if (index < 0) return;
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    refs.current[next]?.focus();
    onChange(tabs[next].panel);
  };

  return <div className={styles.tabs} role="tablist" aria-label="工作台视图" onKeyDown={onKeyDown}>
    {tabs.map((tab, index) => {
      const Icon = tab.icon;
      return <button
        key={tab.panel}
        ref={(node) => { refs.current[index] = node; }}
        type="button"
        role="tab"
        aria-selected={panel === tab.panel}
        tabIndex={panel === tab.panel ? 0 : -1}
        className={panel === tab.panel ? styles.active : undefined}
        onClick={() => onChange(tab.panel)}
      >
        <Icon size={15} />
        <span>{tab.label}</span>
        {tab.count !== undefined && <small>{tab.count}</small>}
      </button>;
    })}
  </div>;
}
