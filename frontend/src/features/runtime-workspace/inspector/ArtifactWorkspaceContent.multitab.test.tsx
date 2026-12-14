import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useEffect, useRef, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArtifactReference, RunSummary } from '@/domain/runtime/types';
import type { ArtifactContentDataSource } from '@/features/artifacts/gateway/ArtifactContentDataSource';
import { CodeCommentWorkspaceContext, type CodeCommentWorkspaceValue } from '@/features/prompt-contexts/codeCommentBridge';
import {
  MAX_OPEN_ARTIFACT_TABS, storageKeyForSession,
} from '@/features/artifacts/workspace/artifactTabs';
import { ArtifactWorkspaceContent } from './ArtifactWorkspaceContent';

const run: RunSummary = {
  runId: 'run-1', sessionId: 's-1', requestId: 'r-1', agentId: 'a-1', task: '整理产物',
  status: 'COMPLETED', startedAt: '2026-12-12T00:00:00Z',
};

interface ArtifactExtra {
  previewKind?: string;
  mimeType?: string;
  relativePath?: string;
  size?: number;
  content?: string;
}

function artifact(id: string, name: string, extra: ArtifactExtra = {}): ArtifactReference {
  const previewKind = extra.previewKind ?? 'text';
  return {
    artifactId: id,
    runId: 'run-1',
    reference: `ref:${id}`,
    name,
    artifactType: 'file',
    mimeType: extra.mimeType ?? 'text/plain',
    size: extra.size ?? 10,
    visibility: 'VISIBLE',
    accessState: 'AVAILABLE',
    previewSupported: true,
    downloadSupported: true,
    preview: { kind: previewKind, schemaVersion: 'v1', ...(previewKind === 'code' ? { params: { language: 'ts' } } : {}) },
    view: {
      artifactId: id,
      name,
      access: { state: 'AVAILABLE' },
      preview: { kind: previewKind, schemaVersion: 'v1', ...(previewKind === 'code' ? { params: { language: 'ts' } } : {}) },
      capabilities: { preview: true, download: true },
      relativePath: extra.relativePath,
      mimeType: extra.mimeType ?? 'text/plain',
      size: extra.size ?? 10,
    },
  };
}

function source(contents: Record<string, string> = {}, binaries: Record<string, Blob> = {}): ArtifactContentDataSource {
  const loadPreview = vi.fn(async (_runId: string, artifactId: string) => {
    if (binaries[artifactId]) return { kind: 'binary' as const, blob: binaries[artifactId] };
    return { kind: 'text' as const, content: contents[artifactId] ?? `正文 ${artifactId}` };
  });
  return { loadPreview, download: vi.fn().mockResolvedValue(new Blob(['x'])) } as ArtifactContentDataSource;
}

const codeWorkspace: CodeCommentWorkspaceValue = {
  comments: [],
  addComment: vi.fn(() => ({ ok: true })),
  updateComment: vi.fn(() => ({ ok: true })),
  removeComment: vi.fn(),
  setInComposer: vi.fn(() => ({ ok: true })),
};

function Harness({ artifacts, dataSource, selected, onSelectSpy, withCodeWorkspace = false, sessionId = 's-1' }: {
  artifacts: ArtifactReference[];
  dataSource: ArtifactContentDataSource;
  selected?: string;
  onSelectSpy?: (artifactId: string) => void;
  withCodeWorkspace?: boolean;
  sessionId?: string;
}) {
  const [active, setActive] = useState<string | undefined>(selected);
  const content = <ArtifactWorkspaceContent
    artifacts={artifacts}
    runOrder={['run-1']}
    runsById={{ 'run-1': run }}
    selectedArtifactId={active}
    sessionId={sessionId}
    dataSource={dataSource}
    onSelectArtifact={(artifactId) => { onSelectSpy?.(artifactId); setActive(artifactId); }}
    onClearSelection={() => setActive(undefined)}
  />;
  return withCodeWorkspace
    ? <CodeCommentWorkspaceContext.Provider value={codeWorkspace}>{content}</CodeCommentWorkspaceContext.Provider>
    : content;
}

function visiblePane(): HTMLElement {
  const node = document.querySelector<HTMLElement>('[data-artifact-tab-key]:not([hidden])');
  if (!node) throw new Error('没有可见的产物文档');
  return node;
}

function visibleTitleElement(): HTMLElement | null {
  return visiblePane().querySelector<HTMLElement>('[data-artifact-document-title]');
}

function visibleTitle(): string | undefined {
  return visibleTitleElement()?.textContent ?? undefined;
}

function rowButton(name: string): HTMLElement {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return screen.getByRole('button', { name: new RegExp(escaped) });
}

async function openRow(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(rowButton(name));
  await screen.findByRole('button', { name: '关闭当前产物' });
}

async function backToList(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: '全部产物' }));
  await screen.findByRole('heading', { name: '全部产物' });
}

async function openSwitcher(user: ReturnType<typeof userEvent.setup>, count: number) {
  await user.click(screen.getByRole('button', { name: new RegExp(`已打开 ${count} 个产物`) }));
  return screen.findByRole('dialog', { name: '已打开的产物' });
}

describe('产物多标签工作区（B · 单文档 + 打开列表）', () => {
  beforeEach(() => { window.sessionStorage.clear(); });

  it('单标签降级、打开第二个后出现计数/上一个/下一个，切换保留已打开集合', async () => {
    const user = userEvent.setup();
    const dataSource = source();
    render(<Harness artifacts={[artifact('a', 'a.md'), artifact('b', 'b.md')]} dataSource={dataSource} />);

    await openRow(user, 'a.md');
    expect(visibleTitle()).toBe('a.md');
    expect(screen.queryByText(/已打开 1/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /上一个产物/ })).not.toBeInTheDocument();
    await waitFor(() => expect(visibleTitleElement()).toHaveFocus());

    await backToList(user);
    await openRow(user, 'b.md');
    expect(screen.getByRole('button', { name: /已打开 2 个产物/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /上一个产物：a\.md/ }));
    await waitFor(() => expect(visibleTitle()).toBe('a.md'));
    await waitFor(() => expect(visibleTitleElement()).toHaveFocus());

    const switcher = await openSwitcher(user, 2);
    const rows = within(switcher).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    // 可访问名称包含可见的名称 + 类型/主产物文本（不再用只含名称的 aria-label）。
    const currentMain = within(rows[0]).getAllByRole('button')[0];
    expect(currentMain).toHaveAttribute('aria-current', 'true');
    expect(currentMain).toHaveAccessibleName(/a\.md.*Text.*当前查看/);
    expect(currentMain).not.toHaveAttribute('aria-label');
    // 行内主按钮与关闭按钮是兄弟；没有 button 套 button。
    for (const row of rows) expect(within(row).getAllByRole('button')).toHaveLength(2);
  });

  it('重复打开同一产物只激活，不新增、不重复请求', async () => {
    const user = userEvent.setup();
    const dataSource = source();
    render(<Harness artifacts={[artifact('a', 'a.md'), artifact('b', 'b.md')]} dataSource={dataSource} />);
    await openRow(user, 'a.md');
    await backToList(user);
    await openRow(user, 'a.md');
    expect(screen.queryByRole('button', { name: /已打开 2 个产物/ })).not.toBeInTheDocument();
    const calls = vi.mocked(dataSource.loadPreview).mock.calls.filter((call) => call[1] === 'a');
    expect(calls).toHaveLength(1);
  });

  it('第 13 个打开被拒绝并提示，不静默淘汰', async () => {
    const user = userEvent.setup();
    const artifacts = Array.from({ length: MAX_OPEN_ARTIFACT_TABS + 1 }, (_, index) => artifact(`art-${index}`, `doc-${index}.md`));
    window.sessionStorage.setItem(storageKeyForSession('s-1'), JSON.stringify({
      version: 1,
      tabs: Array.from({ length: MAX_OPEN_ARTIFACT_TABS }, (_, index) => ({
        runId: 'run-1', artifactId: `art-${index}`, openedAt: index,
      })),
    }));
    const onSelectSpy = vi.fn();
    render(<Harness artifacts={artifacts} dataSource={source()} onSelectSpy={onSelectSpy} />);
    expect(await screen.findByRole('button', { name: /已打开 12 个产物/ })).toBeInTheDocument();

    await user.click(rowButton('doc-12.md'));
    expect(screen.getByText('最多同时打开 12 个产物，请先关闭一个。')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '全部产物' })).toBeInTheDocument();
    expect(onSelectSpy).not.toHaveBeenCalled();
  });

  it('关闭当前按右邻 > 左邻 > 列表；关闭其他/全部符合预期', { timeout: 20000 }, async () => {
    const user = userEvent.setup();
    const artifacts = [artifact('a', 'a.md'), artifact('b', 'b.md'), artifact('c', 'c.md')];
    render(<Harness artifacts={artifacts} dataSource={source()} />);
    await openRow(user, 'a.md');
    await backToList(user);
    await openRow(user, 'b.md');
    await backToList(user);
    await openRow(user, 'c.md');

    await user.click(within(visiblePane()).getByRole('button', { name: '关闭当前产物' }));
    await waitFor(() => expect(visibleTitle()).toBe('b.md'));
    await waitFor(() => expect(visibleTitleElement()).toHaveFocus());
    await user.click(within(visiblePane()).getByRole('button', { name: '关闭当前产物' }));
    await waitFor(() => expect(visibleTitle()).toBe('a.md'));
    await user.click(within(visiblePane()).getByRole('button', { name: '关闭当前产物' }));
    await screen.findByRole('heading', { name: '全部产物' });
    await waitFor(() => expect(screen.getByRole('heading', { name: '全部产物' })).toHaveFocus());
    expect(screen.queryByText(/已打开 \d+ 个产物/)).not.toBeInTheDocument();

    await openRow(user, 'a.md');
    await backToList(user);
    await openRow(user, 'b.md');
    await backToList(user);
    await openRow(user, 'c.md');
    let switcher = await openSwitcher(user, 3);
    await user.click(within(switcher).getByRole('button', { name: '关闭其他标签' }));
    await waitFor(() => expect(visibleTitle()).toBe('c.md'));
    expect(screen.queryByText(/已打开 \d+ 个产物/)).not.toBeInTheDocument();
    await user.click(within(visiblePane()).getByRole('button', { name: '关闭当前产物' }));
    await screen.findByRole('heading', { name: '全部产物' });

    await openRow(user, 'a.md');
    await backToList(user);
    await openRow(user, 'b.md');
    switcher = await openSwitcher(user, 2);
    await user.click(within(switcher).getByRole('button', { name: '关闭全部标签' }));
    await screen.findByRole('heading', { name: '全部产物' });
  });

  it('sessionStorage 损坏不阻断；恢复时丢弃缺失标签并说明；不泄漏正文/storageKey/token', async () => {
    const user = userEvent.setup();
    window.sessionStorage.setItem(storageKeyForSession('s-1'), '{not-json');
    const first = render(<Harness artifacts={[artifact('a', 'a.md'), artifact('b', 'b.md')]} dataSource={source()} selected="a" />);
    expect(await screen.findByText('正文 a')).toBeInTheDocument();
    first.unmount();

    window.sessionStorage.clear();
    window.sessionStorage.setItem(storageKeyForSession('s-1'), JSON.stringify({
      version: 1,
      tabs: [
        { runId: 'run-1', artifactId: 'a', openedAt: 1 },
        { runId: 'run-1', artifactId: 'b', openedAt: 2 },
        { runId: 'run-1', artifactId: 'missing', openedAt: 3 },
      ],
    }));
    render(<Harness artifacts={[artifact('a', 'a.md'), artifact('b', 'b.md')]} dataSource={source()} />);

    expect(await screen.findByText('有 1 个上次打开的产物已不在当前会话，已跳过。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /已打开 2 个产物/ })).toBeInTheDocument();
    await waitFor(() => {
      const raw = window.sessionStorage.getItem(storageKeyForSession('s-1')) ?? '{}';
      const parsed = JSON.parse(raw) as { tabs: Array<{ artifactId: string }> };
      expect(parsed.tabs.map((tab) => tab.artifactId)).toEqual(['a', 'b']);
      expect(raw).not.toContain('storageKey');
      expect(raw).not.toContain('token');
      expect(raw).not.toContain('blob:');
      expect(raw).not.toContain('正文');
      expect(raw).not.toContain('url');
    });

    // 从列表打开 a 不应让已打开的 a 出现两次。
    await openRow(user, 'a.md');
    expect(screen.queryByRole('button', { name: /已打开 3 个产物/ })).not.toBeInTheDocument();
  });

  it('深链指向不存在产物时回列表并说明', async () => {
    render(<Harness artifacts={[artifact('a', 'a.md')]} dataSource={source()} selected="deleted-one" />);
    expect(await screen.findByText('链接的产物不存在或已删除，已返回全部产物。')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '全部产物' })).toBeInTheDocument();
    expect(rowButton('a.md')).toBeInTheDocument();
  });

  it('切换标签保留滚动位置（内容 READY 后恢复）', async () => {
    const user = userEvent.setup();
    const long = Array.from({ length: 80 }, (_, index) => `line ${index + 1}`).join('\n');
    const artifacts = [
      artifact('a', 'a.txt', { content: long }),
      artifact('b', 'b.txt', { content: long }),
    ];
    render(<Harness artifacts={artifacts} dataSource={source({ a: long, b: long })} />);
    await openRow(user, 'a.txt');
    await backToList(user);
    await openRow(user, 'b.txt');
    await user.click(screen.getByRole('button', { name: /上一个产物：a\.txt/ }));
    await waitFor(() => expect(visibleTitle()).toBe('a.txt'));

    const scroller = visiblePane().querySelector<HTMLElement>('[data-testid="artifact-reader-scroll-root"]');
    expect(scroller).not.toBeNull();
    scroller!.scrollTop = 160;
    fireEvent.scroll(scroller!);
    await user.click(screen.getByRole('button', { name: /下一个产物：b\.txt/ }));
    await waitFor(() => expect(visibleTitle()).toBe('b.txt'));
    await user.click(screen.getByRole('button', { name: /上一个产物：a\.txt/ }));
    await waitFor(() => expect(visibleTitle()).toBe('a.txt'));
    await waitFor(() => expect(
      visiblePane().querySelector<HTMLElement>('[data-testid="artifact-reader-scroll-root"]')?.scrollTop,
    ).toBe(160));
  });

  it('草稿随标签保留；关闭有草稿标签时取消不丢、确认后关闭', async () => {
    const user = userEvent.setup();
    const code = Array.from({ length: 12 }, (_, index) => `const line${index + 1} = ${index + 1};`).join('\n');
    const artifacts = [
      artifact('code', 'demo.ts', { previewKind: 'code', mimeType: 'text/typescript', relativePath: 'src/demo.ts', content: code }),
      artifact('doc', 'notes.md'),
    ];
    render(<Harness
      artifacts={artifacts}
      dataSource={source({ code, doc: '# 笔记' })}
      withCodeWorkspace
    />);
    await openRow(user, 'demo.ts');
    await waitFor(() => expect(visiblePane().querySelector('[data-line-handle="1"]')).not.toBeNull());
    fireEvent.mouseDown(visiblePane().querySelector('[data-line-handle="1"]')!);
    fireEvent.mouseDown(visiblePane().querySelector('[data-line-handle="3"]')!, { shiftKey: true });
    fireEvent.mouseUp(window);
    await user.click(await screen.findByRole('button', { name: '添加评论，第 1–3 行' }));
    const draft = await screen.findByPlaceholderText('写下这里要怎么改');
    fireEvent.change(draft, { target: { value: '这里的注释还没提交' } });

    await backToList(user);
    await openRow(user, 'notes.md');
    await user.click(screen.getByRole('button', { name: /上一个产物：demo\.ts/ }));
    await waitFor(() => expect(visibleTitle()).toBe('demo.ts'));
    expect(within(visiblePane()).getByPlaceholderText('写下这里要怎么改')).toHaveValue('这里的注释还没提交');

    await user.click(within(visiblePane()).getByRole('button', { name: '关闭当前产物' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('关闭这个产物？');
    expect(dialog).toHaveTextContent('未提交的评论草稿会丢失。');
    const cancel = within(dialog).getByRole('button', { name: '取消' });
    await waitFor(() => expect(cancel).toHaveFocus());
    await user.click(cancel);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(within(visiblePane()).getByPlaceholderText('写下这里要怎么改')).toHaveValue('这里的注释还没提交');

    await user.click(within(visiblePane()).getByRole('button', { name: '关闭当前产物' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: '关闭标签' }));
    await waitFor(() => expect(visibleTitle()).toBe('notes.md'));
    expect(screen.queryByPlaceholderText('写下这里要怎么改')).not.toBeInTheDocument();
  });

  it('媒体切走暂停、切回不自动播放', async () => {
    const user = userEvent.setup();
    const video = artifact('clip', 'clip.mp4', { previewKind: 'video', mimeType: 'video/mp4', size: 10 });
    render(<Harness
      artifacts={[video, artifact('doc', 'doc.md')]}
      dataSource={source({ doc: '正文 doc' }, { clip: new Blob(['x'], { type: 'video/mp4' }) })}
    />);
    await openRow(user, 'clip.mp4');
    await waitFor(() => expect(visiblePane().querySelector('video')).not.toBeNull());
    await backToList(user);
    await openRow(user, 'doc.md');
    await user.click(screen.getByRole('button', { name: /上一个产物：clip\.mp4/ }));
    await waitFor(() => expect(visibleTitle()).toBe('clip.mp4'));

    const element = visiblePane().querySelector('video')!;
    Object.defineProperty(element, 'currentTime', { configurable: true, writable: true, value: 12 });
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause');
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play');

    await user.click(screen.getByRole('button', { name: /下一个产物：doc\.md/ }));
    await waitFor(() => expect(pause).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: /上一个产物：clip\.mp4/ }));
    await waitFor(() => expect(visibleTitle()).toBe('clip.mp4'));
    expect(play).not.toHaveBeenCalled();
    expect(visiblePane().querySelector('video')).toBe(element);
  });

  it('390 切换器为底部 sheet、行/关闭为兄弟按钮、挂入宿主 Dialog、焦点在 sheet 内、Esc 归还焦点', async () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width: 640px'),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia;
    try {
      const user = userEvent.setup();
      render(<div data-testid="host-dialog" role="dialog" aria-modal="true" className="wb-inspector-panel"
        style={{ position: 'fixed', zIndex: 70 }}>
        <Harness artifacts={[artifact('a', 'a.md'), artifact('b', 'b.md')]} dataSource={source()} />
      </div>);
      await openRow(user, 'a.md');
      await backToList(user);
      await openRow(user, 'b.md');
      const trigger = screen.getByRole('button', { name: /已打开 2 个产物/ });
      await user.click(trigger);
      const switcher = await screen.findByRole('dialog', { name: '已打开的产物' });
      expect(switcher).toHaveAttribute('aria-modal', 'true');
      const sheet = document.querySelector('[data-artifact-switcher="sheet"]');
      expect(sheet).not.toBeNull();
      expect(sheet?.parentElement).toBe(screen.getByTestId('host-dialog'));
      const rows = within(switcher).getAllByRole('listitem');
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(within(row).getAllByRole('button')).toHaveLength(2);
      }
      await waitFor(() => expect(switcher.contains(document.activeElement)).toBe(true));
      await user.tab();
      expect(switcher.contains(document.activeElement)).toBe(true);
      fireEvent.keyDown(window, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '已打开的产物' })).not.toBeInTheDocument());
      await waitFor(() => expect(trigger).toHaveFocus());
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });
});

/**
 * 真实 URL 回传时序：父层 target 由 onSelect 立即更新，但 URL 是异步提交的；
 * URL→target effect 会在 URL 提交前把旧 artifactId 短暂写回（ChatPage 839-848 的形态）。
 * 旧实现下这会把刚关闭的标签重新追加到打开集合末尾。
 */
function UrlLagHarness({ artifacts, dataSource, initial, requestLog }: {
  artifacts: ArtifactReference[];
  dataSource: ArtifactContentDataSource;
  initial?: string;
  requestLog?: string[];
}) {
  const [targetId, setTargetId] = useState<string | undefined>(initial);
  const [urlId, setUrlId] = useState<string | undefined>(initial);
  const pendingUrl = useRef<string | undefined>(undefined);
  // 模拟 URL→target 同步：URL 还没提交时，把旧 artifactId 写回活动目标。
  useEffect(() => {
    if (urlId && urlId !== targetId) setTargetId(urlId);
  }, [targetId, urlId]);
  const commitUrl = () => {
    const next = pendingUrl.current;
    if (!next) return;
    pendingUrl.current = undefined;
    setUrlId(next);
    setTargetId(next);
  };
  return <>
    <button type="button" onClick={commitUrl}>commit-url</button>
    <button
      type="button"
      onClick={() => {
        pendingUrl.current = undefined;
        setUrlId('a');
        setTargetId('a');
      }}
    >external-open-a</button>
    <ArtifactWorkspaceContent
      artifacts={artifacts}
      runOrder={['run-1']}
      runsById={{ 'run-1': run }}
      selectedArtifactId={targetId}
      sessionId="s-1"
      dataSource={dataSource}
      onSelectArtifact={(artifactId) => {
        requestLog?.push(artifactId);
        pendingUrl.current = artifactId;
        setTargetId(artifactId);
      }}
      onClearSelection={() => {
        pendingUrl.current = undefined;
        setUrlId(undefined);
        setTargetId(undefined);
      }}
    />
  </>;
}

function storedTabs(sessionId = 's-1'): Array<{ artifactId: string; viewState?: { mode?: string } }> {
  const raw = window.sessionStorage.getItem(storageKeyForSession(sessionId));
  if (!raw) return [];
  return (JSON.parse(raw) as { tabs?: Array<{ artifactId: string; viewState?: { mode?: string } }> }).tabs ?? [];
}

describe('T-20261214-201 返工（URL 时序 / hydration / 深链 / host 切换）', () => {
  beforeEach(() => { window.sessionStorage.clear(); });

  it('关闭当前在 URL 短暂回退时不会把已关闭标签重新加入；右邻优先', async () => {
    const user = userEvent.setup();
    window.sessionStorage.setItem(storageKeyForSession('s-1'), JSON.stringify({
      version: 1,
      tabs: [
        { runId: 'run-1', artifactId: 'a', openedAt: 1 },
        { runId: 'run-1', artifactId: 'b', openedAt: 2 },
      ],
    }));
    render(<UrlLagHarness
      artifacts={[artifact('a', 'a.md'), artifact('b', 'b.md')]}
      dataSource={source()}
      initial="b"
    />);
    await waitFor(() => expect(visibleTitle()).toBe('b.md'));

    // 切到 a（URL 异步提交，期间 target 会短暂回退到 b）。
    await user.click(screen.getByRole('button', { name: /上一个产物：a\.md/ }));
    await user.click(screen.getByRole('button', { name: 'commit-url' }));
    await waitFor(() => expect(visibleTitle()).toBe('a.md'));

    // 关闭当前 a：应激活右邻 b；URL 回退到 a 的帧不得把 a 重新追加进打开集合。
    await user.click(within(visiblePane()).getByRole('button', { name: '关闭当前产物' }));
    await waitFor(() => expect(visibleTitle()).toBe('b.md'));
    await waitFor(() => expect(storedTabs().map((tab) => tab.artifactId)).toEqual(['b']));
    expect(screen.queryByRole('button', { name: /已打开 2 个产物/ })).not.toBeInTheDocument();
    expect(screen.getByText(/已关闭《a\.md》，当前查看《b\.md》。/)).toBeInTheDocument();

    // URL 真正提交到 b 后仍保持只有一个打开标签。
    await user.click(screen.getByRole('button', { name: 'commit-url' }));
    await waitFor(() => expect(visibleTitle()).toBe('b.md'));
    await waitFor(() => expect(storedTabs().map((tab) => tab.artifactId)).toEqual(['b']));

    // 忽略标记在 selected 稳定后解除：从外部（主对话产物卡/深链）再选 a 应正常重新入集合。
    await waitFor(() => expect(visibleTitle()).toBe('b.md'));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    await user.click(screen.getByRole('button', { name: 'external-open-a' }));
    await waitFor(() => expect(visibleTitle()).toBe('a.md'));
    expect(await screen.findByRole('button', { name: /已打开 2 个产物/ })).toBeInTheDocument();
    expect(storedTabs().map((tab) => tab.artifactId)).toEqual(['b', 'a']);
  });

  it('没有右邻时关闭当前切左邻，URL 回退同样不重新追加', async () => {
    const user = userEvent.setup();
    window.sessionStorage.setItem(storageKeyForSession('s-1'), JSON.stringify({
      version: 1,
      tabs: [
        { runId: 'run-1', artifactId: 'a', openedAt: 1 },
        { runId: 'run-1', artifactId: 'b', openedAt: 2 },
        { runId: 'run-1', artifactId: 'c', openedAt: 3 },
      ],
    }));
    render(<UrlLagHarness
      artifacts={[artifact('a', 'a.md'), artifact('b', 'b.md'), artifact('c', 'c.md')]}
      dataSource={source()}
      initial="c"
    />);
    await waitFor(() => expect(visibleTitle()).toBe('c.md'));

    await user.click(within(visiblePane()).getByRole('button', { name: '关闭当前产物' }));
    await waitFor(() => expect(visibleTitle()).toBe('b.md'));
    await waitFor(() => expect(storedTabs().map((tab) => tab.artifactId)).toEqual(['a', 'b']));
    expect(screen.getByRole('button', { name: /已打开 2 个产物/ })).toBeInTheDocument();
    expect(screen.getByText(/已关闭《c\.md》，当前查看《b\.md》。/)).toBeInTheDocument();
  });

  it('关闭当前释放 12 个上限名额：12→11 后可再打开第 12 个（不再被拒绝）', async () => {
    const user = userEvent.setup();
    const artifacts = Array.from({ length: MAX_OPEN_ARTIFACT_TABS + 1 }, (_, index) => artifact(`art-${index}`, `doc-${index}.md`));
    window.sessionStorage.setItem(storageKeyForSession('s-1'), JSON.stringify({
      version: 1,
      tabs: Array.from({ length: MAX_OPEN_ARTIFACT_TABS }, (_, index) => ({
        runId: 'run-1', artifactId: `art-${index}`, openedAt: index + 1,
      })),
    }));
    render(<UrlLagHarness artifacts={artifacts} dataSource={source()} initial="art-0" />);
    await waitFor(() => expect(visibleTitle()).toBe('doc-0.md'));

    await user.click(within(visiblePane()).getByRole('button', { name: '关闭当前产物' }));
    await waitFor(() => expect(visibleTitle()).toBe('doc-1.md'));
    await waitFor(() => expect(storedTabs()).toHaveLength(MAX_OPEN_ARTIFACT_TABS - 1));

    await user.click(within(visiblePane()).getByRole('button', { name: '全部产物' }));
    await user.click(rowButton('doc-12.md'));
    await waitFor(() => expect(visibleTitle()).toBe('doc-12.md'));
    expect(screen.queryByText('最多同时打开 12 个产物，请先关闭一个。')).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /已打开 12 个产物/ })).toBeInTheDocument();
  });

  it('StrictMode 双挂载：列表态刷新保留打开集合 2→2，不空写 {"tabs":[]}', async () => {
    window.sessionStorage.setItem(storageKeyForSession('s-1'), JSON.stringify({
      version: 1,
      tabs: [
        { runId: 'run-1', artifactId: 'a', openedAt: 1 },
        { runId: 'run-1', artifactId: 'b', openedAt: 2 },
      ],
    }));
    render(<StrictMode>
      <Harness artifacts={[artifact('a', 'a.md'), artifact('b', 'b.md')]} dataSource={source()} />
    </StrictMode>);
    expect(await screen.findByRole('button', { name: /已打开 2 个产物/ })).toBeInTheDocument();
    await waitFor(() => {
      const tabs = storedTabs();
      expect(tabs.map((tab) => tab.artifactId)).toEqual(['a', 'b']);
    });
    // 刷新后持久化结果仍是 2 个标签，不能被首帧空集合覆盖成 {"version":1,"tabs":[]}。
    await waitFor(() => {
      const raw = window.sessionStorage.getItem(storageKeyForSession('s-1')) ?? '';
      expect(raw).not.toBe('{"version":1,"tabs":[]}');
    });
  });

  it('StrictMode 刷新恢复打开集合/活动 URL/轻量 viewState，并提示缺失标签', async () => {
    window.sessionStorage.setItem(storageKeyForSession('s-1'), JSON.stringify({
      version: 1,
      tabs: [
        {
          runId: 'run-1', artifactId: 'a', openedAt: 1,
          viewState: { mode: 'source', zoom: 1, fitWidth: false, expandedPaths: ['$'], wrap: false },
        },
        { runId: 'run-1', artifactId: 'b', openedAt: 2 },
        { runId: 'run-1', artifactId: 'missing', openedAt: 3 },
      ],
    }));
    render(<StrictMode>
      <Harness
        artifacts={[artifact('a', 'a.md'), artifact('b', 'b.md')]}
        dataSource={source({ a: '源码正文 a', b: '正文 b' })}
        selected="a"
      />
    </StrictMode>);

    expect(await screen.findByText('有 1 个上次打开的产物已不在当前会话，已跳过。')).toBeInTheDocument();
    expect(await screen.findByText('源码正文 a')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '源码' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /已打开 2 个产物/ })).toBeInTheDocument();
    await waitFor(() => {
      const raw = window.sessionStorage.getItem(storageKeyForSession('s-1')) ?? '';
      const parsed = JSON.parse(raw) as {
        tabs: Array<{ artifactId: string; viewState?: { mode?: string } }>;
      };
      expect(parsed.tabs.map((tab) => tab.artifactId)).toEqual(['a', 'b']);
      expect(parsed.tabs[0].viewState?.mode).toBe('source');
      expect(raw).not.toContain('missing');
    });
  });

  it('host 卸载再挂载（产物→过程→产物）保留打开集合与持久化', async () => {
    window.sessionStorage.setItem(storageKeyForSession('s-1'), JSON.stringify({
      version: 1,
      tabs: [
        { runId: 'run-1', artifactId: 'a', openedAt: 1, viewState: { mode: 'source' } },
        { runId: 'run-1', artifactId: 'b', openedAt: 2 },
      ],
    }));
    const artifacts = [artifact('a', 'a.md'), artifact('b', 'b.md')];
    const dataSource = source();
    const first = render(<StrictMode>
      <Harness artifacts={artifacts} dataSource={dataSource} sessionId="s-1" />
    </StrictMode>);
    expect(await screen.findByRole('button', { name: /已打开 2 个产物/ })).toBeInTheDocument();
    // host 切到过程：ArtifactWorkspaceContent 卸载。
    first.unmount();
    expect(storedTabs().map((tab) => tab.artifactId)).toEqual(['a', 'b']);
    // host 切回产物：重新挂载，从 sessionStorage 恢复打开集合。
    render(<StrictMode>
      <Harness artifacts={artifacts} dataSource={dataSource} sessionId="s-1" />
    </StrictMode>);
    expect(await screen.findByRole('button', { name: /已打开 2 个产物/ })).toBeInTheDocument();
    await waitFor(() => expect(storedTabs().map((tab) => tab.artifactId)).toEqual(['a', 'b']));
  });

  it('深链 artifactId 缺失时展示说明并回列表，不创建空标签', async () => {
    const hostOnClear = vi.fn();
    render(<StrictMode>
      <ArtifactWorkspaceContent
        artifacts={[artifact('a', 'a.md'), artifact('b', 'b.md')]}
        runOrder={['run-1']}
        runsById={{ 'run-1': run }}
        sessionId="s-1"
        dataSource={source()}
        deepLinkArtifactId="deleted-one"
        onSelectArtifact={vi.fn()}
        onClearSelection={hostOnClear}
      />
    </StrictMode>);
    expect(await screen.findByText('链接的产物不存在或已删除，已返回全部产物。')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '全部产物' })).toBeInTheDocument();
    expect(rowButton('a.md')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /已打开/ })).not.toBeInTheDocument();
    expect(hostOnClear).toHaveBeenCalledOnce();
    expect(window.sessionStorage.getItem(storageKeyForSession('s-1')) ?? '{"tabs":[]}').not.toContain('deleted-one');
  });
});

function mockCompactMatchMedia() {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: query.includes('max-width: 640px'),
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  return () => { window.matchMedia = original; };
}

function storeOpenTabs(artifactIds: string[]) {
  window.sessionStorage.setItem(storageKeyForSession('s-1'), JSON.stringify({
    version: 1,
    tabs: artifactIds.map((artifactId, index) => ({ runId: 'run-1', artifactId, openedAt: index + 1 })),
  }));
}

function switcherRow(dialog: HTMLElement, name: string): HTMLElement {
  const row = within(dialog).getAllByRole('listitem')
    .find((node) => node.querySelector('strong')?.textContent === name);
  if (!row) throw new Error(`找不到切换器行：${name}`);
  return row;
}

describe('T-20261214-213 390 sheet 关闭当前行焦点合同（spec §7.2）', () => {
  beforeEach(() => { window.sessionStorage.clear(); });

  it('390 sheet 3 标签关闭当前行：sheet 保持打开、活动切到右邻、焦点落在右邻行而非文档标题', async () => {
    const restore = mockCompactMatchMedia();
    try {
      const user = userEvent.setup();
      storeOpenTabs(['a', 'b', 'c']);
      render(<div data-testid="host-dialog" role="dialog" aria-modal="true" className="wb-inspector-panel"
        style={{ position: 'fixed', zIndex: 70 }}>
        <Harness
          artifacts={[artifact('a', 'a.md'), artifact('b', 'b.md'), artifact('c', 'c.md')]}
          dataSource={source()}
          selected="b"
        />
      </div>);
      await waitFor(() => expect(visibleTitle()).toBe('b.md'));

      const trigger = screen.getByRole('button', { name: /已打开 3 个产物/ });
      await user.click(trigger);
      let switcher = await screen.findByRole('dialog', { name: '已打开的产物' });
      const currentMain = within(switcherRow(switcher, 'b.md')).getAllByRole('button')[0];
      await waitFor(() => expect(currentMain).toHaveFocus());

      const currentClose = within(switcherRow(switcher, 'b.md')).getAllByRole('button')[1];
      await user.click(currentClose);

      await waitFor(() => expect(visibleTitle()).toBe('c.md'));
      // sheet 仍然打开且仍在宿主 Dialog 内。
      switcher = screen.getByRole('dialog', { name: '已打开的产物' });
      expect(document.querySelector('[data-artifact-switcher="sheet"]')).not.toBeNull();
      expect(document.querySelector('[data-artifact-switcher="sheet"]')?.parentElement)
        .toBe(screen.getByTestId('host-dialog'));
      const rows = within(switcher).getAllByRole('listitem');
      expect(rows).toHaveLength(2);
      expect(rows.map((row) => row.querySelector('strong')?.textContent)).toEqual(['a.md', 'c.md']);
      const nextMain = within(switcherRow(switcher, 'c.md')).getAllByRole('button')[0];
      expect(nextMain).toHaveAttribute('aria-current', 'true');
      await waitFor(() => expect(nextMain).toHaveFocus());
      expect(visibleTitleElement()).not.toHaveFocus();
      expect(document.activeElement).not.toBe(document.body);
      expect(screen.getByText(/已关闭《b\.md》，当前查看《c\.md》。/)).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it('390 sheet 2 标签关闭当前行：单标签降级关闭 sheet、切到左邻并回文档标题', async () => {
    const restore = mockCompactMatchMedia();
    try {
      const user = userEvent.setup();
      storeOpenTabs(['a', 'b']);
      render(<div data-testid="host-dialog" role="dialog" aria-modal="true" className="wb-inspector-panel"
        style={{ position: 'fixed', zIndex: 70 }}>
        <Harness
          artifacts={[artifact('a', 'a.md'), artifact('b', 'b.md')]}
          dataSource={source()}
          selected="b"
        />
      </div>);
      await waitFor(() => expect(visibleTitle()).toBe('b.md'));

      await user.click(screen.getByRole('button', { name: /已打开 2 个产物/ }));
      const switcher = await screen.findByRole('dialog', { name: '已打开的产物' });
      const currentMain = within(switcherRow(switcher, 'b.md')).getAllByRole('button')[0];
      await waitFor(() => expect(currentMain).toHaveFocus());

      await user.click(within(switcherRow(switcher, 'b.md')).getAllByRole('button')[1]);

      await waitFor(() => expect(visibleTitle()).toBe('a.md'));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '已打开的产物' })).not.toBeInTheDocument());
      expect(screen.queryByRole('button', { name: /已打开 \d+ 个产物/ })).not.toBeInTheDocument();
      await waitFor(() => expect(visibleTitleElement()).toHaveFocus());
      expect(screen.getByText(/已关闭《b\.md》，当前查看《a\.md》。/)).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it('390 sheet 关闭全部标签：关闭 sheet 回列表并聚焦列表标题', async () => {
    const restore = mockCompactMatchMedia();
    try {
      const user = userEvent.setup();
      storeOpenTabs(['a', 'b']);
      render(<div data-testid="host-dialog" role="dialog" aria-modal="true" className="wb-inspector-panel"
        style={{ position: 'fixed', zIndex: 70 }}>
        <Harness
          artifacts={[artifact('a', 'a.md'), artifact('b', 'b.md')]}
          dataSource={source()}
          selected="a"
        />
      </div>);
      await waitFor(() => expect(visibleTitle()).toBe('a.md'));

      await user.click(screen.getByRole('button', { name: /已打开 2 个产物/ }));
      const switcher = await screen.findByRole('dialog', { name: '已打开的产物' });
      await user.click(within(switcher).getByRole('button', { name: '关闭全部标签' }));

      const heading = await screen.findByRole('heading', { name: '全部产物' });
      await waitFor(() => expect(screen.queryByRole('dialog', { name: '已打开的产物' })).not.toBeInTheDocument());
      await waitFor(() => expect(heading).toHaveFocus());
      expect(screen.queryByRole('button', { name: /已打开 \d+ 个产物/ })).not.toBeInTheDocument();
      expect(screen.getByText(/已关闭全部产物标签，已返回全部产物。/)).toBeInTheDocument();
    } finally {
      restore();
    }
  });
});
