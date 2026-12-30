import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialState, runtimeReducer } from '@/domain/runtime/event-reducer';
import type { RunSummary, RuntimeEvent } from '@/domain/runtime/types';
import {
  buildNarratedProcessFixture, buildOldReplayNoStepFixture, buildRunningSilentProcessFixture,
  buildSilent65ProcessFixture, type ProcessFixture,
} from '@/domain/runtime/__fixtures__/t515-process-flow-fixture';
import { ConversationStream } from './ConversationStream';
import { resetToolInlineStoreForTests } from './toolInlineStore';
import { resetReasoningFoldStoreForTests } from './reasoningFoldStore';
import { resetConversationExpansionStoreForTests } from './conversationExpansionStore';

const scrollIntoView = vi.fn();

beforeEach(() => {
  window.localStorage.clear();
  resetToolInlineStoreForTests();
  resetReasoningFoldStoreForTests();
  resetConversationExpansionStoreForTests();
  scrollIntoView.mockReset();
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true, writable: true, value: scrollIntoView,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function stateOf(fixture: ProcessFixture) {
  return runtimeReducer(createInitialState(fixture.run.sessionId), {
    type: 'REPLAY_LOADED', run: fixture.run, events: fixture.events,
  });
}

function renderFixture(fixture: ProcessFixture) {
  return render(<ConversationStream state={stateOf(fixture)} />);
}

function processRegion(): HTMLElement {
  return screen.getByTestId('process-region');
}

function visibleToolRows(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="tool-step-"]'))
    .filter((element) => !element.closest('[hidden]'));
}

describe('T-20261229-515 方向 C：65 步模型沉默回放（组件）', () => {
  it('默认渲染 64 个折叠组头 + 第 1 步正文 + 终答，0 行可见操作，无轮次编号/说明标签/observation', () => {
    renderFixture(buildSilent65ProcessFixture());

    const summary = screen.getByTestId('run-summary');
    expect(summary).toHaveTextContent('已完成 65 步 · 128 个操作 · 36 个失败 · 446 s');
    expect(summary).toHaveAttribute('aria-expanded', 'true');
    expect(summary).toHaveAttribute('data-run-state', 'completed');
    expect(summary).toHaveTextContent('259 条事件');
    expect(summary).toHaveTextContent('此运行回放 · 只读');
    expect(summary).toHaveAttribute('aria-controls', processRegion().id);

    const heads = within(processRegion()).getAllByTestId('batch-head');
    expect(heads).toHaveLength(64);
    expect(heads.every((head) => head.getAttribute('aria-expanded') === 'false')).toBe(true);
    expect(heads[0]).toHaveAttribute('data-batch-key', 'step-1');
    expect(heads[0]).toHaveTextContent(/^已执行 2 个操作 · 浏览网页 2 次/);
    expect(heads[0]).toHaveAttribute('aria-controls');
    expect(document.getElementById(heads[0]!.getAttribute('aria-controls')!)).not.toBeNull();
    // 65 步夹具每组 2 个操作：折叠组体不挂载，默认 DOM 没有任何工具行。
    expect(visibleToolRows()).toHaveLength(0);
    expect(document.querySelectorAll('[data-testid^="tool-step-"]')).toHaveLength(0);

    const midText = within(processRegion()).getByTestId('mid-text');
    expect(midText).toHaveTextContent('我会用已连接的浏览器搜索 B 站「Java 虚拟线程」教程，然后整理前 5 个视频的信息。');
    expect(midText.querySelector('p')).not.toBeNull();
    expect(midText).not.toHaveTextContent('说明');
    expect(within(processRegion()).queryByTestId('deep-think')).not.toBeInTheDocument();

    const finalAnswer = screen.getByTestId('final-answer');
    expect(finalAnswer.getAttribute('aria-label')).toMatch(/回答$/);
    expect(finalAnswer).toHaveTextContent('已打开 B 站搜索页，但在读取结果时 OpenCLI 报告浏览器连接中断');
    expect(finalAnswer).not.toHaveTextContent('最终回答');
    expect(processRegion().compareDocumentPosition(finalAnswer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const bodyText = document.body.textContent ?? '';
    expect(bodyText).not.toMatch(/第\s*\d+\s*轮/u);
    expect(bodyText).not.toMatch(/第\s*\d+\s*步/u);
    expect(bodyText).not.toContain('说明');
    expect(bodyText).not.toContain('内部观察结果不应展示');
    expect(bodyText).not.toContain('OBSERVATION');
    expect(bodyText).not.toMatch(/\d+\s*%/u);
    expect(screen.queryByRole('list', { name: '执行步骤' })).not.toBeInTheDocument();
  });

  it('失败聚合分类、定位展开、焦点/滚动/公告、Esc 归还焦点，原 T-510 错误不被替换', async () => {
    const user = userEvent.setup();
    renderFixture(buildSilent65ProcessFixture());

    const agg = screen.getByTestId('failure-agg');
    expect(agg).toHaveAttribute('aria-label', '失败原因聚合');
    expect(within(agg).getByText('失败原因')).toBeInTheDocument();
    const pills = within(agg).getAllByTestId('failure-agg-item');
    expect(pills).toHaveLength(6);
    expect(screen.getByRole('button', { name: '元素未找到/隐藏 ×13，查看受影响的批次' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '导航被拒 ×10，查看受影响的批次' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '选择器语法 ×5，查看受影响的批次' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '未知参数 ×2，查看受影响的批次' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '浏览器连接被替换 ×5，查看受影响的批次' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '其他原因 ×1，查看受影响的批次' })).toBeInTheDocument();

    const elementPill = screen.getByRole('button', { name: '元素未找到/隐藏 ×13，查看受影响的批次' });
    await user.click(elementPill);
    expect(elementPill).toHaveAttribute('aria-expanded', 'true');
    const locator = screen.getByRole('region', { name: '元素未找到/隐藏受影响的批次' });
    expect(locator).toHaveTextContent('元素未找到/隐藏 · 13 处');
    const items = within(locator).getAllByTestId('locator-item');
    expect(items).toHaveLength(8);
    expect(locator).toHaveTextContent('仅显示前 8 处，共 13 处');
    const firstItem = items[0]!;
    const targetStep = Number(firstItem.getAttribute('data-locate-step'));
    const targetOp = firstItem.getAttribute('data-locate-op');
    expect(targetStep).toBeGreaterThan(0);
    expect(firstItem).toHaveTextContent(`步骤 ${targetStep}`);
    expect(firstItem).toHaveTextContent('浏览网页 2 次');
    expect(firstItem).toHaveAttribute('title');
    expect(firstItem.getAttribute('title')).toContain('元素不存在或不可见');

    await user.click(firstItem);
    expect(screen.queryByTestId('failure-locator')).not.toBeInTheDocument();
    const targetHead = within(processRegion()).getAllByTestId('batch-head')
      .find((head) => head.getAttribute('data-batch-key') === `step-${targetStep}`)!;
    expect(targetHead).toHaveAttribute('aria-expanded', 'true');
    expect(targetHead).toHaveFocus();
    expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: 'center' }));
    expect(screen.getByTestId('loc-status')).toHaveTextContent(`已定位到步骤 ${targetStep}`);
    expect(screen.getByTestId('loc-status')).toHaveAttribute('aria-live', 'polite');
    const targetBatch = targetHead.closest('li')!;
    expect(targetBatch).toHaveAttribute('data-located', 'true');
    const locatedOp = targetBatch.querySelector(`[data-op-state="FAILED"]`) as HTMLElement;
    expect(locatedOp).toHaveAttribute('data-located', 'true');
    // 失败行直接展示 T-510 原始 errorMessage，而非替换为聚合标签。
    expect(targetBatch.querySelector(`[data-testid="tool-step-${targetOp}"]`)?.closest('li'))
      .toHaveTextContent('元素不存在或不可见');
    expect(targetBatch.querySelector('.opError, [class*="opError"]')).toHaveTextContent('OpenCLI 退出码 1');
    expect(document.body.textContent).not.toContain('内部观察结果不应展示');

    // Esc 关闭定位列表并把焦点还给触发聚合项。
    const navPill = screen.getByRole('button', { name: '导航被拒 ×10，查看受影响的批次' });
    await user.click(navPill);
    expect(navPill).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('region', { name: '导航被拒受影响的批次' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('failure-locator')).not.toBeInTheDocument();
    expect(navPill).toHaveAttribute('aria-expanded', 'false');
    expect(navPill).toHaveFocus();

    // 收起按钮同样归还焦点。
    await user.click(navPill);
    const locator2 = screen.getByRole('region', { name: '导航被拒受影响的批次' });
    await user.click(within(locator2).getByRole('button', { name: '收起' }));
    expect(navPill).toHaveFocus();
  });

  it('只看失败 / 显示全部、跳到终答聚焦、组开合与过程区开合均可用', async () => {
    const user = userEvent.setup();
    renderFixture(buildSilent65ProcessFixture());

    const onlyFailed = screen.getByTestId('only-failed');
    expect(onlyFailed).toHaveTextContent('只看失败');
    expect(onlyFailed).toHaveAttribute('aria-pressed', 'false');
    await user.click(onlyFailed);
    expect(onlyFailed).toHaveTextContent('显示全部');
    expect(onlyFailed).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('仅显示含失败的批次')).toBeInTheDocument();
    expect(within(processRegion()).getAllByTestId('batch-head')).toHaveLength(36);
    expect(within(processRegion()).getByTestId('mid-text')).toBeInTheDocument();
    await user.click(onlyFailed);
    expect(onlyFailed).toHaveTextContent('只看失败');
    expect(within(processRegion()).getAllByTestId('batch-head')).toHaveLength(64);

    // 跳到终答：滚动并聚焦终答 section。
    const jump = screen.getByTestId('jump-to-answer');
    await user.click(jump);
    const finalAnswer = screen.getByTestId('final-answer');
    expect(finalAnswer).toHaveFocus();
    expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: 'start' }));

    // 组头 Enter/Space 展开与收起；展开后两行工具可见，失败行显示原始错误。
    const head = within(processRegion()).getAllByTestId('batch-head')[0]!;
    head.focus();
    await user.keyboard('{Enter}');
    expect(head).toHaveAttribute('aria-expanded', 'true');
    expect(visibleToolRows()).toHaveLength(2);
    await user.keyboard('{Enter}');
    expect(head).toHaveAttribute('aria-expanded', 'false');
    expect(visibleToolRows()).toHaveLength(0);

    // 过程区整体折叠再展开。
    const summary = screen.getByTestId('run-summary');
    await user.click(summary);
    expect(summary).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('process-region')).not.toBeInTheDocument();
    await user.click(summary);
    expect(summary).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('process-region')).toBeInTheDocument();
    expect(window.localStorage.length).toBe(0);
  });
});

describe('T-20261229-515 方向 C：有正文/思考的 8 步夹具（组件）', () => {
  it('思考/正文/工具组自然穿插，思考默认折叠可展开，正文与思考分开，终答独立', async () => {
    const user = userEvent.setup();
    renderFixture(buildNarratedProcessFixture());

    expect(screen.getByTestId('run-summary')).toHaveTextContent('已完成 8 步 · 13 个操作 · 2 个失败 · 58 s');
    const region = processRegion();
    expect(within(region).getAllByTestId('mid-text')).toHaveLength(7);
    const thinks = within(region).getAllByTestId('deep-think');
    expect(thinks).toHaveLength(3);
    expect(within(region).getAllByTestId('batch-head')).toHaveLength(7);
    expect(within(region).getAllByTestId('batch-head').every((head) => head.getAttribute('aria-expanded') === 'false')).toBe(true);
    expect(visibleToolRows()).toHaveLength(0);

    // DOM 顺序与事件 sequence 一致：第 1 步 思考 → 正文 → 工具组。
    const flowList = within(region).getByRole('list', { name: '过程内容' });
    const step1 = Array.from(flowList.children).filter((element) => element.getAttribute('data-step') === '1');
    expect(step1.map((element) => element.getAttribute('data-testid')
      ?? element.querySelector('[data-testid]')?.getAttribute('data-testid')))
      .toEqual(['deep-think', 'mid-text', 'batch-head']);

    const firstThink = thinks[0]!;
    const toggle = within(firstThink).getByTestId('deep-think-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveTextContent('深度思考 · 2.4 s');
    expect(within(firstThink).queryByRole('region', { name: '深度思考内容' })).not.toBeInTheDocument();
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const thinkBody = within(firstThink).getByRole('region', { name: '深度思考内容' });
    expect(thinkBody).toHaveTextContent('先确认浏览器连接与搜索页可访问');
    // 思考原文不进入中间正文。
    const midTexts = within(region).getAllByTestId('mid-text').map((node) => node.textContent ?? '').join('\n');
    expect(midTexts).not.toContain('先确认浏览器连接与搜索页可访问');
    expect(midTexts).toContain('我会先用已连接的浏览器打开 B 站搜索页');

    // 单工具组展开：失败行显示 T-510 原文。
    const step3Head = within(region).getAllByTestId('batch-head')
      .find((head) => head.getAttribute('data-batch-key') === 'step-3')!;
    expect(step3Head).toHaveTextContent('已执行 1 个操作 · 浏览网页 1 次 · 1 失败');
    await user.click(step3Head);
    expect(visibleToolRows()).toHaveLength(1);
    expect(screen.getByTestId('tool-step-t515-narr-s3-op1').closest('li')).toHaveTextContent('选择器语法无效');

    const bodyText = region.textContent ?? '';
    expect(bodyText).not.toContain('说明');
    expect(bodyText).not.toContain('browser');
    expect(bodyText).not.toContain('workspace_write');
    expect(bodyText).not.toContain('workspace_read');
    expect(bodyText).not.toMatch(/第\s*\d+\s*轮/u);
    expect(screen.getByTestId('final-answer')).toHaveTextContent('已整理前 5 个视频的标题');
  });
});

describe('T-20261229-515 方向 C：运行中与旧回放（组件）', () => {
  it('运行中：摘要事实口径、当前组默认展开、历史组折叠、无假终答、自动滚动不抢焦点', async () => {
    const fixedNow = Date.parse('2026-12-29T06:03:12.000Z');
    vi.spyOn(Date, 'now').mockReturnValue(fixedNow);
    const fixture = buildRunningSilentProcessFixture({ nowMs: fixedNow });
    renderFixture(fixture);

    const summary = screen.getByTestId('run-summary');
    expect(summary).toHaveTextContent('运行中 · 已完成 26 步 · 50 个操作 · 14 个失败 · 192 s');
    expect(summary).toHaveAttribute('data-run-state', 'running');
    const live = summary.querySelector('[aria-live="polite"]') as HTMLElement;
    expect(live).toHaveTextContent('运行中 · 已完成 26 步 · 50 个操作 · 14 个失败');
    expect(live).not.toHaveTextContent('192 s');
    expect(document.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);

    const region = processRegion();
    const heads = within(region).getAllByTestId('batch-head');
    expect(heads).toHaveLength(27);
    const current = heads.find((head) => head.getAttribute('aria-current') === 'step')!;
    expect(current).toHaveAttribute('data-batch-key', 'step-27');
    expect(current).toHaveAttribute('aria-expanded', 'true');
    expect(current).toHaveTextContent('正在执行 · 正在调用 浏览网页');
    expect(current).toHaveTextContent('8.6 s');
    expect(heads.filter((head) => head !== current).every((head) => head.getAttribute('aria-expanded') === 'false')).toBe(true);
    const currentBatch = current.closest('li')!;
    expect(currentBatch).toHaveAttribute('data-status', 'executing');
    expect(within(currentBatch).getByTestId('tool-step-t515-run-op-051')).toHaveTextContent('成功');
    expect(within(currentBatch).getByTestId('tool-step-t515-run-op-052')).toHaveTextContent('进行中');
    expect(visibleToolRows()).toHaveLength(2);
    expect(screen.queryByTestId('final-answer')).not.toBeInTheDocument();
    expect(screen.getByTestId('failure-agg')).toBeInTheDocument();
    expect(within(region).queryByText('仅显示含失败的批次')).not.toBeInTheDocument();

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    const scrollCall = scrollIntoView.mock.calls.at(-1);
    expect(scrollCall?.[0]).toMatchObject({ block: 'center', behavior: 'auto' });
    expect(current).not.toHaveFocus();
    expect(document.body.textContent).not.toContain('内部观察结果不应展示');
  });

  it('旧回放无 stepNo：降级说明 + 操作列表，无新工具组/失败聚合/步数，T-510 原因仍可见', async () => {
    const user = userEvent.setup();
    renderFixture(buildOldReplayNoStepFixture());

    const summary = screen.getByTestId('run-summary');
    expect(summary).toHaveTextContent('已完成 6 个操作 · 1 个失败 · 21 s');
    expect(summary).not.toHaveTextContent(/步|轮/u);
    expect(summary).not.toHaveTextContent('第 0 轮');
    const region = processRegion();
    const note = within(region).getByRole('note');
    expect(note).toHaveTextContent('这段回放没有轮次信息，按操作列表显示');
    expect(within(region).queryByTestId('batch-head')).not.toBeInTheDocument();
    expect(within(region).queryByTestId('failure-agg')).not.toBeInTheDocument();
    expect(within(region).queryByTestId('only-failed')).not.toBeInTheDocument();
    expect(within(region).queryByTestId('deep-think')).not.toBeInTheDocument();
    expect(within(region).getAllByText('我先看一下工作区文件。')).toHaveLength(1);
    expect(within(region).getAllByText('现在读取目标页面。')).toHaveLength(1);
    // 旧操作列表保留连续分组；展开后失败行显示原始 T-510 errorMessage。
    const oldGroups = within(region).getAllByTestId('tool-group');
    expect(oldGroups).toHaveLength(2);
    await user.click(oldGroups[1]!);
    expect(region).toHaveTextContent("unknown option '-f'");
    expect(visibleToolRows()).toHaveLength(4);
    expect(document.body.textContent).not.toContain('内部观察结果不应展示');
    expect(document.body.textContent).not.toMatch(/第\s*0\s*轮/u);
  });

  it('失败与取消状态摘要使用事实口径，不把失败/停止写成完成', async () => {
    const base = Date.parse('2026-12-29T07:00:00.000Z');
    const at = (offset: number) => new Date(base + offset).toISOString();
    const make = (status: RunSummary['status'], events: RuntimeEvent[]) => runtimeReducer(
      createInitialState('session-t515-state'),
      {
        type: 'REPLAY_LOADED',
        run: {
          runId: 'run-t515-state', sessionId: 'session-t515-state', requestId: 'req-t515-state',
          agentId: 'agent-t515', task: '状态摘要', status,
          startedAt: at(0), finishedAt: at(1500), isHistorical: true,
        },
        events,
      },
    );
    const failedEvents: RuntimeEvent[] = [
      { schemaVersion: 'v1', eventId: 's1', sequence: 1, eventType: 'RUN_STARTED', occurredAt: at(0),
        sessionId: 'session-t515-state', runId: 'run-t515-state', requestId: 'req-t515-state', agentId: 'agent-t515',
        payload: { status: 'RUNNING', task: '状态摘要' } },
      { schemaVersion: 'v1', eventId: 's2', sequence: 2, eventType: 'TOOL_STARTED', occurredAt: at(100),
        sessionId: 'session-t515-state', runId: 'run-t515-state', requestId: 'req-t515-state', agentId: 'agent-t515',
        payload: { toolInvocationId: 'op-s1', toolName: 'browser', status: 'RUNNING', stepNo: 1, argumentsSummary: '打开页面' } },
      { schemaVersion: 'v1', eventId: 's3', sequence: 3, eventType: 'TOOL_RESULT', occurredAt: at(700),
        sessionId: 'session-t515-state', runId: 'run-t515-state', requestId: 'req-t515-state', agentId: 'agent-t515',
        payload: { toolInvocationId: 'op-s1', toolName: 'browser', status: 'FAILED', stepNo: 1,
          argumentsSummary: '打开页面', errorCode: 'opencli_execution_failed',
          errorMessage: 'Pre-navigation failed: Navigation rejected', resultSummary: 'Navigation rejected' } },
      { schemaVersion: 'v1', eventId: 's4', sequence: 4, eventType: 'RUN_FAILED', occurredAt: at(1500),
        sessionId: 'session-t515-state', runId: 'run-t515-state', requestId: 'req-t515-state', agentId: 'agent-t515',
        payload: { status: 'FAILED', errorCode: 'react_workflow_execute_failed', errorMessage: '运行失败' } },
    ];
    const { unmount } = render(<ConversationStream state={make('FAILED', failedEvents)} />);
    expect(screen.getByTestId('run-summary')).toHaveTextContent('运行失败 · 已完成 1 步 · 1 个操作 · 1 个失败 · 1.5 s');
    expect(screen.getByTestId('run-summary')).toHaveAttribute('data-run-state', 'failed');
    expect(screen.getByRole('alert')).toHaveTextContent('运行没有完成');
    unmount();

    const cancelledEvents: RuntimeEvent[] = [
      { schemaVersion: 'v1', eventId: 'c1', sequence: 1, eventType: 'RUN_STARTED', occurredAt: at(0),
        sessionId: 'session-t515-state', runId: 'run-t515-state', requestId: 'req-t515-state', agentId: 'agent-t515',
        payload: { status: 'RUNNING', task: '状态摘要' } },
      { schemaVersion: 'v1', eventId: 'c2', sequence: 2, eventType: 'TOOL_STARTED', occurredAt: at(100),
        sessionId: 'session-t515-state', runId: 'run-t515-state', requestId: 'req-t515-state', agentId: 'agent-t515',
        payload: { toolInvocationId: 'op-s2', toolName: 'browser', status: 'RUNNING', stepNo: 1, argumentsSummary: '打开页面' } },
      { schemaVersion: 'v1', eventId: 'c3', sequence: 3, eventType: 'RUN_CANCELLED', occurredAt: at(1500),
        sessionId: 'session-t515-state', runId: 'run-t515-state', requestId: 'req-t515-state', agentId: 'agent-t515',
        payload: { status: 'CANCELLED', message: '用户停止' } },
    ];
    render(<ConversationStream state={make('CANCELLED', cancelledEvents)} />);
    const cancelledSummary = screen.getByTestId('run-summary');
    expect(cancelledSummary).toHaveTextContent('已停止 · 已完成 0 步 · 0 个操作 · 1.5 s');
    expect(cancelledSummary).toHaveAttribute('data-run-state', 'cancelled');
    expect(screen.getByText('已保留已完成的过程与产物，可以继续处理。')).toBeInTheDocument();
    await userEvent.setup().click(cancelledSummary);
    const head = screen.getByTestId('batch-head');
    expect(head).toHaveTextContent('已停止 · 1 个操作 · 浏览网页 1 次');
    expect(head.closest('li')).toHaveAttribute('data-status', 'stopped');
    expect(screen.queryByTestId('final-answer')).not.toBeInTheDocument();
  });
});
