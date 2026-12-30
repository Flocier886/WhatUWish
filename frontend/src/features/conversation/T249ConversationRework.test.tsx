import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createInitialState, runtimeReducer } from '@/domain/runtime/event-reducer';
import { projectRuntimeOperations } from '@/domain/runtime/runtime-operation';
import type { RunSummary, RuntimeEvent } from '@/domain/runtime/types';
import { ConversationStream } from './ConversationStream';
import { resetToolInlineStoreForTests } from './toolInlineStore';
import { REASONING_FOLD_STORAGE_KEY, resetReasoningFoldStoreForTests } from './reasoningFoldStore';
import { resetConversationExpansionStoreForTests } from './conversationExpansionStore';

const SESSION = 'session-249';
const MANY_SESSION = 'session-249-many';
const RUN_ID = 'run-249';

const baseRun: RunSummary = {
  runId: RUN_ID,
  sessionId: SESSION,
  requestId: 'req-249',
  agentId: 'agent-249',
  task: '核对两个文件（T-249）',
  status: 'COMPLETED',
  startedAt: '2026-12-16T10:00:00.000Z',
  finishedAt: '2026-12-16T10:00:07.800Z',
  summary: '两个文件已核对。',
  isHistorical: true,
};

function at(offsetMs: number, run: RunSummary = baseRun): string {
  return new Date(Date.parse(run.startedAt!) + offsetMs).toISOString();
}

function event<T extends RuntimeEvent['payload']>(
  run: RunSummary, sequence: number, eventType: RuntimeEvent['eventType'], payload: T, offsetMs: number,
): RuntimeEvent {
  return {
    schemaVersion: 'v1', eventId: `${run.runId}-evt-${sequence}`, sequence, eventType, occurredAt: at(offsetMs, run),
    sessionId: run.sessionId, runId: run.runId, requestId: run.requestId, agentId: run.agentId, payload,
  };
}

function visibilityEvents(run: RunSummary = baseRun, index = 0): RuntimeEvent[] {
  return [
    event(run, 1, 'RUN_STARTED', { status: 'RUNNING', task: run.task }, 0),
    event(run, 2, 'LLM_REASONING', {
      llmInvocationId: `llm-249-${index}`, stepNo: 1, scene: 'llm_reasoning',
      text: `思考 ${index + 1} 内容`, durationMs: 800,
    }, 500),
    event(run, 3, 'TOOL_STARTED', {
      toolInvocationId: `op-${index}-a`, toolName: 'workspace_read', status: 'RUNNING', stepNo: 2,
      argumentsSummary: '{"path":"outputs/a.md"}',
    }, 700),
    event(run, 4, 'TOOL_RESULT', {
      toolInvocationId: `op-${index}-a`, toolName: 'workspace_read', status: 'SUCCEEDED', stepNo: 2,
      argumentsSummary: '{"path":"outputs/a.md"}', resultSummary: '读取 1 行', observation: '',
      toolResult: JSON.stringify({ path: 'outputs/a.md', startLine: 1, lineCount: 1, content: `A 行 ${index + 1}` }),
    }, 900),
    event(run, 5, 'TOOL_STARTED', {
      toolInvocationId: `op-${index}-b`, toolName: 'workspace_read', status: 'RUNNING', stepNo: 3,
      argumentsSummary: '{"path":"outputs/b.md"}',
    }, 1100),
    event(run, 6, 'TOOL_RESULT', {
      toolInvocationId: `op-${index}-b`, toolName: 'workspace_read', status: 'SUCCEEDED', stepNo: 3,
      argumentsSummary: '{"path":"outputs/b.md"}', resultSummary: '读取 1 行', observation: '',
      toolResult: JSON.stringify({ path: 'outputs/b.md', startLine: 1, lineCount: 1, content: `B 行 ${index + 1}` }),
    }, 1300),
    event(run, 7, 'LLM_RESPONSE', {
      llmInvocationId: `llm-final-${index}`, stepNo: 4, toolCallCount: 0, scene: 'summary', text: run.summary ?? '回答',
    }, 1900),
    event(run, 8, 'RUN_COMPLETED', { status: 'COMPLETED', summary: run.summary ?? '回答' }, 2000),
  ];
}

function stateWith(events: RuntimeEvent[], run: RunSummary = baseRun) {
  return runtimeReducer(createInitialState(run.sessionId), { type: 'REPLAY_LOADED', run, events });
}

function renderStream(state: ReturnType<typeof stateWith>, runId = RUN_ID) {
  const operationsByRunId = {
    [runId]: projectRuntimeOperations(state.eventsByRunId[runId] ?? [], state.artifactsById),
  };
  return render(<ConversationStream state={state} operationsByRunId={operationsByRunId} />);
}

let restoreRect: (() => void) | undefined;

afterEach(() => {
  restoreRect?.();
  restoreRect = undefined;
});

function makeRect(width: number, height: number, top: number): DOMRect {
  return {
    width, height, top, left: 0, right: width, bottom: top + height, x: 0, y: top,
    toJSON: () => ({}),
  };
}

function makeScroller() {
  const node = document.createElement('div');
  let top = 0;
  Object.defineProperty(node, 'clientHeight', { configurable: true, value: 500 });
  Object.defineProperty(node, 'clientWidth', { configurable: true, value: 600 });
  Object.defineProperty(node, 'scrollHeight', { configurable: true, value: 4000 });
  Object.defineProperty(node, 'scrollTop', {
    configurable: true,
    get: () => top,
    set: (value: number) => { top = Math.max(0, Math.min(3500, value)); },
  });
  node.getBoundingClientRect = () => makeRect(600, 500, 0);
  // jsdom 无布局：给虚拟列表 canvas/行提供稳定的相对几何，避免 scrollMargin 误算为 scrollTop。
  const originalRect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function getRect(this: Element) {
    if (this.classList.contains('conversation-turn-virtual')) return makeRect(600, 3300, -top);
    if (this.classList.contains('conversation-turn-virtual-row')) {
      const index = Number((this as HTMLElement).dataset.index ?? '0');
      return makeRect(600, 220, index * 220 - top);
    }
    return originalRect.call(this);
  };
  const originalOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      if (this.classList.contains('conversation-turn-virtual-row')) return 220;
      return originalOffsetHeight?.get?.call(this) ?? 0;
    },
  });
  restoreRect = () => {
    Element.prototype.getBoundingClientRect = originalRect;
    if (originalOffsetHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', originalOffsetHeight);
  };
  document.body.appendChild(node);
  return {
    node,
    getTop: () => top,
    setTop: (value: number) => { top = value; },
  };
}

function makeManyState(count = 16) {
  let state = createInitialState(MANY_SESSION);
  for (let index = 0; index < count; index += 1) {
    const runId = `run-249-${index}`;
    const startedAtMs = Date.parse('2026-12-16T10:00:00.000Z') + index * 60_000;
    const run: RunSummary = {
      runId, sessionId: MANY_SESSION, requestId: `req-249-${index}`, agentId: 'agent-249',
      task: `第 ${index + 1} 轮问题`, status: 'COMPLETED',
      startedAt: new Date(startedAtMs).toISOString(), finishedAt: new Date(startedAtMs + 2000).toISOString(),
      summary: `第 ${index + 1} 轮回答`, isHistorical: true,
    };
    state = runtimeReducer(state, { type: 'REPLAY_LOADED', run, events: visibilityEvents(run, index) });
  }
  return state;
}

function renderMany(state: ReturnType<typeof makeManyState>, scroller: HTMLElement) {
  const operationsByRunId = Object.fromEntries(Object.keys(state.runsById).map((runId) => [
    runId, projectRuntimeOperations(state.eventsByRunId[runId] ?? [], state.artifactsById),
  ]));
  return render(<ConversationStream state={state} operationsByRunId={operationsByRunId} scrollElement={scroller} />);
}

async function scrollAndWait(scroller: ReturnType<typeof makeScroller>, targetTop: number, expectRunKey: string | null) {
  act(() => {
    scroller.node.dispatchEvent(new WheelEvent('wheel', { deltaY: targetTop === 0 ? -4000 : 4000, bubbles: true }));
    scroller.setTop(targetTop);
    scroller.node.dispatchEvent(new Event('scroll'));
  });
  await waitFor(() => {
    const row = document.querySelector(`[data-turn-key="${expectRunKey ?? 'run-249-0'}"]`);
    if (expectRunKey) expect(row).not.toBeNull();
    else expect(row).toBeNull();
  }, { timeout: 3000 });
}

beforeEach(() => {
  window.localStorage.clear();
  resetToolInlineStoreForTests();
  resetReasoningFoldStoreForTests();
  resetConversationExpansionStoreForTests();
  document.body.innerHTML = '';
});

describe('T-20261216-249 W5 返工：虚拟化卸载重挂可见展开态', () => {
  it('真实虚拟列表回收/重挂后，显式展开的 Run 过程/操作组/工具内联/思考直接恢复可见，无需二次点开', async () => {
    const user = userEvent.setup();
    const state = makeManyState(16);
    const scroller = makeScroller();
    renderMany(state, scroller.node);
    await waitFor(() => expect(scroller.getTop()).toBe(3500));
    await scrollAndWait(scroller, 0, 'run-249-0');

    const firstRow = document.querySelector('[data-turn-key="run-249-0"]') as HTMLElement;
    expect(firstRow).not.toBeNull();
    // 方向 C：多批次终态过程区默认展开显示组头；组默认折叠，操作行不可见。
    expect(within(firstRow).getByRole('button', { name: /收起运行过程/ })).toHaveAttribute('aria-expanded', 'true');
    const heads = within(firstRow).getAllByTestId('batch-head');
    expect(heads).toHaveLength(2);
    expect(heads.every((head) => head.getAttribute('aria-expanded') === 'false')).toBe(true);
    expect(within(firstRow).getByTestId('tool-step-op-0-a')).not.toBeVisible();
    expect(window.localStorage.length).toBe(0);

    const group = heads[0]!;
    await user.click(group);
    expect(group).toHaveAttribute('aria-expanded', 'true');
    const row = within(firstRow).getByTestId('tool-step-op-0-a');
    expect(row).toBeVisible();
    await user.click(row);
    expect(within(firstRow).getByTestId('tool-inline-detail-op-0-a')).toBeInTheDocument();
    const reasoningToggle = within(firstRow).getByTestId('deep-think-toggle');
    expect(reasoningToggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(reasoningToggle);
    expect(reasoningToggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(firstRow).getByRole('region', { name: '深度思考内容' })).toHaveTextContent('思考 1 内容');
    // 仅既有 reasoning 显式选择落 localStorage；run/group/inline 只在内存 keyed store。
    expect(Object.keys(window.localStorage)).toEqual([REASONING_FOLD_STORAGE_KEY]);
    expect(JSON.parse(window.localStorage.getItem(REASONING_FOLD_STORAGE_KEY) ?? '{}')).toEqual({ 'llm-249-0': 'open' });

    // 滚到底部：真实虚拟列表回收第一轮行（DOM 移除），其余行仍挂载。
    await scrollAndWait(scroller, 3500, null);
    expect(document.querySelector('[data-turn-key="run-249-0"]')).toBeNull();

    // 滚回顶部：行重新挂载，显式展开态从内存 keyed store 恢复，无需再次点击。
    await scrollAndWait(scroller, 0, 'run-249-0');
    const restoredRow = document.querySelector('[data-turn-key="run-249-0"]') as HTMLElement;
    expect(within(restoredRow).getByRole('button', { name: /收起运行过程/ })).toHaveAttribute('aria-expanded', 'true');
    expect(within(restoredRow).getAllByTestId('batch-head')[0]).toHaveAttribute('aria-expanded', 'true');
    expect(within(restoredRow).getByTestId('tool-step-op-0-a')).toHaveAttribute('aria-expanded', 'true');
    expect(within(restoredRow).getByTestId('tool-inline-detail-op-0-a')).toHaveTextContent('A 行 1');
    expect(within(restoredRow).getByTestId('deep-think-toggle')).toHaveAttribute('aria-expanded', 'true');
    expect(within(restoredRow).getByRole('region', { name: '深度思考内容' })).toHaveTextContent('思考 1 内容');
    // 同一屏其他未操作的历史 Run 批次组仍保持默认折叠，不被连带展开。
    const secondRow = document.querySelector('[data-turn-key="run-249-1"]') as HTMLElement;
    if (secondRow) {
      expect(within(secondRow).getAllByTestId('batch-head').every((head) => head.getAttribute('aria-expanded') === 'false')).toBe(true);
    }
  });

  it('未显式操作的历史 Run 默认折叠；显式关闭后虚拟列表回收重挂仍保持关闭且不落 localStorage', async () => {
    const user = userEvent.setup();
    const state = makeManyState(16);
    const scroller = makeScroller();
    renderMany(state, scroller.node);
    await waitFor(() => expect(scroller.getTop()).toBe(3500));
    await scrollAndWait(scroller, 0, 'run-249-0');

    const row = document.querySelector('[data-turn-key="run-249-0"]') as HTMLElement;
    expect(within(row).getByRole('button', { name: /收起运行过程/ })).toHaveAttribute('aria-expanded', 'true');
    await user.click(within(row).getByRole('button', { name: /收起运行过程/ }));
    expect(within(row).getByRole('button', { name: /展开运行过程/ })).toHaveAttribute('aria-expanded', 'false');
    expect(window.localStorage.length).toBe(0);

    await scrollAndWait(scroller, 3500, null);
    await scrollAndWait(scroller, 0, 'run-249-0');
    const restoredRow = document.querySelector('[data-turn-key="run-249-0"]') as HTMLElement;
    expect(within(restoredRow).getByRole('button', { name: /展开运行过程/ })).toHaveAttribute('aria-expanded', 'false');
    expect(within(restoredRow).queryByTestId('tool-step-op-0-a')).not.toBeInTheDocument();
    expect(window.localStorage.length).toBe(0);
  });
});

describe('T-20261216-249 W5 返工：Run 摘要时长去重与回放标记', () => {
  it('直接回答只出现一次时长，保留状态与事件数', () => {
    const run: RunSummary = { ...baseRun, isHistorical: false, summary: '直接回答。' };
    const events: RuntimeEvent[] = [
      event(run, 1, 'RUN_STARTED', { status: 'RUNNING', task: run.task }, 0),
      event(run, 2, 'LLM_REASONING', {
        llmInvocationId: 'llm-direct-reasoning', stepNo: 1, scene: 'llm_reasoning', text: '直接作答。', durationMs: 800,
      }, 900),
      event(run, 3, 'LLM_RESPONSE', { llmInvocationId: 'llm-direct-249', stepNo: 1, scene: 'summary', text: '直接回答。' }, 7800),
      event(run, 4, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '直接回答。' }, 7800),
    ];
    render(<ConversationStream state={stateWith(events, run)} />);
    const summary = document.querySelector('[data-run-summary]') as HTMLElement;
    expect(summary).toHaveTextContent('直接回答 · 7.8 s');
    expect(summary).toHaveTextContent('已完成');
    expect(summary).toHaveTextContent('4 条事件');
    expect((summary.textContent ?? '').match(/7\.8 s/g)).toHaveLength(1);
  });

  it('有工具时摘要与披露元信息合计只出现一次时长，保留步数与事件数', () => {
    const run: RunSummary = { ...baseRun, isHistorical: false, summary: '完成。', finishedAt: at(2000) };
    const events: RuntimeEvent[] = [
      event(run, 1, 'RUN_STARTED', { status: 'RUNNING', task: run.task }, 0),
      event(run, 2, 'LLM_RESPONSE', { llmInvocationId: 'llm-tool-249', stepNo: 1, scene: 'react_think', text: '先读取。' }, 500),
      event(run, 3, 'TOOL_STARTED', {
        toolInvocationId: 'op-dur', toolName: 'workspace_read', status: 'RUNNING', stepNo: 2,
        argumentsSummary: '{"path":"outputs/a.md"}',
      }, 700),
      event(run, 4, 'TOOL_RESULT', {
        toolInvocationId: 'op-dur', toolName: 'workspace_read', status: 'SUCCEEDED', stepNo: 2,
        argumentsSummary: '{"path":"outputs/a.md"}', resultSummary: '读取 2 行', observation: '',
        toolResult: JSON.stringify({ path: 'outputs/a.md', lineCount: 2, content: 'A\nB' }),
      }, 1200),
      event(run, 5, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成。' }, 2000),
    ];
    render(<ConversationStream state={stateWith(events, run)} />);
    const summary = document.querySelector('[data-run-summary]') as HTMLElement;
    expect(summary).toHaveTextContent('已完成 2 步 · 1 个操作 · 2.0 s');
    expect(summary).toHaveTextContent('5 条事件');
    expect((summary.textContent ?? '').match(/2\.0 s/g)).toHaveLength(1);
  });

  it('历史 Run 头使用“此运行回放 · 只读”（D-086），不出现旧标记', () => {
    renderStream(stateWith(visibilityEvents()));
    expect(screen.getByText('此运行回放 · 只读')).toBeInTheDocument();
    expect(screen.queryByText('回放 · 只读', { exact: true })).not.toBeInTheDocument();
  });
});
