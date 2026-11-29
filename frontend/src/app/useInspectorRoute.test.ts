import { describe, expect, it } from 'vitest';
import { parseInspectorPanel, panelForView, viewForPanel } from './useInspectorRoute';

describe('检查器五区映射', () => {
  it.each(['overview', 'process', 'artifacts', 'files', 'desktop'] as const)('%s 在 URL panel 与工作区视图之间一一映射', (panel) => {
    expect(parseInspectorPanel(panel)).toBe(panel);
    expect(viewForPanel(panel)).toBe(panel);
    expect(panelForView(panel)).toBe(panel);
  });

  it('旧 activity 链接仍落到 process', () => {
    expect(parseInspectorPanel('activity')).toBe('process');
    expect(panelForView('activity')).toBe('process');
  });

  it('未知或空 panel 回退 overview，不抛错', () => {
    expect(parseInspectorPanel('unknown')).toBe('overview');
    expect(parseInspectorPanel('')).toBe('overview');
    expect(parseInspectorPanel(null)).toBeUndefined();
  });
});
