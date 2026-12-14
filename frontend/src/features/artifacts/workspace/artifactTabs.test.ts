import { describe, expect, it } from 'vitest';
import {
  artifactTabKey, loadArtifactTabs, MAX_DRAFT_BYTES, MAX_OPEN_ARTIFACT_TABS,
  saveArtifactTabs, storageKeyForSession, type OpenArtifactTab,
} from './artifactTabs';
import { DEFAULT_VIEWER_STATE, type ArtifactViewerState } from './viewState';

class MemoryStorage {
  private data = new Map<string, string>();
  get length(): number { return this.data.size; }
  clear(): void { this.data.clear(); }
  getItem(key: string): string | null { return this.data.get(key) ?? null; }
  key(index: number): string | null { return [...this.data.keys()][index] ?? null; }
  removeItem(key: string): void { this.data.delete(key); }
  setItem(key: string, value: string): void { this.data.set(key, value); }
}

function storage(): Storage { return new MemoryStorage() as unknown as Storage; }

function tab(runId: string, artifactId: string, openedAt = 1): OpenArtifactTab {
  return { key: artifactTabKey(runId, artifactId), runId, artifactId, openedAt };
}

describe('artifactTabs 持久化模型', () => {
  it('身份键固定为 runId:artifactId', () => {
    expect(artifactTabKey('run-1', 'art-1')).toBe('run-1:art-1');
    expect(storageKeyForSession('s-1')).toBe('uw-artifact-tabs:s-1');
  });

  it('损坏 JSON 不抛错，返回空集合并标记 corrupted', () => {
    const store = storage();
    store.setItem(storageKeyForSession('s-1'), '{not json');
    expect(() => loadArtifactTabs('s-1', store)).not.toThrow();
    expect(loadArtifactTabs('s-1', store)).toEqual({
      tabs: [], viewStates: {}, drafts: {}, corrupted: true,
    });
  });

  it('未知版本/缺 tabs 也按损坏处理，不阻断使用', () => {
    const store = storage();
    store.setItem(storageKeyForSession('s-1'), JSON.stringify({ version: 9, tabs: [] }));
    expect(loadArtifactTabs('s-1', store).corrupted).toBe(true);
    store.setItem(storageKeyForSession('s-1'), JSON.stringify({ version: 1, tabs: 'nope' }));
    expect(loadArtifactTabs('s-1', store).corrupted).toBe(true);
  });

  it('按顺序去重并最多保留 12 个标签', () => {
    const store = storage();
    const entries = Array.from({ length: 15 }, (_, index) => ({ runId: 'run-1', artifactId: `art-${index}` }));
    entries.splice(3, 0, { runId: 'run-1', artifactId: 'art-0' });
    store.setItem(storageKeyForSession('s-1'), JSON.stringify({ version: 1, tabs: entries }));
    const loaded = loadArtifactTabs('s-1', store);
    expect(loaded.tabs).toHaveLength(MAX_OPEN_ARTIFACT_TABS);
    expect(loaded.tabs.map((item) => item.artifactId)).toEqual(
      Array.from({ length: MAX_OPEN_ARTIFACT_TABS }, (_, index) => `art-${index}`),
    );
  });

  it('只写白名单字段：不落 storageKey/url/token/正文', () => {
    const store = storage();
    const key = artifactTabKey('run-1', 'art-1');
    saveArtifactTabs('s-1', {
      tabs: [tab('run-1', 'art-1')],
      viewStates: {
        [key]: {
          ...DEFAULT_VIEWER_STATE,
          scrollTop: 120,
          pdfPage: 3,
          mediaTime: 17,
          // 模拟被外部塞入的危险字段；持久化时必须丢弃。
          url: 'https://api.example.com/artifact',
          storageKey: 'bucket/secret-key',
          token: 'access-token',
          body: '# 正文',
          content: '正文内容',
        } as unknown as ArtifactViewerState,
      },
      drafts: { [key]: '草稿文本' },
    }, store);
    const raw = store.getItem(storageKeyForSession('s-1')) ?? '';
    expect(raw).not.toContain('storageKey');
    expect(raw).not.toContain('secret-key');
    expect(raw).not.toContain('access-token');
    expect(raw).not.toContain('api.example.com');
    expect(raw).not.toContain('# 正文');
    expect(raw).not.toContain('正文内容');
    expect(raw).toContain('草稿文本');
    expect(loadArtifactTabs('s-1', store).viewStates[key]).toMatchObject({
      scrollTop: 120, pdfPage: 3, mediaTime: 17,
    });
  });

  it('草稿按 UTF-8 截断到 16KB/标签', () => {
    const store = storage();
    const key = artifactTabKey('run-1', 'art-1');
    const draft = '中'.repeat(MAX_DRAFT_BYTES);
    saveArtifactTabs('s-1', { tabs: [tab('run-1', 'art-1')], viewStates: {}, drafts: { [key]: draft } }, store);
    const raw = store.getItem(storageKeyForSession('s-1')) ?? '';
    const parsed = JSON.parse(raw) as { tabs: Array<{ draft?: string }> };
    const saved = parsed.tabs[0]?.draft ?? '';
    expect(new TextEncoder().encode(saved).length).toBeLessThanOrEqual(MAX_DRAFT_BYTES);
    expect(saved.length).toBeGreaterThan(0);
  });

  it('存储不可用时读写都不抛错', () => {
    const broken = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('quota'); },
    } as unknown as Storage;
    expect(loadArtifactTabs('s-1', broken)).toEqual({ tabs: [], viewStates: {}, drafts: {}, corrupted: false });
    expect(() => saveArtifactTabs('s-1', { tabs: [tab('run-1', 'a')], viewStates: {}, drafts: {} }, broken)).not.toThrow();
  });

  it('缺 sessionId 时只用内存状态，不写存储', () => {
    const store = storage();
    saveArtifactTabs(undefined, { tabs: [tab('run-1', 'a')], viewStates: {}, drafts: {} }, store);
    expect(store.length).toBe(0);
    expect(loadArtifactTabs(undefined, store).tabs).toHaveLength(0);
  });
});
