import { describe, expect, it } from 'vitest';
import { selectSessionRuns } from '@/domain/runtime/selectors';
import type { RunSummary } from '@/domain/runtime/types';
import {
  addCodeComment, buildPromptWithCodeComments, clearCodeCommentsFromComposer, mergeRestoredCodeComments,
  parsePromptCodeComments, parsePromptContexts, removeCodeComment, serializePromptContexts,
  serializedPromptContextsLength, setCodeCommentInComposer, sourceTitleFromPath, updateCodeComment,
  type CodeCommentAttachment,
} from './codeCommentContext';
import {
  addConversationSelection, MAX_PROMPT_CONTEXT_COUNT,
  MAX_PROMPT_CONTEXT_TOTAL_CHARS, visibleRunTask, type ConversationSelectionAttachment,
} from './conversationSelectionContext';
import {
  addWebElementContext, createWebElementAttachment, type WebElementAttachment,
  type WebElementPayload,
} from './webElementContext';

const comment = (
  id: string,
  commentText: string,
  overrides: Partial<CodeCommentAttachment> = {},
): CodeCommentAttachment => ({
  id,
  sourcePath: 'src/demo.ts',
  sourceTitle: 'demo.ts',
  startLine: 12,
  endLine: 15,
  selectedText: 'const a = 1;\nconst b = 2;',
  comment: commentText,
  inComposer: true,
  ...overrides,
});

const selection = (id: string, text: string): ConversationSelectionAttachment => ({ id, text });

describe('codeCommentContext 协议', () => {
  it('序列化与 master 逐字节一致：块标题、File/Side/Lines/Selected text/Comment', () => {
    const attachment = comment('c-1', '这里处理空数组。', { inComposer: undefined });
    const serialized = buildPromptWithCodeComments('请帮我改这里', [attachment]);
    expect(serialized).toBe([
      '请帮我改这里',
      '',
      '# Code comments:',
      '',
      '## Comment 1',
      'File: src/demo.ts',
      'Side: R',
      'Lines: 12-15',
      'Selected text:',
      '```',
      'const a = 1;',
      'const b = 2;',
      '```',
      'Comment:',
      '这里处理空数组。',
    ].join('\n'));
    expect(serialized).not.toContain('inComposer');
    expect(serialized).not.toContain('c-1');
    expect(serialized).not.toContain('sourceTitle');
  });

  it('单行写 Lines: 12，区间写 Lines: 12-15；多条之间空行分隔', () => {
    const single = buildPromptWithCodeComments('', [
      comment('c-1', '单行评论', { startLine: 12, endLine: 12, selectedText: 'const a = 1;', inComposer: undefined }),
      comment('c-2', '区间评论', { startLine: 21, endLine: 24, selectedText: 'export function run() {}', inComposer: undefined }),
    ]);
    expect(single).toContain('Lines: 12\nSelected text:');
    expect(single).toContain('Lines: 21-24\nSelected text:');
    expect(single).toContain('## Comment 1');
    expect(single).toContain('## Comment 2');
    expect(single).toContain('单行评论\n\n## Comment 2');
  });

  it('build/parse 往返保留全部协议字段，选中原文与评论 trim', () => {
    const serialized = buildPromptWithCodeComments('正文', [
      comment('c-1', '  第一条  ', { selectedText: '  const x = 1;  ', inComposer: undefined }),
      comment('c-2', '第二条', { sourcePath: 'src/other.ts', startLine: 3, endLine: 3, selectedText: 'return;', inComposer: undefined }),
    ]);
    const parsed = parsePromptCodeComments(serialized);
    expect(parsed.visibleContent).toBe('正文');
    expect(parsed.codeCommentAttachments).toHaveLength(2);
    expect(parsed.codeCommentAttachments[0]).toMatchObject({
      sourcePath: 'src/demo.ts',
      sourceTitle: 'demo.ts',
      startLine: 12,
      endLine: 15,
      selectedText: 'const x = 1;',
      comment: '第一条',
    });
    expect(parsed.codeCommentAttachments[1]).toMatchObject({
      sourcePath: 'src/other.ts',
      sourceTitle: 'other.ts',
      startLine: 3,
      endLine: 3,
      selectedText: 'return;',
      comment: '第二条',
    });
  });

  it('无评论时返回 trim 后正文；空正文只输出尾块', () => {
    expect(buildPromptWithCodeComments('  正文  ', [])).toBe('正文');
    const tailOnly = buildPromptWithCodeComments('', [comment('c-1', '仅评论', { inComposer: undefined })]);
    expect(tailOnly.startsWith('# Code comments:\n\n## Comment 1\n')).toBe(true);
    expect(parsePromptCodeComments(tailOnly).visibleContent).toBe('');
  });

  it('坏结构整体回退原文（缺失字段/非法行号/块内部分损坏/无块）', () => {
    const noBlock = '普通正文';
    expect(parsePromptCodeComments(noBlock)).toEqual({ visibleContent: noBlock, codeCommentAttachments: [] });

    const missingField = [
      '正文', '', '# Code comments:', '', '## Comment 1', 'File: src/a.ts', 'Side: R', 'Lines: 1-2',
      'Selected text:', '```', 'code', '```',
    ].join('\n');
    expect(parsePromptCodeComments(missingField)).toEqual({
      visibleContent: missingField, codeCommentAttachments: [],
    });

    const badLines = [
      '正文', '', '# Code comments:', '', '## Comment 1', 'File: src/a.ts', 'Side: R', 'Lines: abc',
      'Selected text:', '```', 'code', '```', 'Comment:', '改这里',
    ].join('\n');
    expect(parsePromptCodeComments(badLines)).toEqual({
      visibleContent: badLines, codeCommentAttachments: [],
    });

    const partialBroken = [
      '正文', '', '# Code comments:', '',
      '## Comment 1', 'File: src/a.ts', 'Side: R', 'Lines: 1', 'Selected text:', '```', 'code', '```', 'Comment:', '好的一條',
      '',
      '## Comment 2', 'File: src/b.ts', 'Side: R', 'Lines: 2', 'Selected text:', '```', 'code', '```',
    ].join('\n');
    expect(parsePromptCodeComments(partialBroken)).toEqual({
      visibleContent: partialBroken, codeCommentAttachments: [],
    });
  });
});

describe('serializePromptContexts 顺序与解析', () => {
  it('序列化：正文 → 对话选段 → 代码评论；解析顺序相反', () => {
    const selections = [selection('s-1', '选中一段回答')];
    const comments = [comment('c-1', '这里要改', { inComposer: undefined })];
    const serialized = serializePromptContexts('结合修改', selections, comments);

    const selectIndex = serialized.indexOf('# userselect:');
    const commentIndex = serialized.indexOf('# Code comments:');
    expect(serialized.startsWith('结合修改\n\n# userselect:')).toBe(true);
    expect(commentIndex).toBeGreaterThan(selectIndex);

    const parsed = parsePromptContexts(serialized);
    expect(parsed.visibleContent).toBe('结合修改');
    expect(parsed.conversationSelections).toHaveLength(1);
    expect(parsed.conversationSelections[0].text).toBe('选中一段回答');
    expect(parsed.codeCommentAttachments).toHaveLength(1);
    expect(parsed.codeCommentAttachments[0]).toMatchObject({
      sourcePath: 'src/demo.ts', startLine: 12, endLine: 15, comment: '这里要改',
    });
  });

  it('只有代码评论时也能解析；解析失败整体回退原文', () => {
    const serialized = buildPromptWithCodeComments('', [comment('c-1', '仅评论', { inComposer: undefined })]);
    const parsed = parsePromptContexts(serialized);
    expect(parsed.visibleContent).toBe('');
    expect(parsed.conversationSelections).toEqual([]);
    expect(parsed.codeCommentAttachments).toHaveLength(1);

    const broken = '正文\n\n# Code comments:\n\n## Comment 1\nFile: src/a.ts\n';
    expect(parsePromptContexts(broken)).toEqual({
      visibleContent: broken,
      conversationSelections: [],
      codeCommentAttachments: [],
      webElementAttachments: [],
    });
  });
});

function webElement(selector = '#buy-button'): WebElementAttachment {
  const payload: WebElementPayload = {
    pageUrl: 'https://shop.example.com/autumn',
    pageTitle: '纸白咖啡',
    tagName: 'button',
    selector,
    text: '加入购物车',
    capturedAt: 1,
  };
  return createWebElementAttachment(payload);
}

describe('T-193 web elements 顺序与解析', () => {
  it('序列化：正文 → 选段 → 代码评论 → 网页元素；解析顺序相反', () => {
    const serialized = serializePromptContexts(
      '正文',
      [selection('s-1', '选段')],
      [comment('c-1', '评论')],
      [webElement()],
    );
    const bodyIndex = serialized.indexOf('正文');
    const selectionIndex = serialized.indexOf('# userselect:');
    const codeIndex = serialized.indexOf('# Code comments:');
    const webIndex = serialized.indexOf('# Web page elements:');
    expect(bodyIndex).toBe(0);
    expect(selectionIndex).toBeGreaterThan(bodyIndex);
    expect(codeIndex).toBeGreaterThan(selectionIndex);
    expect(webIndex).toBeGreaterThan(codeIndex);

    const parsed = parsePromptContexts(serialized);
    expect(parsed.visibleContent).toBe('正文');
    expect(parsed.conversationSelections).toHaveLength(1);
    expect(parsed.codeCommentAttachments).toHaveLength(1);
    expect(parsed.webElementAttachments).toHaveLength(1);
    expect(parsed.visibleContent).not.toContain('# Web page elements');
  });

  it('只有网页元素时也能解析；解析失败整体回退原文', () => {
    const serialized = serializePromptContexts('', [], [], [webElement()]);
    const parsed = parsePromptContexts(serialized);
    expect(parsed.visibleContent).toBe('');
    expect(parsed.webElementAttachments).toHaveLength(1);

    const broken = '正文\n\n# Web page elements:\n\n## Element 1\nTitle: 缺 URL 和 Tag\n';
    const fallback = parsePromptContexts(broken);
    expect(fallback.visibleContent).toBe(broken);
    expect(fallback.webElementAttachments).toHaveLength(0);
  });

  it('visibleRunTask 剥除 web 尾块，空正文时给出网页元素计数占位', () => {
    const serialized = serializePromptContexts('', [], [], [webElement(), webElement('#two')]);
    expect(visibleRunTask(serialized)).toEqual({
      text: '2 个网页元素', referenceCount: 0, webElementCount: 2,
    });
    const withBody = serializePromptContexts('按元素调整', [], [], [webElement()]);
    expect(visibleRunTask(withBody)).toEqual({
      text: '按元素调整', referenceCount: 0, webElementCount: 1,
    });
  });

  it('序列化长度预算把网页元素算入三类合计', () => {
    const base = serializePromptContexts('', [], [], [webElement()]).length;
    expect(serializedPromptContextsLength([], [], [webElement()])).toBe(base);
    expect(base).toBeGreaterThan(serializedPromptContextsLength([], [], []));
  });

  it('addWebElementContext 可用完整三类序列化重算字符预算', () => {
    const budget = {
      otherContextCount: 2,
      measureSerializedLength: (next: readonly WebElementAttachment[]) =>
        serializePromptContexts('', [selection('s-1', '选段')], [comment('c-1', '评论')], next).length,
    };
    const accepted = addWebElementContext([], webElement('#accepted'), budget);
    expect(accepted.ok).toBe(true);
  });
});

describe('聚合预算：24 条 / 24k 序列化长度', () => {
  it('第 25 条评论仍保存为注释但不加入输入框，并给出条数原因', () => {
    const current = Array.from({ length: MAX_PROMPT_CONTEXT_COUNT }, (_, index) =>
      comment(`c-${index}`, `第 ${index} 条`));
    const result = addCodeComment(current, [], {
      sourcePath: 'src/demo.ts', startLine: 1, endLine: 1, selectedText: 'x', comment: '第 25 条',
    });
    expect(result.ok).toBe(true);
    expect(result.inComposer).toBe(false);
    expect(result.attachment?.inComposer).toBe(false);
    expect(result.message).toContain('合计最多 24 条');
    expect(result.attachment?.comment).toBe('第 25 条');
  });

  it('对话选段 + 代码评论合并计数 ≤24', () => {
    const current = Array.from({ length: MAX_PROMPT_CONTEXT_COUNT - 1 }, (_, index) =>
      comment(`c-${index}`, `第 ${index} 条`));
    const selections = [selection('s-1', '一段对话')];
    const rejected = addCodeComment(current, selections, {
      sourcePath: 'src/demo.ts', startLine: 1, endLine: 1, selectedText: 'x', comment: '第 25 条',
    });
    expect(rejected.inComposer).toBe(false);
    expect(rejected.message).toContain('合计最多 24 条');

    const selectionRejected = addConversationSelection(selections, { text: '第二段' }, {
      otherContextCount: MAX_PROMPT_CONTEXT_COUNT - 1,
    });
    expect(selectionRejected.ok).toBe(false);
    expect(selectionRejected.message).toContain('合计最多 24 条');
  });

  it('24k 字符预算按空正文序列化尾块长度计算，不是原始文本求和', () => {
    const longComment = 'x'.repeat(MAX_PROMPT_CONTEXT_TOTAL_CHARS - 50);
    // 原始评论长度低于 24,000，但加上协议头/包装后序列化超过 24,000。
    expect(longComment.length).toBeLessThan(MAX_PROMPT_CONTEXT_TOTAL_CHARS);
    const result = addCodeComment([], [], {
      sourcePath: 'src/demo.ts', startLine: 1, endLine: 1, selectedText: 'line', comment: longComment,
    });
    expect(result.ok).toBe(true);
    expect(result.inComposer).toBe(false);
    expect(result.message).toContain('24,000 字符');
    const serializedLength = serializedPromptContextsLength([], [result.attachment!]);
    expect(serializedLength).toBeGreaterThan(MAX_PROMPT_CONTEXT_TOTAL_CHARS);

    // 对话选段 + 代码评论的合并序列化长度同样受 24k 约束。
    const baseSelections = [selection('s-1', 'x'.repeat(100))];
    const baseComments = [comment('c-1', 'y'.repeat(100))];
    const accepted = addCodeComment(baseComments, baseSelections, {
      sourcePath: 'src/demo.ts', startLine: 1, endLine: 1, selectedText: '', comment: '小改动',
    });
    expect(accepted.inComposer).toBe(true);
    const rejected = addCodeComment(baseComments, baseSelections, {
      sourcePath: 'src/demo.ts', startLine: 1, endLine: 1, selectedText: '', comment: 'z'.repeat(MAX_PROMPT_CONTEXT_TOTAL_CHARS),
    });
    expect(rejected.inComposer).toBe(false);
    expect(rejected.message).toContain('24,000 字符');
  });
});

describe('评论状态操作', () => {
  it('更新/删除/移出与重新加入输入框/发送后清空', () => {
    const current = [comment('c-1', '初版')];
    const updated = updateCodeComment(current, [], 'c-1', '  修改后  ');
    expect(updated).toMatchObject({ ok: true, inComposer: true });
    expect(updated.attachment?.comment).toBe('修改后');
    expect(updateCodeComment(current, [], 'c-1', '   ')).toMatchObject({ ok: false });

    expect(removeCodeComment(current, 'c-1')).toEqual([]);
    expect(removeCodeComment(current, 'missing')).toHaveLength(1);

    const removed = setCodeCommentInComposer(current, [], 'c-1', false);
    expect(removed.attachment?.inComposer).toBe(false);
    const added = setCodeCommentInComposer([{ ...current[0], inComposer: false }], [], 'c-1', true);
    expect(added.attachment?.inComposer).toBe(true);

    const cleared = clearCodeCommentsFromComposer(current);
    expect(cleared[0].inComposer).toBe(false);
    expect(cleared[0].comment).toBe('初版');
  });

  it('重新加入输入框超限时拒绝并说明，不删注释', () => {
    const current = Array.from({ length: MAX_PROMPT_CONTEXT_COUNT + 1 }, (_, index) =>
      comment(`c-${index}`, `第 ${index} 条`, { inComposer: index === MAX_PROMPT_CONTEXT_COUNT ? false : true }));
    const result = setCodeCommentInComposer(current, [], `c-${MAX_PROMPT_CONTEXT_COUNT}`, true);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('合计最多 24 条');
    expect(current).toHaveLength(MAX_PROMPT_CONTEXT_COUNT + 1);
  });

  it('编辑已入输入框的评论超限时拒绝（保留草稿由调用方处理）', () => {
    const current = [comment('c-1', 'x'.repeat(MAX_PROMPT_CONTEXT_TOTAL_CHARS - 40))];
    const result = updateCodeComment(current, [], 'c-1', 'y'.repeat(MAX_PROMPT_CONTEXT_TOTAL_CHARS));
    expect(result.ok).toBe(false);
    expect(result.message).toContain('24,000 字符');
  });

  it('协议外 path 兜底文件名用于展示', () => {
    expect(sourceTitleFromPath('src/deep/file.ts')).toBe('file.ts');
  });
});

describe('P2-1 从会话历史 Run 恢复注释', () => {
  const oldComment = comment('old-c', '旧评论文本', {
    id: 'parsed-old', sourcePath: 'src/demo.ts', startLine: 21, endLine: 24,
    selectedText: 'const a = 1;', inComposer: false,
  });
  const newComment = comment('new-c', '新评论文本', {
    id: 'parsed-new', sourcePath: 'src/demo.ts', startLine: 21, endLine: 24,
    selectedText: 'const a = 1;', inComposer: false,
  });

  it('刷新场景：新旧 Run 同锚点只恢复最新 Run 注释，不重复', () => {
    const restored = mergeRestoredCodeComments([], [
      { runId: 'run-1', attachments: [oldComment] },
      { runId: 'run-2', attachments: [newComment] },
    ]);
    expect(restored).toHaveLength(1);
    expect(restored[0].comment).toBe('新评论文本');
    expect(restored[0].inComposer).toBe(false);
    expect(restored[0].id).toContain('run-2');
  });

  it('编辑后重发再刷新：已有旧 restored 注释收敛为最新正文，不并存两条', () => {
    const current: CodeCommentAttachment[] = [{
      ...oldComment,
      id: 'restored-run-run-1-0-parsed-old',
      inComposer: false,
    }];
    const restored = mergeRestoredCodeComments(current, [
      { runId: 'run-1', attachments: [oldComment] },
      { runId: 'run-2', attachments: [newComment] },
    ]);
    expect(restored).toHaveLength(1);
    expect(restored[0].comment).toBe('新评论文本');
    expect(restored[0].id).toContain('run-2');
  });

  it('已有本地发送注释保留 id/inComposer，不被旧 Run 重复追加', () => {
    const local: CodeCommentAttachment[] = [{
      ...newComment,
      id: 'code-comment-local',
      inComposer: false,
    }];
    const restored = mergeRestoredCodeComments(local, [
      { runId: 'run-1', attachments: [oldComment] },
      { runId: 'run-2', attachments: [newComment] },
    ]);
    expect(restored).toHaveLength(1);
    expect(restored[0]).toMatchObject({ id: 'code-comment-local', comment: '新评论文本', inComposer: false });
  });

  it('不同锚点分别保留；无历史注释时保留当前状态', () => {
    const other = comment('other', '另一处', {
      id: 'parsed-other', startLine: 5, endLine: 5, selectedText: 'const b = 2;', inComposer: false,
    });
    const restored = mergeRestoredCodeComments([], [
      { runId: 'run-1', attachments: [oldComment, other] },
    ]);
    expect(restored).toHaveLength(2);
    expect(restored.map((item) => item.comment)).toEqual(['旧评论文本', '另一处']);

    const current = [comment('local', '本地')];
    expect(mergeRestoredCodeComments(current, [])).toEqual(current);
  });

  it('未变化的旧 Run 不把用户已删的注释重新加回，只加入本次变更的 Run', () => {
    const fresh = comment('fresh', '新评论', {
      id: 'parsed-fresh', startLine: 9, endLine: 9, selectedText: 'const c = 3;', inComposer: false,
    });
    const restored = mergeRestoredCodeComments([], [
      { runId: 'run-1', attachments: [oldComment], changed: false },
      { runId: 'run-2', attachments: [fresh], changed: true },
    ]);
    expect(restored).toHaveLength(1);
    expect(restored[0].comment).toBe('新评论');
  });

  const makeRun = (runId: string, task: string, startedAt: string, extra: Partial<RunSummary> = {}): RunSummary => ({
    runId, sessionId: 's-1', requestId: `request-${runId}`, agentId: 'a-1', task,
    status: 'COMPLETED', startedAt, ...extra,
  });

  it('本页前插顺序 [新, 旧] 经 selectSessionRuns 升序后，旧文本不覆盖新文本', () => {
    const oldRun = makeRun('run-old', serializePromptContexts('', [], [oldComment]), '2026-12-14T00:00:00Z');
    const newRun = makeRun('run-new', serializePromptContexts('', [], [newComment]), '2026-12-14T00:01:00Z');
    const ordered = selectSessionRuns({
      activeSessionId: 's-1',
      // 真实 store：RUN_CREATED 前插新 Run，id 数组顺序是 [新, 旧]。
      runIdsBySession: { 's-1': ['run-new', 'run-old'] },
      runsById: { 'run-old': oldRun, 'run-new': newRun },
    });
    expect(ordered.map((run) => run.runId)).toEqual(['run-old', 'run-new']);

    const restored = mergeRestoredCodeComments([], ordered.map((run) => ({
      runId: run.runId,
      attachments: parsePromptContexts(run.task).codeCommentAttachments,
      changed: true,
    })));
    expect(restored).toHaveLength(1);
    expect(restored[0].comment).toBe('新评论文本');
    expect(restored[0].id).toContain('run-new');
  });

  it('isSuperseded 旧 Run 不进入恢复源，已删除评论不会复活', () => {
    const supersededOld = makeRun(
      'run-old', serializePromptContexts('', [], [oldComment]), '2026-12-14T00:00:00Z',
      { isSuperseded: true, supersededByRunId: 'run-new' },
    );
    const editedNew = makeRun(
      'run-new', serializePromptContexts('编辑重发', [], []), '2026-12-14T00:01:00Z',
    );
    const ordered = selectSessionRuns({
      activeSessionId: 's-1',
      runIdsBySession: { 's-1': ['run-new', 'run-old'] },
      runsById: { 'run-old': supersededOld, 'run-new': editedNew },
    });
    expect(ordered.map((run) => run.runId)).toEqual(['run-new']);

    const restored = mergeRestoredCodeComments([], ordered.map((run) => ({
      runId: run.runId,
      attachments: parsePromptContexts(run.task).codeCommentAttachments,
      changed: true,
    })));
    expect(restored).toEqual([]);
  });
});

describe('T-198 三类统一预算：两个方向都不可绕过', () => {
  const bigWebElement = (selector: string): WebElementAttachment => createWebElementAttachment({
    pageUrl: 'https://shop.example.com/autumn',
    pageTitle: '纸白咖啡',
    tagName: 'section',
    selector,
    text: 'x'.repeat(4_000),
    htmlExcerpt: `<section>${'y'.repeat(5_900)}</section>`,
    capturedAt: 1,
  });

  it('先有网页元素再加代码评论：条数合计 24 与字符合计 24k 都拒绝并给统一文案', () => {
    const commentsAtLimit = Array.from({ length: MAX_PROMPT_CONTEXT_COUNT - 1 }, (_, index) =>
      comment(`c-${index}`, `第 ${index} 条`));
    const countRejected = addCodeComment(commentsAtLimit, [], {
      sourcePath: 'src/demo.ts', startLine: 1, endLine: 1, selectedText: 'x', comment: '第 25 条',
    }, { webElements: [webElement('#one')] });
    expect(countRejected.ok).toBe(true);
    expect(countRejected.inComposer).toBe(false);
    expect(countRejected.message).toContain('对话引用、代码评论和网页元素合计最多 24 条');

    const webElements = [bigWebElement('#a'), bigWebElement('#b'), bigWebElement('#c')];
    expect(serializedPromptContextsLength([], [comment('c-1', '小改')], webElements))
      .toBeGreaterThan(MAX_PROMPT_CONTEXT_TOTAL_CHARS);
    const charRejected = addCodeComment([], [], {
      sourcePath: 'src/demo.ts', startLine: 1, endLine: 1, selectedText: 'x', comment: '小改',
    }, { webElements });
    expect(charRejected.ok).toBe(true);
    expect(charRejected.inComposer).toBe(false);
    expect(charRejected.message).toContain('对话引用、代码评论和网页元素合计不能超过 24,000 字符');
  });

  it('先有网页元素再更新/重新加入代码评论：update 与 setInComposer 都计入网页元素', () => {
    const webElements = [bigWebElement('#a'), bigWebElement('#b'), bigWebElement('#c')];
    const existing = [comment('c-1', '小改')];
    const updated = updateCodeComment(existing, [], 'c-1', '再改一版', { webElements });
    expect(updated.ok).toBe(false);
    expect(updated.message).toContain('对话引用、代码评论和网页元素合计不能超过 24,000 字符');

    const hidden = Array.from({ length: MAX_PROMPT_CONTEXT_COUNT - 1 }, (_, index) =>
      comment(`c-${index}`, `第 ${index} 条`, { inComposer: true }));
    hidden.push(comment('c-hidden', '第 25 条', { inComposer: false }));
    const reAdded = setCodeCommentInComposer(hidden, [], 'c-hidden', true, { webElements: [webElement('#one')] });
    expect(reAdded.ok).toBe(false);
    expect(reAdded.message).toContain('对话引用、代码评论和网页元素合计最多 24 条');
  });

  it('先有网页元素再加对话选段：addConversationSelection 计入网页元素条数与完整序列化长度', () => {
    const selections = Array.from({ length: MAX_PROMPT_CONTEXT_COUNT - 1 }, (_, index) =>
      selection(`s-${index}`, `选段 ${index}`));
    const countRejected = addConversationSelection(selections, { text: '第 25 条' }, {
      webElements: [webElement('#one')],
    });
    expect(countRejected.ok).toBe(false);
    expect(countRejected.message).toContain('对话引用、代码评论和网页元素合计最多 24 条');

    const webElements = [bigWebElement('#a'), bigWebElement('#b'), bigWebElement('#c')];
    const charRejected = addConversationSelection([], { text: '再引用一段' }, {
      webElements,
      measureSerializedLength: (next) => serializePromptContexts('', next, [], webElements).length,
    });
    expect(charRejected.ok).toBe(false);
    expect(charRejected.message).toContain('对话引用、代码评论和网页元素合计不能超过 24,000 字符');
  });

  it('先有代码评论/对话选段再加网页元素：addWebElementContext 计入 otherContextCount 与完整序列化长度', () => {
    const countRejected = addWebElementContext([], {
      pageUrl: 'https://shop.example.com/autumn', pageTitle: '纸白咖啡', tagName: 'button',
      selector: '#new', text: '新按钮', capturedAt: 1,
    }, { otherContextCount: MAX_PROMPT_CONTEXT_COUNT });
    expect(countRejected.ok).toBe(false);
    expect(countRejected.message).toContain('对话引用、代码评论和网页元素合计最多 24 条');

    const existingWeb = [bigWebElement('#a'), bigWebElement('#b'), bigWebElement('#c')];
    const charRejected = addWebElementContext(existingWeb, {
      pageUrl: 'https://shop.example.com/autumn', pageTitle: '纸白咖啡', tagName: 'button',
      selector: '#new', text: '新按钮', capturedAt: 1,
    }, {
      otherContextCount: 1,
      measureSerializedLength: (next) => serializePromptContexts(
        '', [selection('s-1', '选段')], [comment('c-1', '评论')], next,
      ).length,
    });
    expect(charRejected.ok).toBe(false);
    expect(charRejected.message).toContain('对话引用、代码评论和网页元素合计不能超过 24,000 字符');
  });
});
