import { describe, expect, it } from 'vitest';
import { parseSessionFilters, writeSessionFilters } from './sessionFilters';

describe('sessionFilters', () => {
  it('解析 q 与 archived，只把 1/true 视为归档', () => {
    const params = new URLSearchParams('?q=%20needle%20&archived=1&panel=artifact');
    expect(parseSessionFilters(params)).toEqual({ q: 'needle', archived: true });
    expect(parseSessionFilters(new URLSearchParams('archived=true'))).toEqual({ q: '', archived: true });
    expect(parseSessionFilters(new URLSearchParams('archived=0'))).toEqual({ q: '', archived: false });
    expect(parseSessionFilters(new URLSearchParams('archived=yes'))).toEqual({ q: '', archived: false });
  });

  it('写回 q/archived 时保留检查器参数，空值删除参数', () => {
    const params = new URLSearchParams('panel=artifact&artifactId=a-1&run=run-1&q=old&archived=1');

    const withFilters = writeSessionFilters(params, { q: 'new', archived: false });
    expect(withFilters.toString()).toBe('panel=artifact&artifactId=a-1&run=run-1&q=new');

    const cleared = writeSessionFilters(params, { q: '', archived: false });
    expect(cleared.toString()).toBe('panel=artifact&artifactId=a-1&run=run-1');
    // 入参不被修改。
    expect(params.get('q')).toBe('old');
  });
});
