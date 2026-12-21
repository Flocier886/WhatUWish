import { describe, expect, it } from 'vitest';
import { isPptxSelectionActive, PPTX_SELECTION_MODE_ATTR } from './pptxEscapeLayers';

function addViewer(attrs: Record<string, string> = {}, hidden = false): HTMLDivElement {
  const wrapper = document.createElement('div');
  if (hidden) wrapper.hidden = true;
  const viewer = document.createElement('div');
  viewer.setAttribute('data-testid', 'pptx-viewer');
  for (const [name, value] of Object.entries(attrs)) viewer.setAttribute(name, value);
  wrapper.append(viewer);
  document.body.append(wrapper);
  return wrapper;
}

describe('T-20261217-314 R4 PPTX 选择模式 Esc 分层标记', () => {
  it('仅在选择模式激活且查看器可见时命中', () => {
    expect(isPptxSelectionActive()).toBe(false);
    const wrapper = addViewer({ [PPTX_SELECTION_MODE_ATTR]: 'true' });
    expect(isPptxSelectionActive()).toBe(true);
    wrapper.remove();

    const hidden = addViewer({ [PPTX_SELECTION_MODE_ATTR]: 'true' }, true);
    expect(isPptxSelectionActive()).toBe(false);
    hidden.remove();

    const inactive = addViewer({});
    expect(isPptxSelectionActive()).toBe(false);
    inactive.remove();
  });
});
