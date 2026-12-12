import { describe, expect, it } from 'vitest';
import type { ArtifactReference, RunSummary } from '@/domain/runtime/types';
import type { ArtifactViewV1 } from '../view/ArtifactView';
import {
  buildArtifactTree, buildBrowserItems, buildRecentGroups, filterBrowserItems, groupBrowserItems,
  sortBrowserItems, treeItemCount,
} from './artifactBrowserModel';

const run: RunSummary = {
  runId: 'run-1', sessionId: 's-1', requestId: 'r-1', agentId: 'a-1', task: '整理产物',
  status: 'COMPLETED', startedAt: '2026-12-12T00:00:00Z',
};

function artifact(id: string, name: string, view: Partial<ArtifactViewV1> = {}, runId = 'run-1'): ArtifactReference {
  return {
    artifactId: id,
    runId,
    reference: `ref:${id}`,
    name,
    artifactType: 'file',
    visibility: 'VISIBLE',
    accessState: 'AVAILABLE',
    previewSupported: true,
    downloadSupported: true,
    view: {
      artifactId: id,
      name,
      access: { state: 'AVAILABLE' },
      preview: { kind: 'text', schemaVersion: 'v1' },
      capabilities: { preview: true, download: true },
      ...view,
    } satisfies ArtifactViewV1,
  };
}

const items = buildBrowserItems([
  artifact('a', 'b-report.md', { preview: { kind: 'markdown', schemaVersion: 'v1' }, relativePath: 'outputs/reports/b-report.md', createdAt: '2026-12-12T01:00:00Z' }),
  artifact('b', 'a-chart.svg', { preview: { kind: 'svg', schemaVersion: 'v1' }, relativePath: 'outputs/charts/a-chart.svg', createdAt: '2026-12-12T02:00:00Z' }),
  artifact('c', 'clip.mp4', { preview: { kind: 'video', schemaVersion: 'v1' }, createdAt: '2026-12-12T03:00:00Z' }),
], { 'run-1': run }, { 'run-1': 'a' });

describe('artifactBrowserModel', () => {
  it('按名称搜索、类型 facet 与排序真实生效', () => {
    expect(filterBrowserItems(items, 'report', 'all')).toHaveLength(1);
    expect(filterBrowserItems(items, '', 'image').map((item) => item.view.artifactId)).toEqual(['b']);
    expect(filterBrowserItems(items, '', 'media').map((item) => item.view.artifactId)).toEqual(['c']);
    expect(sortBrowserItems(items, 'name-asc').map((item) => item.view.name))
      .toEqual(['a-chart.svg', 'b-report.md', 'clip.mp4']);
    expect(sortBrowserItems(items, 'recent').map((item) => item.view.artifactId)).toEqual(['c', 'b', 'a']);
  });

  it('主产物标记来自最新 view', () => {
    const marked = buildBrowserItems([artifact('a', 'b-report.md', { primary: true })], { 'run-1': run }, { 'run-1': 'a' });
    expect(marked[0].view.primary).toBe(true);
  });

  it('列表保留 run 分组', () => {
    const groups = groupBrowserItems(items, ['run-1'], { 'run-1': run });
    expect(groups).toHaveLength(1);
    expect(groups[0].items).toHaveLength(3);
    expect(groups[0].run?.task).toBe('整理产物');
  });

  it('相对路径树按目录聚合，缺失路径留在根', () => {
    const tree = buildArtifactTree(items);
    expect(tree.dirs.map((dir) => dir.name)).toEqual(['outputs']);
    expect(tree.items.map((item) => item.view.artifactId)).toEqual(['c']);
    const outputs = tree.dirs[0];
    expect(outputs.dirs.map((dir) => dir.name)).toEqual(['charts', 'reports']);
    expect(treeItemCount(outputs)).toBe(2);
  });

  it('最近产物先按打开顺序，其余按生成时间', () => {
    const groups = buildRecentGroups(items, ['run-1::a']);
    expect(groups[0]).toMatchObject({ title: '最近打开' });
    expect(groups[0].items.map((item) => item.view.artifactId)).toEqual(['a']);
    expect(groups[1].items.map((item) => item.view.artifactId)).toEqual(['c', 'b']);
  });
});
