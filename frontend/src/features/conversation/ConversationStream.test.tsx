import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialState, runtimeReducer } from '@/domain/runtime/event-reducer';
import type { LlmResponsePayload, RuntimeEvent } from '@/domain/runtime/types';
import { projectRuntimeOperations } from '@/domain/runtime/runtime-operation';
import { KNOWN_TOOL_NAMES } from '@/domain/runtime/run-timeline';
import { createLiveReplay, historyFailureReplay, historyRuns, historySuccessReplay } from '@/mocks/runtime-fixtures';
import {
  t11Delta, t11LiveRun, t11LlmReasoning, t11LlmResponse, T11_STREAM_INVOCATION,
} from '@/domain/runtime/__fixtures__/t11-llm-stream-events';
import { ConversationStream, DRAFT_INTERACTIVE_DELAY_MS } from './ConversationStream';
import { buildPromptWithConversationSelections } from '@/features/prompt-contexts/conversationSelectionContext';
import { serializePromptContexts } from '@/features/prompt-contexts/codeCommentContext';
import { createWebElementAttachment } from '@/features/prompt-contexts/webElementContext';
import type { UserInputSnapshot } from './user-input';
import { resetToolInlineStoreForTests } from './toolInlineStore';
import { resetReasoningFoldStoreForTests } from './reasoningFoldStore';
import { resetConversationExpansionStoreForTests } from './conversationExpansionStore';

beforeEach(() => {
  window.localStorage.clear();
  resetToolInlineStoreForTests();
  resetReasoningFoldStoreForTests();
  resetConversationExpansionStoreForTests();
});

function operationsFor(state: ReturnType<typeof createInitialState>) {
  const runId = historySuccessReplay.run.runId;
  return { [runId]: projectRuntimeOperations(state.eventsByRunId[runId] ?? [], state.artifactsById) };
}

describe('ConversationStream', () => {
  it('会话读取失败时显示原因，而不是空白欢迎页', () => {
    const state = runtimeReducer(createInitialState('controlled-session'), { type: 'ISSUE_REPORTED', issue: {
      id: 'conversation-1', sessionId: 'controlled-session', message: '无法加载此会话的历史记录。',
    } });
    render(<ConversationStream state={state} />);
    expect(screen.getByRole('alert')).toHaveTextContent('无法加载此会话的历史记录。');
    expect(screen.queryByText('有什么可以一起推进的吗？')).not.toBeInTheDocument();
  });

  it('展开已完成过程后显示人话步骤；行点击展开内联，行尾按钮按需打开检查器', async () => {
    const state = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run: historySuccessReplay.run, events: historySuccessReplay.events });
    const onWorkspaceSelect = vi.fn();
    render(<ConversationStream state={state} operationsByRunId={operationsFor(state)} onWorkspaceSelect={onWorkspaceSelect} />);

    expect(screen.getByText(historySuccessReplay.run.task)).toBeInTheDocument();
    expect(screen.getByText(/已完成反馈汇总/)).toBeInTheDocument();
    // 完成态默认折叠：工具参数和 observation 不进主对话。
    expect(screen.queryByTestId('tool-step-tool-history-1')).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: /展开运行过程/ }));
    expect(screen.getByText(/我会先读取反馈目录/)).toBeInTheDocument();
    expect(screen.queryByText(/pattern=满意度/)).not.toBeInTheDocument();
    expect(screen.queryByText(/48 条反馈中发现 19 条/)).not.toBeInTheDocument();
    expect(onWorkspaceSelect).not.toHaveBeenCalled();
    // 方向 A：行按钮只展开内联详情，不打开检查器。
    await userEvent.setup().click(screen.getByTestId('tool-step-tool-history-1'));
    expect(onWorkspaceSelect).not.toHaveBeenCalled();
    expect(screen.getByTestId('tool-inline-detail-tool-history-1')).toBeInTheDocument();
    // 行尾独立兄弟按钮按需打开唯一检查器 host。
    await userEvent.setup().click(screen.getByTestId('tool-inspect-tool-history-1'));
    expect(onWorkspaceSelect).toHaveBeenCalledWith({ kind: 'operation', runId: 'run-history-success', operationId: 'tool-history-1' });
    expect(screen.queryByText(/artifact:feedback-summary-july/)).not.toBeInTheDocument();
  });

  it('工具行是按钮，aria-expanded/aria-controls 指向行内详情且仅在展开时输出', async () => {
    const state = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run: historySuccessReplay.run, events: historySuccessReplay.events });
    render(<ConversationStream state={state} operationsByRunId={operationsFor(state)} />);
    await userEvent.setup().click(screen.getByRole('button', { name: /展开运行过程/ }));
    const row = screen.getByTestId('tool-step-tool-history-1');
    expect(row.tagName).toBe('BUTTON');
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(row).not.toHaveAttribute('aria-controls');
    expect(row).toHaveAttribute('data-tool-operation-id', 'tool-history-1');

    await userEvent.setup().click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(row).toHaveAttribute('aria-controls', 'tool-inline-detail-tool-history-1');
    expect(document.getElementById('tool-inline-detail-tool-history-1')).not.toBeNull();
  });

  it('T-20261213-167：检查器 host 关闭时不输出悬空 aria-controls，行内详情仍指向真实节点', async () => {
    const state = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run: historySuccessReplay.run, events: historySuccessReplay.events });
    render(<ConversationStream state={state} operationsByRunId={operationsFor(state)}
      workspaceTarget={{ kind: 'operation', runId: historySuccessReplay.run.runId, operationId: 'tool-history-1' }}
      workspaceHostOpen={false} />);
    await userEvent.setup().click(screen.getByRole('button', { name: /展开运行过程/ }));
    const row = screen.getByTestId('tool-step-tool-history-1');
    // 方向 A：aria-controls 只指向主对话内联节点；检查器 host 关闭时不存在指向 host 的断言。
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(row).not.toHaveAttribute('aria-controls');
    await userEvent.setup().click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(row).toHaveAttribute('aria-controls', 'tool-inline-detail-tool-history-1');
    expect(document.getElementById('tool-inline-detail-tool-history-1')).not.toBeNull();
    expect(document.getElementById('tool-detail-tool-history-1')).toBeNull();
  });

  it('only renders messages belonging to the active session', () => {
    let state = runtimeReducer(createInitialState('session-empty'), { type: 'REPLAY_LOADED', run: historySuccessReplay.run, events: historySuccessReplay.events });
    state = runtimeReducer(state, { type: 'SESSION_SELECTED', sessionId: 'session-empty' });
    render(<ConversationStream state={state} />);
    expect(screen.getByRole('heading', { name: '有什么可以一起推进的吗？' })).toBeInTheDocument();
    expect(screen.queryByText(historySuccessReplay.run.task)).not.toBeInTheDocument();
  });

  it('renders one final answer even when process and final events all contain text', () => {
    const state = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run: historySuccessReplay.run, events: historySuccessReplay.events });
    render(<ConversationStream state={state} />);
    expect(screen.getAllByTestId('final-answer')).toHaveLength(1);
    expect(screen.queryByText(/我会先读取反馈目录/)).not.toBeInTheDocument();
    expect(screen.queryByText(/反馈集中在节奏/)).not.toBeInTheDocument();
  });

  it('多轮终答各有唯一可访问名称，保留 data-testid 与正文', () => {
    const first = historyRuns[0];
    const second = historyRuns[1];
    let state = runtimeReducer(createInitialState(first.sessionId), { type: 'REPLAY_LOADED', run: first, events: historySuccessReplay.events });
    state = runtimeReducer(state, { type: 'REPLAY_LOADED', run: second, events: createLiveReplay(second, false).events });
    render(<ConversationStream state={state} />);
    const answers = screen.getAllByTestId('final-answer');
    expect(answers).toHaveLength(2);
    const labels = answers.map((answer) => answer.getAttribute('aria-label'));
    expect(labels).toHaveLength(2);
    expect(new Set(labels)).toEqual(new Set(['第 1 轮回答', '第 2 轮回答']));
    expect(screen.getByRole('region', { name: '第 1 轮回答' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '第 2 轮回答' })).toBeInTheDocument();
    const texts = answers.map((answer) => answer.textContent ?? '');
    expect(texts.some((text) => text.includes('已完成反馈汇总'))).toBe(true);
    expect(texts.some((text) => text.includes('我已经基于可用证据形成结论'))).toBe(true);
  });

  it('终答可直接复制原文并显示结果', async () => {
    const user = userEvent.setup();
    const clipboardWrite = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const state = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run: historySuccessReplay.run, events: historySuccessReplay.events });
    render(<ConversationStream state={state} />);
    await user.click(screen.getByRole('button', { name: '复制回答原文' }));
    expect(clipboardWrite).toHaveBeenCalledWith(expect.stringContaining('已完成反馈汇总'));
    expect(await screen.findByRole('status')).toHaveTextContent('已复制');
    clipboardWrite.mockRestore();
  });

  it('完成态只渲染真实 Artifact 入口，过程默认折叠', () => {
    const state = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run: historySuccessReplay.run, events: historySuccessReplay.events });
    render(<ConversationStream state={state} operationsByRunId={operationsFor(state)} />);
    expect(screen.getByRole('button', { name: /展开运行过程/ })).toHaveAttribute('aria-expanded', 'false');
    const row = screen.getByRole('button', { name: /课程反馈聚合表\.csv[\s\S]*在右侧打开/ });
    expect(row).toHaveAccessibleName(/课程反馈聚合表\.csv[\s\S]*在右侧打开/);
    expect(screen.getAllByRole('button', { name: /在右侧打开/ })).toHaveLength(1);
    expect(row.querySelector('[data-tone="success"] svg')).toBeInTheDocument();
    expect(row).toHaveTextContent('Spreadsheet');
    expect(screen.queryByRole('button', { name: /预览文件|下载文件/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/主产物|交付物/)).not.toBeInTheDocument();
  });

  it('完成态默认折叠过程，用户可展开再看人话步骤', async () => {
    const state = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run: historySuccessReplay.run, events: historySuccessReplay.events });
    render(<ConversationStream state={state} operationsByRunId={operationsFor(state)} />);
    const toggle = screen.getByRole('button', { name: /展开运行过程/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('tool-step-tool-history-1')).not.toBeInTheDocument();
    await userEvent.setup().click(toggle);
    expect(screen.getByTestId('tool-step-tool-history-1')).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });

  it('完成态终答后只保留一行文件入口，点击打开唯一 host 产物 tab', async () => {
    const state = runtimeReducer(createInitialState(), {
      type: 'REPLAY_LOADED', run: historySuccessReplay.run,
      events: historySuccessReplay.events.map((event) => event.eventType === 'ARTIFACT_CREATED'
        ? { ...event, payload: { ...event.payload, previewSupported: true, downloadSupported: true, preview: { kind: 'markdown', schemaVersion: 'v1' } } }
        : event),
    });
    const onWorkspaceSelect = vi.fn();
    render(<ConversationStream state={state} onWorkspaceSelect={onWorkspaceSelect} />);
    const row = screen.getByRole('button', { name: /课程反馈聚合表\.csv[\s\S]*在右侧打开/ });
    expect(screen.getAllByRole('button', { name: /在右侧打开/ })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /预览文件|下载文件/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/主产物|交付物/)).not.toBeInTheDocument();
    await userEvent.setup().click(row);
    expect(onWorkspaceSelect).toHaveBeenCalledWith({ kind: 'artifact', runId: historySuccessReplay.run.runId, artifactId: expect.any(String) });
  });

  it('当前 Run 与 History Replay 复用同一行文件入口', () => {
    const events = historySuccessReplay.events.map((event) => event.eventType === 'ARTIFACT_CREATED'
      ? { ...event, payload: { ...event.payload, previewSupported: true, downloadSupported: true, preview: { kind: 'markdown', schemaVersion: 'v1' } } }
      : event);
    const currentRun = { ...historySuccessReplay.run, status: 'RUNNING' as const, summary: undefined, isHistorical: false };
    let liveState = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run: currentRun });
    events.forEach((event) => { liveState = runtimeReducer(liveState, { type: 'EVENT_RECEIVED', event }); });
    const { unmount } = render(<ConversationStream state={liveState} />);
    expect(screen.getByRole('button', { name: /课程反馈聚合表\.csv[\s\S]*在右侧打开/ })).toBeInTheDocument();
    unmount();

    const replayState = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run: historySuccessReplay.run, events });
    render(<ConversationStream state={replayState} />);
    expect(screen.getByRole('button', { name: /课程反馈聚合表\.csv[\s\S]*在右侧打开/ })).toBeInTheDocument();
  });

  it('取消回放显示中性“已停止”，保留此前回答与产物，不显示失败或完成', () => {
    const cancelledEvent: RuntimeEvent = {
      schemaVersion: 'v1', eventId: 'run-cancelled-1', sequence: 6, eventType: 'RUN_CANCELLED',
      occurredAt: '2026-07-23T00:00:09Z', sessionId: historySuccessReplay.run.sessionId,
      runId: historySuccessReplay.run.runId, requestId: historySuccessReplay.run.requestId,
      agentId: historySuccessReplay.run.agentId, payload: { status: 'CANCELLED', message: '运行已由用户停止' },
    };
    const events = [
      ...historySuccessReplay.events
        .filter((event) => event.eventType !== 'RUN_COMPLETED')
        .map((event) => event.eventType === 'ARTIFACT_CREATED'
          ? { ...event, payload: { ...event.payload, previewSupported: true, downloadSupported: true, preview: { kind: 'markdown', schemaVersion: 'v1' } } }
          : event),
      cancelledEvent,
    ];
    const state = runtimeReducer(createInitialState(), {
      type: 'REPLAY_LOADED',
      run: { ...historySuccessReplay.run, status: 'CANCELLED', summary: undefined },
      events,
    });
    render(<ConversationStream state={state} operationsByRunId={operationsFor(state)} />);

    expect(screen.getByText(/已停止/)).toBeInTheDocument();
    expect(screen.getByText(/已保留已完成的过程与产物/)).toBeInTheDocument();
    expect(screen.queryByText('本次运行未能完成')).not.toBeInTheDocument();
    expect(screen.queryByText('回答已整理完成')).not.toBeInTheDocument();
    expect(screen.getByTestId('partial-result')).toHaveTextContent('反馈集中在节奏、作业反馈和案例关联度');
    expect(screen.getByRole('button', { name: /课程反馈聚合表\.csv[\s\S]*在右侧打开/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '复制目前结果' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /继续这次运行/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '返回对话' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /重试|继续完成/ })).not.toBeInTheDocument();
  });

  it('REPLAY_LOADED 恢复的活跃 Run 仍显示 live 状态（跨路由不出现空档）', () => {
    const run = { ...historySuccessReplay.run, status: 'RUNNING' as const, summary: undefined, finishedAt: undefined };
    const started = historySuccessReplay.events.find((event) => event.eventType === 'RUN_STARTED')!;
    const state = runtimeReducer(createInitialState(run.sessionId), { type: 'REPLAY_LOADED', run, events: [started] });
    expect(state.runsById[run.runId].isHistorical).toBe(true);
    render(<ConversationStream state={state} />);
    expect(screen.getByRole('status')).toHaveTextContent('正在运行');
    expect(screen.getByRole('status')).not.toHaveTextContent('步');
  });

  it('待启动消息按阶段文案展示，并带附件名与状态而非 fileId', () => {
    render(<ConversationStream state={createInitialState('session-pending')} pendingRun={{
      task: '读取附件并总结', stage: 'uploading-attachments',
      attachments: [{ name: 'acceptance-notes.txt', status: '上传中' }],
    }} />);
    expect(screen.getByTestId('pending-run')).toBeInTheDocument();
    expect(screen.getByTestId('pending-run-status')).toHaveTextContent('正在上传附件…');
    expect(screen.getByText('acceptance-notes.txt')).toBeInTheDocument();
    expect(screen.getByText('上传中')).toBeInTheDocument();
    expect(screen.queryByText(/file-|fileId/i)).not.toBeInTheDocument();
  });

  it('shows active feedback before the first model response arrives', () => {
    const run = { ...historySuccessReplay.run, status: 'RUNNING' as const, summary: undefined, isHistorical: false };
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: historySuccessReplay.events[0] });
    render(<ConversationStream state={state} />);
    expect(screen.getByRole('status')).toHaveTextContent('正在运行');
    expect(screen.getByTestId('partial-result')).toHaveTextContent('正在生成回答');
    expect(screen.getByTestId('partial-result')).not.toHaveTextContent('已保留');
    expect(screen.getByTestId('partial-result')).toHaveAttribute('aria-label', '第 1 轮回答');
  });

  it('历史加载但仍在运行时不显示“此运行回放 · 只读”', () => {
    const run = { ...historySuccessReplay.run, status: 'RUNNING' as const, summary: undefined, isHistorical: true };
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    historySuccessReplay.events
      .filter((event) => event.eventType !== 'RUN_COMPLETED')
      .forEach((event) => { state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event }); });
    render(<ConversationStream state={state} operationsByRunId={operationsFor(state)} />);
    expect(screen.getByText(/^运行中/)).toBeInTheDocument();
    expect(screen.queryByText('此运行回放 · 只读')).not.toBeInTheDocument();
  });

  it('本页面创建的 Run 在完成后 replay 对齐，不显示“此运行回放 · 只读”', () => {
    const liveRun = { ...historySuccessReplay.run, status: 'RUNNING' as const, summary: undefined, isHistorical: false };
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run: liveRun });
    historySuccessReplay.events.forEach((event) => { state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event }); });
    state = runtimeReducer(state, {
      type: 'REPLAY_LOADED', run: { ...historySuccessReplay.run, status: 'COMPLETED', isHistorical: true }, events: historySuccessReplay.events,
    });
    render(<ConversationStream state={state} operationsByRunId={operationsFor(state)} />);
    expect(screen.getByRole('button', { name: /已完成 2 步/ })).toBeInTheDocument();
    expect(screen.queryByText('此运行回放 · 只读')).not.toBeInTheDocument();
  });

  it('P2-1：运行摘要按不可断行片段渲染（状态/步数/时长不被拆开）', () => {
    const run = { ...historySuccessReplay.run, status: 'RUNNING' as const, summary: undefined, isHistorical: false };
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    historySuccessReplay.events
      .filter((event) => event.eventType !== 'RUN_COMPLETED')
      .forEach((event) => { state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event }); });
    render(<ConversationStream state={state} operationsByRunId={operationsFor(state)} />);
    const status = screen.getByRole('status');
    const parts = Array.from(status.querySelectorAll('span'))
      .filter((element) => element.className.includes('summaryPart'));
    expect(parts.map((part) => part.textContent)).toEqual(['运行中', ' · 已完成 2 步', ' · 1 个操作']);
  });

  it('运行中默认展开过程，进度只在摘要行表达', () => {
    const run = { ...historySuccessReplay.run, status: 'RUNNING' as const, summary: undefined, isHistorical: false };
    let state = runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run });
    historySuccessReplay.events
      .filter((event) => event.eventType !== 'RUN_COMPLETED')
      .forEach((event) => { state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event }); });
    render(<ConversationStream state={state} operationsByRunId={operationsFor(state)} />);
    const toggle = screen.getByRole('button', { name: /收起运行过程/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('tool-step-tool-history-1')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('运行中 · 已完成 2 步 · 1 个操作');
    expect(screen.queryByText(/第\s*\d+\s*\/\s*\d+\s*步/)).not.toBeInTheDocument();
  });

  describe('S2 阅读流', () => {
    const baseRun = historySuccessReplay.run;
    const runtimeEvent = <T extends RuntimeEvent['payload']>(sequence: number, eventType: RuntimeEvent['eventType'], payload: T): RuntimeEvent<T> => ({
      schemaVersion: 'v1', eventId: `evt-s2-${sequence}`, sequence, eventType,
      occurredAt: `2026-12-04T00:00:0${sequence}Z`, sessionId: baseRun.sessionId, runId: baseRun.runId,
      requestId: baseRun.requestId, agentId: baseRun.agentId, payload,
    });
    const replayState = (run: typeof baseRun, events: RuntimeEvent[]) =>
      runtimeReducer(createInitialState(run.sessionId), { type: 'REPLAY_LOADED', run, events });

    it('完成态最终回答只出现一次，且位于最后一条叙述/工具之后', async () => {
      const state = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run: baseRun, events: historySuccessReplay.events });
      render(<ConversationStream state={state} operationsByRunId={operationsFor(state)} />);
      await userEvent.setup().click(screen.getByRole('button', { name: /展开运行过程/ }));
      const steps = screen.getByRole('list', { name: '过程内容' });
      const answer = screen.getByTestId('final-answer');
      expect(screen.getAllByTestId('final-answer')).toHaveLength(1);
      expect(steps.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(answer).not.toHaveTextContent('最终回答');
      expect(answer).toHaveTextContent('已完成反馈汇总');
    });

    it('工具结果只显示后端 resultSummary，observation 长文本与路径不进入主对话', async () => {
      const observation = '/secret/workspace/outputs/secret.txt\n' + 'x'.repeat(400);
      const completed = { ...baseRun, status: 'COMPLETED' as const, summary: '执行完成。' };
      const state = replayState(completed, [
        runtimeEvent(1, 'RUN_STARTED', { status: 'RUNNING', task: completed.task }),
        runtimeEvent(2, 'TOOL_STARTED', {
          toolInvocationId: 'tool-code', toolName: 'code_execution', status: 'RUNNING', stepNo: 1,
          argumentsSummary: '{"source":"print(42)"}',
        }),
        runtimeEvent(3, 'TOOL_RESULT', {
          toolInvocationId: 'tool-code', toolName: 'code_execution', status: 'SUCCEEDED',
          resultSummary: '执行完成 · 退出码 0 · 42', observation,
          toolResult: JSON.stringify({ stdout: 'FULL_RESULT_ONLY_IN_PANEL' }),
        }),
        runtimeEvent(4, 'LLM_RESPONSE', { llmInvocationId: 'llm-final', stepNo: 2, toolCallCount: 0, text: '执行完成。' }),
        runtimeEvent(5, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '执行完成。' }),
      ]);
      const operations = projectRuntimeOperations(state.eventsByRunId[baseRun.runId], state.artifactsById);
      render(<ConversationStream state={state} operationsByRunId={{ [baseRun.runId]: operations }} />);
      await userEvent.setup().click(screen.getByRole('button', { name: /展开运行过程/ }));
      const card = screen.getByTestId('tool-step-tool-code');
      expect(card).toHaveTextContent('执行完成 · 退出码 0 · 42');
      expect(card).not.toHaveTextContent('/secret/');
      expect(card).not.toHaveTextContent('xxxxxxxxxx');
      expect(card).not.toHaveTextContent('FULL_RESULT_ONLY_IN_PANEL');
    });

    it('Run header 整行只展开/收起过程，不打开检查器', async () => {
      const completed = { ...baseRun, status: 'COMPLETED' as const, summary: '执行完成。' };
      const state = replayState(completed, [
        runtimeEvent(1, 'RUN_STARTED', { status: 'RUNNING', task: completed.task }),
        runtimeEvent(2, 'TOOL_STARTED', { toolInvocationId: 'tool-header', toolName: 'web_search', status: 'RUNNING', stepNo: 1 }),
        runtimeEvent(3, 'TOOL_RESULT', { toolInvocationId: 'tool-header', toolName: 'web_search', status: 'SUCCEEDED', stepNo: 1, resultSummary: '找到 3 个来源', observation: 'ok' }),
        runtimeEvent(4, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '执行完成。' }),
      ]);
      render(<ConversationStream state={state} />);
      const header = screen.getByRole('button', { name: /展开运行过程/ });
      expect(header).toHaveAttribute('aria-expanded', 'false');
      await userEvent.setup().click(header);
      expect(header).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByTestId('tool-step-tool-header')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      await userEvent.setup().click(header);
      expect(header).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByTestId('tool-step-tool-header')).not.toBeInTheDocument();
    });

    it('最终回答回退与过程叙述均不展示协议段或截断 ID', async () => {
      const completed = { ...baseRun, status: 'COMPLETED' as const, summary: '季度复盘.md (ab246fb1..., 86 字节) 已保存。' };
      let state = replayState(completed, [
        runtimeEvent(1, 'RUN_STARTED', { status: 'RUNNING', task: completed.task }),
        runtimeEvent(2, 'TOOL_STARTED', { toolInvocationId: 'tool-save-1', toolName: 'workspace_write', status: 'RUNNING', stepNo: 1 }),
        runtimeEvent(3, 'LLM_RESPONSE', {
          llmInvocationId: 'llm-step-1', stepNo: 1, scene: 'step',
          text: '读取 季度复盘.md (ab246fb1..., 86 字节)。',
        }),
        runtimeEvent(4, 'TOOL_RESULT', {
          toolInvocationId: 'tool-save-1', toolName: 'workspace_write', status: 'SUCCEEDED',
          association: 'PERSISTED', observation: '已写入',
        }),
        // 终态 summary 只剩协议段时必须回退到 run.summary，且回退文本同样清洗。
        runtimeEvent(5, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '$$$ call_:: call_:: call_:: $$$' }),
      ]);
      // Replay 快照本身不带 run.summary；用列表快照恢复回退源，验证终态协议段为空时仍能清洗 run.summary。
      state = runtimeReducer(state, { type: 'RUNS_LOADED', runs: [completed] });
      render(<ConversationStream state={state} />);
      const answer = screen.getByTestId('final-answer');
      expect(answer).toHaveTextContent('季度复盘.md');
      expect(answer).toHaveTextContent('86 字节');
      expect(answer).not.toHaveTextContent('ab246fb1');
      expect(answer).not.toHaveTextContent('$$$');

      await userEvent.setup().click(screen.getByRole('button', { name: /展开运行过程/ }));
      const steps = screen.getByRole('list', { name: '过程内容' });
      expect(steps).toHaveTextContent('季度复盘.md');
      expect(steps).not.toHaveTextContent('ab246fb1');
      expect(steps).not.toHaveTextContent('$$$');
    });

    it('无工具时只显示“直接回答”，不出现步骤行', () => {
      const run = { ...baseRun, summary: '', status: 'COMPLETED' as const };
      const state = replayState(run, [
        runtimeEvent(1, 'RUN_STARTED', { status: 'RUNNING', task: run.task }),
        runtimeEvent(2, 'LLM_RESPONSE', { llmInvocationId: 'llm-direct', scene: 'summary', text: '这是一次直接回答。' }),
        runtimeEvent(3, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '这是一次直接回答。' }),
      ]);
      render(<ConversationStream state={state} />);
      expect(screen.getByText(/^直接回答/)).toBeInTheDocument();
      expect(screen.queryByRole('list', { name: '执行步骤' })).not.toBeInTheDocument();
      expect(screen.getByTestId('final-answer')).toHaveTextContent('这是一次直接回答。');
      expect(screen.queryByText(/\d+ 步/)).not.toBeInTheDocument();
    });

    it('失败态保留已有结果并提供“继续”，不提供假重试', async () => {
      const state = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run: historyFailureReplay.run, events: historyFailureReplay.events });
      const onContinue = vi.fn();
      render(<ConversationStream state={state} operationsByRunId={operationsFor(state)} onContinue={onContinue} />);
      expect(screen.getByText(/运行没有完成/)).toBeInTheDocument();
      expect(screen.getByTestId('partial-result')).toHaveTextContent('我需要先检索本次任务的来源资料');
      expect(screen.getAllByText(/我需要先检索本次任务的来源资料/)).toHaveLength(1);
      expect(screen.queryByRole('button', { name: '查看运行动态' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '返回对话' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '复制目前结果' })).not.toBeInTheDocument();
      await userEvent.setup().click(screen.getByRole('button', { name: /继续/ }));
      expect(onContinue).toHaveBeenCalledWith(historyFailureReplay.run.runId);
      expect(screen.queryByRole('button', { name: /重试|继续完成/ })).not.toBeInTheDocument();
      expect(screen.queryByText(/第\s*\d+\s*\/\s*\d+\s*步/)).not.toBeInTheDocument();
    });

    it('步数上限按 errorCode 渲染结构化分支，不依赖 errorMessage 文案', async () => {
      const run = { ...baseRun, status: 'FAILED' as const, summary: undefined };
      const state = replayState(run, [
        runtimeEvent(1, 'RUN_STARTED', { status: 'RUNNING', task: run.task }),
        runtimeEvent(2, 'LLM_RESPONSE', { llmInvocationId: 'llm-partial', scene: 'react-think', text: '已完成的检索结果。' }),
        runtimeEvent(3, 'RUN_FAILED', {
          status: 'FAILED', errorCode: 'MAX_STEPS_REACHED', errorMessage: '通用失败文案，不含继续指引。',
        }),
      ]);
      const onContinue = vi.fn();
      render(<ConversationStream state={state} onContinue={onContinue} />);
      expect(screen.getByText('已达到本次运行步数上限')).toBeInTheDocument();
      expect(screen.getByText(/发送“继续”可接着做/)).toBeInTheDocument();
      // P2-7：读屏文本在两句之间有标点，视觉仍是两行。
      expect(screen.getByRole('alert').textContent).toContain('已达到本次运行步数上限。已完成的结果已保留');
      expect(screen.queryByText('通用失败文案，不含继续指引。')).not.toBeInTheDocument();
      expect(screen.queryByText('运行没有完成')).not.toBeInTheDocument();
      expect(screen.getByTestId('partial-result')).toHaveTextContent('已完成的检索结果。');
      await userEvent.setup().click(screen.getByRole('button', { name: /继续/ }));
      expect(onContinue).toHaveBeenCalledWith(run.runId);
    });

    it('通用失败保留原文案，不出现步数上限分支', () => {
      const run = { ...baseRun, status: 'FAILED' as const, summary: undefined };
      const state = replayState(run, [
        runtimeEvent(1, 'RUN_STARTED', { status: 'RUNNING', task: run.task }),
        runtimeEvent(2, 'RUN_FAILED', { status: 'FAILED', errorCode: 'TOOL_TIMEOUT', errorMessage: '工具调用超时。' }),
      ]);
      render(<ConversationStream state={state} />);
      expect(screen.getByText('运行没有完成')).toBeInTheDocument();
      expect(screen.getByText('工具调用超时。')).toBeInTheDocument();
      expect(screen.queryByText('已达到本次运行步数上限')).not.toBeInTheDocument();
      expect(screen.queryByText(/发送“继续”可接着做/)).not.toBeInTheDocument();
    });

    it('回放缺终态事件时用 run.error.message 回退失败原因', () => {
      const run = {
        ...baseRun, status: 'FAILED' as const, summary: undefined,
        error: { code: 'TOOL_TIMEOUT', message: '回放快照失败原因。' },
      };
      const state = replayState(run, [
        runtimeEvent(1, 'RUN_STARTED', { status: 'RUNNING', task: run.task }),
        runtimeEvent(2, 'LLM_RESPONSE', { llmInvocationId: 'llm-partial', scene: 'react-think', text: '已保留的片段。' }),
      ]);
      render(<ConversationStream state={state} />);
      expect(screen.getByText('运行没有完成')).toBeInTheDocument();
      expect(screen.getByText('回放快照失败原因。')).toBeInTheDocument();
      expect(screen.getByTestId('partial-result')).toHaveTextContent('已保留的片段。');
    });

    it('未知 presentation 降级为“暂不可展示”，同一操作只出现一次', () => {
      const run = { ...baseRun, summary: '', status: 'RUNNING' as const };
      const progress = (sequence: number) => runtimeEvent(sequence, 'TOOL_PROGRESS', {
        runtimeEventId: `evt-s2-${sequence}`, toolInvocationId: 'tool-unknown', toolName: 'workspace_read',
        stage: 'streaming', status: 'running', message: '阶段更新',
        presentationKind: 'future.presentation.v9', presentationSchemaVersion: '9', presentationData: {},
      });
      const state = replayState(run, [
        runtimeEvent(1, 'RUN_STARTED', { status: 'RUNNING', task: run.task }),
        runtimeEvent(2, 'TOOL_STARTED', { toolInvocationId: 'tool-unknown', toolName: 'workspace_read', status: 'RUNNING' }),
        progress(3),
        progress(4),
      ]);
      render(<ConversationStream state={state} />);
      expect(screen.getAllByText('这部分内容暂不可展示。')).toHaveLength(1);
    });

    it('深度研究不再单独成卡，只作为普通工具行打开 host 过程', async () => {
      const progress = (sequence: number, kind: string, data: Record<string, unknown>) => runtimeEvent(sequence, 'TOOL_PROGRESS', {
        runtimeEventId: `evt-s2-${sequence}`, toolInvocationId: 'tool-deep', toolName: 'deep_search_tool',
        stage: kind, status: 'completed', message: '阶段完成',
        presentationKind: kind, presentationSchemaVersion: '1', presentationData: data,
      });
      const withStages = replayState(baseRun, [
        runtimeEvent(1, 'RUN_STARTED', { status: 'RUNNING', task: baseRun.task }),
        runtimeEvent(2, 'TOOL_STARTED', { toolInvocationId: 'tool-deep', toolName: 'deep_search_tool', status: 'RUNNING' }),
        progress(3, 'deep_search.search_results.v1', { sources: [{ title: '来源 A' }, { title: '来源 B' }] }),
        progress(4, 'deep_search.completed.v1', { researchOutcome: 'evidence_sufficient', evidenceCount: 2 }),
        runtimeEvent(5, 'TOOL_RESULT', { toolInvocationId: 'tool-deep', toolName: 'deep_search_tool', status: 'SUCCEEDED', observation: '' }),
        runtimeEvent(6, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '研究完成。' }),
      ]);
      const { unmount } = render(<ConversationStream state={withStages} />);
      expect(screen.queryByRole('region', { name: /深度研究 ·/ })).not.toBeInTheDocument();
      expect(screen.queryByText('搜索完成')).not.toBeInTheDocument();
      const expand = screen.queryByRole('button', { name: /展开运行过程/ });
      if (expand) await userEvent.setup().click(expand);
      expect(screen.getByText('进行深度研究')).toBeInTheDocument();
      unmount();

      const withoutStages = replayState(baseRun, [
        runtimeEvent(1, 'RUN_STARTED', { status: 'RUNNING', task: baseRun.task }),
        runtimeEvent(2, 'TOOL_STARTED', { toolInvocationId: 'tool-deep', toolName: 'deep_search_tool', status: 'RUNNING' }),
        runtimeEvent(3, 'TOOL_RESULT', { toolInvocationId: 'tool-deep', toolName: 'deep_search_tool', status: 'SUCCEEDED', observation: '' }),
        runtimeEvent(4, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '研究完成。' }),
      ]);
      render(<ConversationStream state={withoutStages} />);
      expect(screen.queryByRole('region', { name: /深度研究 ·/ })).not.toBeInTheDocument();
    });

    it('运行中的深度研究只在工具行显示小 pill，不铺阶段列表', () => {
      const state = replayState({ ...baseRun, status: 'RUNNING', summary: undefined, isHistorical: false }, [
        runtimeEvent(1, 'RUN_STARTED', { status: 'RUNNING', task: baseRun.task }),
        runtimeEvent(2, 'TOOL_STARTED', { toolInvocationId: 'tool-deep', toolName: 'deep_search_tool', status: 'RUNNING' }),
        runtimeEvent(3, 'TOOL_PROGRESS', {
          runtimeEventId: 'evt-s2-3', toolInvocationId: 'tool-deep', toolName: 'deep_search_tool',
          stage: 'deep_search.search_results.v1', status: 'running', message: '阶段更新',
          presentationKind: 'deep_search.search_results.v1', presentationSchemaVersion: '1',
          presentationData: { sources: [{ title: '来源 A' }] },
        }),
      ]);
      render(<ConversationStream state={state} />);
      expect(screen.queryByRole('region', { name: /深度研究 ·/ })).not.toBeInTheDocument();
      expect(screen.queryByText('执行中')).not.toBeInTheDocument();
      expect(screen.getAllByText('进行中').length).toBeGreaterThan(0);
      expect(screen.getByText('进行深度研究')).toBeInTheDocument();
    });

    it('用户消息回显正文与“引用 N 段对话”，不显示序列化尾块', () => {
      const task = buildPromptWithConversationSelections('结合这段回答继续', [
        { id: 'selection-1', text: '被引用的回答', sourceLabel: '第 1 轮 · 助手回答' },
      ]);
      const run = { ...baseRun, task };
      // REPLAY_LOADED 会从 RUN_STARTED.payload.task 恢复任务文本，这里同步为序列化后的任务。
      const events = historySuccessReplay.events.map((event) => event.eventType === 'RUN_STARTED'
        ? { ...event, payload: { ...event.payload, task } }
        : event);
      const state = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run, events });
      render(<ConversationStream state={state} />);

      expect(screen.getByText('结合这段回答继续')).toBeInTheDocument();
      expect(screen.getByTestId('quoted-conversation-count')).toHaveTextContent('引用 1 段对话');
      expect(document.body.textContent).not.toContain('# userselect');
      expect(document.body.textContent).not.toContain('sourceLabel');
    });

    it('T-198 用户消息回显“N 个网页元素”，不显示协议原文/HTML/选择器尾块；回放恢复计数', () => {
      const web = createWebElementAttachment({
        pageUrl: 'https://shop.example.com/autumn',
        pageTitle: '纸白咖啡',
        tagName: 'button',
        role: 'button',
        accessibleName: '加入购物车',
        selector: '#buy-button',
        text: '加入购物车',
        htmlExcerpt: '<button id="buy-button">加入购物车</button>',
        capturedAt: 1,
      });
      const task = serializePromptContexts('按元素调整', [], [], [web]);
      const run = { ...baseRun, task };
      const events = historySuccessReplay.events.map((event) => event.eventType === 'RUN_STARTED'
        ? { ...event, payload: { ...event.payload, task } }
        : event);
      const state = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run, events });
      render(<ConversationStream state={state} />);

      expect(screen.getByText('按元素调整')).toBeInTheDocument();
      expect(screen.getByTestId('web-element-count')).toHaveTextContent('1 个网页元素');
      const text = document.body.textContent ?? '';
      expect(text).not.toContain('# Web page elements');
      expect(text).not.toContain('HTML excerpt');
      expect(text).not.toContain('Selector:');
      expect(text).not.toContain('URL:');
      expect(text).not.toContain('```');
      expect(text).not.toContain('<button');
    });

    it('T-198 空正文 + 仅网页元素：气泡只显示数量占位，不显示协议原文', () => {
      const web = createWebElementAttachment({
        pageUrl: 'https://shop.example.com/autumn', pageTitle: '纸白咖啡', tagName: 'a',
        selector: '#detail', text: '查看详情', capturedAt: 1,
      });
      const task = serializePromptContexts('', [], [], [web]);
      const run = { ...baseRun, task };
      const events = historySuccessReplay.events.map((event) => event.eventType === 'RUN_STARTED'
        ? { ...event, payload: { ...event.payload, task } }
        : event);
      const state = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run, events });
      render(<ConversationStream state={state} />);

      expect(screen.getByTestId('web-element-count')).toHaveTextContent('1 个网页元素');
      const text = document.body.textContent ?? '';
      expect(text).not.toContain('# Web page elements');
      expect(text).not.toContain('Selector:');
    });

    it('用户消息回显正文 + 引用计数 + 代码评论计数，不显示代码评论协议原文', () => {
      const task = serializePromptContexts(
        '按评论修改代码',
        [{ id: 'selection-1', text: '被引用的回答', sourceLabel: '第 1 轮 · 助手回答' }],
        [{
          id: 'c-1', sourcePath: 'src/demo.ts', sourceTitle: 'demo.ts',
          startLine: 21, endLine: 24, selectedText: 'export function run() {}',
          comment: '这里要处理空数组', inComposer: true,
        }],
      );
      const run = { ...baseRun, task };
      const events = historySuccessReplay.events.map((event) => event.eventType === 'RUN_STARTED'
        ? { ...event, payload: { ...event.payload, task } }
        : event);
      const state = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run, events });
      render(<ConversationStream state={state} />);

      expect(screen.getByText('按评论修改代码')).toBeInTheDocument();
      expect(screen.getByTestId('quoted-conversation-count')).toHaveTextContent('引用 1 段对话');
      expect(screen.getByTestId('code-comment-count')).toHaveTextContent('1 条代码评论');
      const text = document.body.textContent ?? '';
      expect(text).not.toContain('# Code comments');
      expect(text).not.toContain('File:');
      expect(text).not.toContain('Side:');
      expect(text).not.toContain('Lines:');
      expect(text).not.toContain('Selected text');
      expect(text).not.toContain('```');
      expect(text).not.toContain('src/demo.ts');
    });

    it('终态列出本轮全部文件，不区分主产物', async () => {
      const run = { ...baseRun, summary: '', status: 'COMPLETED' as const };
      let state = runtimeReducer(createInitialState(run.sessionId), { type: 'RUN_CREATED', run });
      state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: runtimeEvent(1, 'RUN_COMPLETED', {
        status: 'COMPLETED', summary: '完成。', artifactIds: ['artifact-a', 'artifact-b'], primaryArtifactId: 'artifact-a',
      }) });
      const withArtifacts = { ...state, artifactsById: {
        'artifact-a': { artifactId: 'artifact-a', reference: 'ref-a', name: '汇总报告.md', artifactType: 'report', visibility: 'VISIBLE' as const },
        'artifact-b': { artifactId: 'artifact-b', reference: 'ref-b', name: '明细表.csv', artifactType: 'dataset', visibility: 'VISIBLE' as const },
      } };
      const onWorkspaceSelect = vi.fn();
      render(<ConversationStream state={withArtifacts} onWorkspaceSelect={onWorkspaceSelect} />);
      expect(screen.getAllByRole('button', { name: /在右侧打开/ })).toHaveLength(2);
      const reportEntry = screen.getByRole('button', { name: /汇总报告\.md[\s\S]*在右侧打开/ });
      const datasetEntry = screen.getByRole('button', { name: /明细表\.csv[\s\S]*在右侧打开/ });
      expect(reportEntry).toHaveAccessibleName(/汇总报告\.md[\s\S]*在右侧打开/);
      expect(datasetEntry).toHaveAccessibleName(/明细表\.csv[\s\S]*在右侧打开/);
      expect(screen.queryByText(/主产物|交付物/)).not.toBeInTheDocument();
      const user = userEvent.setup();
      await user.click(datasetEntry);
      expect(onWorkspaceSelect).toHaveBeenCalledWith({ kind: 'artifact', runId: baseRun.runId, artifactId: 'artifact-b' });
    });

    it('无工具但有 stepNo=1 时显示“直接回答”，不显示“已完成 1 步”', () => {
      const run = { ...baseRun, status: 'COMPLETED' as const, summary: '直接回答。', isHistorical: false };
      const events = [
        runtimeEvent(1, 'LLM_RESPONSE', { llmInvocationId: 'llm-direct', stepNo: 1, scene: 'summary', text: '直接回答。' }),
        runtimeEvent(2, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '直接回答。' }),
      ];
      const state = runtimeReducer(createInitialState(run.sessionId), { type: 'REPLAY_LOADED', run, events });
      render(<ConversationStream state={state} />);
      expect(screen.getAllByText(/直接回答/).length).toBeGreaterThan(0);
      expect(screen.queryByText(/已完成 1 步/)).not.toBeInTheDocument();
      expect(screen.queryByText(/已完成 1 个操作/)).not.toBeInTheDocument();
    });

    it('无 stepNo 时摘要按“个操作”，不把工具调用数标成“步”', () => {
      const run = { ...baseRun, status: 'COMPLETED' as const, summary: '完成。', isHistorical: false };
      const events = [
        runtimeEvent(1, 'TOOL_RESULT', { toolInvocationId: 'tool-no-step', toolName: 'workspace_grep', status: 'SUCCEEDED', observation: 'ok' }),
        runtimeEvent(2, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成。' }),
      ];
      const state = runtimeReducer(createInitialState(run.sessionId), { type: 'REPLAY_LOADED', run, events });
      render(<ConversationStream state={state} />);
      expect(screen.getByRole('button', { name: /已完成 1 个操作/ })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /已完成 1 步/ })).not.toBeInTheDocument();
    });

    it('主对话可见文本不出现工具名、参数、observation、artifact ID 或内部路径', async () => {
      const state = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run: baseRun, events: historySuccessReplay.events });
      render(<ConversationStream state={state} operationsByRunId={operationsFor(state)} />);
      await userEvent.setup().click(screen.getByRole('button', { name: /展开运行过程/ }));
      const text = document.body.textContent ?? '';
      expect(text).not.toMatch(/web_search|artifact_?id|storageKey|observation/i);
      expect(text).not.toMatch(/art_[0-9a-f]+|file_[0-9a-f]+/i);
      expect(text).not.toMatch(/[0-9a-f]{24,}/i);
      expect(text).not.toMatch(/(^|[\\/])(mnt|tmp|Users|home)[\\/]/i);
      for (const toolName of KNOWN_TOOL_NAMES) expect(text.toLowerCase()).not.toContain(toolName.toLowerCase());
    });

    it('对话流不重复全局目的地入口', () => {
      const state = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run: baseRun, events: historySuccessReplay.events });
      render(<ConversationStream state={state} />);
      expect(screen.queryByRole('link', { name: /打开产物库/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /为报告生成配图/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /上传补充文件/ })).not.toBeInTheDocument();
    });
  });

  describe('HITL 暂停标记', () => {
    const hitlRun = {
      runId: 'run-hitl', sessionId: 'session-hitl', requestId: 'request-hitl', agentId: 'react-runtime',
      task: '统计本月新增用户', status: 'WAITING_USER_INPUT' as const,
      startedAt: '2026-12-01T08:00:00Z', finishedAt: '2026-12-01T08:00:10Z', isHistorical: false,
    };
    const waitingEvent: RuntimeEvent = {
      schemaVersion: 'v1', eventId: 'hitl-waiting', sequence: 1, eventType: 'RUN_WAITING_USER_INPUT',
      occurredAt: '2026-12-01T08:00:10Z', sessionId: hitlRun.sessionId, runId: hitlRun.runId,
      requestId: hitlRun.requestId, agentId: hitlRun.agentId,
      payload: {
        status: 'WAITING_USER_INPUT', message: '等待用户回答', requestId: 'ui_1', kind: 'QUESTION',
        question: '要用哪个口径统计本月新增用户？', options: [{ id: 'opt_1', label: '按注册时间' }], allowFreeText: true,
      },
    };
    const snapshot: UserInputSnapshot = {
      requestId: 'ui_1', runId: hitlRun.runId, sessionId: hitlRun.sessionId, kind: 'QUESTION',
      question: '要用哪个口径统计本月新增用户？', options: [{ id: 'opt_1', label: '按注册时间' }],
      allowFreeText: true, status: 'PENDING', loadState: 'READY', submitting: false,
    };
    const waitingState = () => {
      let state = runtimeReducer(createInitialState(hitlRun.sessionId), {
        type: 'RUN_CREATED', run: { ...hitlRun, status: 'CONNECTING', finishedAt: undefined },
      });
      state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: waitingEvent });
      return state;
    };

    it('等待时只显示暂停标记与问题摘要，回答动作指回下方 Dock', async () => {
      const onFocusUserInput = vi.fn();
      render(<ConversationStream state={waitingState()} userInputsByRunId={{ [hitlRun.runId]: snapshot }}
        onFocusUserInput={onFocusUserInput} />);

      expect(screen.getByText('Agent 已暂停，等待你回答')).toBeInTheDocument();
      expect(screen.getByText('要用哪个口径统计本月新增用户？')).toBeInTheDocument();
      expect(screen.queryByRole('radio')).not.toBeInTheDocument();
      await userEvent.setup().click(screen.getByRole('button', { name: '在下方回答' }));
      expect(onFocusUserInput).toHaveBeenCalled();
    });

    it('已回答且续跑已创建时显示完成事实，不再写“正在继续”', () => {
      render(<ConversationStream state={waitingState()} userInputsByRunId={{
        [hitlRun.runId]: {
          ...snapshot, status: 'ANSWERED', answerOptionId: 'opt_1',
          resumeRequestId: 'resume_1', resumeRunId: 'run-resumed',
        },
      }} onFocusUserInput={vi.fn()} />);

      expect(screen.getByText('已回答：按注册时间')).toBeInTheDocument();
      expect(screen.getByText('回答已提交，后续运行已开始。')).toBeInTheDocument();
      expect(screen.queryByText(/正在继续/)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '在下方回答' })).not.toBeInTheDocument();
      expect(screen.getByText('查看问题与回答')).toBeInTheDocument();
    });

    it('源 Run 仍 WAITING_USER_INPUT 但问题已回答时，摘要显示已回答且不再出现等待文案', () => {
      render(<ConversationStream state={waitingState()} userInputsByRunId={{
        [hitlRun.runId]: {
          ...snapshot, status: 'ANSWERED', answerOptionId: 'opt_1',
          resumeRequestId: 'resume_1', resumeRunId: 'run-resumed',
        },
      }} onFocusUserInput={vi.fn()} />);

      expect(screen.getByText('已回答：按注册时间')).toBeInTheDocument();
      expect(screen.getByText('回答已提交，后续运行已开始。')).toBeInTheDocument();
      expect(screen.getByText('已回答')).toBeInTheDocument();
      expect(screen.queryByText('等待你的回答')).not.toBeInTheDocument();
      expect(screen.queryByText('等待回答')).not.toBeInTheDocument();
      expect(screen.queryByText(/等待结束/)).not.toBeInTheDocument();
    });

    it('问题已过期或已停止时，源 Run WAITING 也不显示等待摘要', () => {
      const view = render(<ConversationStream state={waitingState()} userInputsByRunId={{
        [hitlRun.runId]: { ...snapshot, status: 'EXPIRED' },
      }} />);
      expect(screen.getAllByText('问题已过期').length).toBeGreaterThan(0);
      expect(screen.queryByText('等待你的回答')).not.toBeInTheDocument();
      expect(screen.queryByText('等待回答')).not.toBeInTheDocument();

      view.rerender(<ConversationStream state={waitingState()} userInputsByRunId={{
        [hitlRun.runId]: { ...snapshot, status: 'CANCELLED' },
      }} />);
      expect(screen.getByText('问题已停止')).toBeInTheDocument();
      expect(screen.getByText('该问题已随运行停止')).toBeInTheDocument();
      expect(screen.queryByText('等待你的回答')).not.toBeInTheDocument();
      expect(screen.queryByText('等待回答')).not.toBeInTheDocument();
    });

    it('T-177：已回答的“查看问题与回答”展示全部题目，不只第一题', () => {
      render(<ConversationStream state={waitingState()} userInputsByRunId={{
        [hitlRun.runId]: {
          ...snapshot, status: 'ANSWERED', resumeRequestId: 'resume_1', resumeRunId: 'run-resumed',
          questions: [
            { id: 'scope', header: '统计范围', question: '统计范围取哪一种？',
              options: [{ id: 'all', label: '全部' }], multiSelect: false, allowOther: true },
            { id: 'format', header: '输出格式', question: '最终交付用什么格式？',
              options: [{ id: 'md', label: 'Markdown' }], multiSelect: false, allowOther: true },
          ],
          answers: [
            { questionId: 'scope', optionIds: ['all'] },
            { questionId: 'format', optionIds: ['md'] },
          ],
        },
      }} />);

      expect(screen.getByText(/1\. 统计范围取哪一种？/)).toBeInTheDocument();
      expect(screen.getByText(/2\. 最终交付用什么格式？/)).toBeInTheDocument();
    });

    it('answer 已保存但 resume 未完成时提供“继续运行”，不重复回答', async () => {
      const onResumeUserInput = vi.fn();
      render(<ConversationStream state={waitingState()} userInputsByRunId={{
        [hitlRun.runId]: { ...snapshot, status: 'ANSWERED', answerOptionId: 'opt_1', resumeRequestId: 'resume_1' },
      }} onFocusUserInput={vi.fn()} onResumeUserInput={onResumeUserInput} />);

      expect(screen.getByText('回答已保存，运行没有继续。')).toBeInTheDocument();
      await userEvent.setup().click(screen.getByRole('button', { name: '继续运行' }));
      expect(onResumeUserInput).toHaveBeenCalledWith(hitlRun.runId, 'ui_1');
      expect(screen.queryByRole('button', { name: '提交回答' })).not.toBeInTheDocument();
    });

    it('停止回放不把内部占位文本当作模型正文', () => {
      let state = runtimeReducer(waitingState(), { type: 'EVENT_RECEIVED', event: {
        ...waitingEvent, eventId: 'llm-placeholder', sequence: 2, eventType: 'LLM_RESPONSE',
        payload: { llmInvocationId: 'llm-placeholder', text: '历史记录未保存可展示的模型文本。', scene: 'react-think' },
      } });
      state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: {
        ...waitingEvent, eventId: 'hitl-cancelled', sequence: 3, eventType: 'RUN_CANCELLED',
        payload: { status: 'CANCELLED', message: '用户停止' },
      } });
      render(<ConversationStream state={state} userInputsByRunId={{
        [hitlRun.runId]: { ...snapshot, status: 'CANCELLED' },
      }} />);
      expect(screen.queryByText('历史记录未保存可展示的模型文本。')).not.toBeInTheDocument();
      expect(screen.getByText('该问题已随运行停止')).toBeInTheDocument();
    });

    it('源 Run 停止后暂停标记显示只读问题与选项，不再提供回答入口', () => {
      const state = runtimeReducer(waitingState(), { type: 'EVENT_RECEIVED', event: {
        ...waitingEvent, eventId: 'hitl-cancelled', sequence: 2, eventType: 'RUN_CANCELLED',
        payload: { status: 'CANCELLED', message: '用户停止' },
      } });
      render(<ConversationStream state={state} userInputsByRunId={{
        [hitlRun.runId]: { ...snapshot, status: 'CANCELLED' },
      }} />);
      expect(screen.getByText('该问题已随运行停止')).toBeInTheDocument();
      expect(screen.getByTestId('user-input-history')).toHaveTextContent('要用哪个口径统计本月新增用户？');
      expect(screen.getByTestId('user-input-history')).toHaveTextContent('按注册时间');
      expect(screen.queryByRole('button', { name: '在下方回答' })).not.toBeInTheDocument();
      expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    });

    it('未知 kind 安全降级为普通问题标记，不渲染计划审批交互', () => {
      render(<ConversationStream state={waitingState()} userInputsByRunId={{
        [hitlRun.runId]: { ...snapshot, kind: 'PLAN_APPROVAL' },
      }} onFocusUserInput={vi.fn()} />);
      expect(screen.getByText('Agent 已暂停，等待你回答')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /批准/ })).not.toBeInTheDocument();
    });
  });

  describe('T-11 live streaming', () => {
    const liveState = (events: RuntimeEvent[]) => {
      let state = runtimeReducer(createInitialState(t11LiveRun.sessionId), { type: 'RUN_CREATED', run: t11LiveRun });
      events.forEach((event) => { state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event }); });
      return state;
    };
    const liveTurn = (container: HTMLElement) =>
      container.querySelector<HTMLElement>(`[data-llm-invocation-id="${T11_STREAM_INVOCATION}"]`);
    const failedEvent = (sequence: number): RuntimeEvent => ({
      ...t11Delta(sequence, 1, '占位'),
      eventId: `live:t11-failed-${sequence}`,
      sequence,
      eventType: 'RUN_FAILED',
      payload: { status: 'FAILED', errorMessage: '工具调用超时。' },
    });

    it('中文全角标点加粗在流式与终答一致渲染，不露出 **', () => {
      const events = [t11Delta(1, 1, '**注意：**请检查')];
      const { container, rerender } = render(<ConversationStream state={liveState(events)} />);
      expect(liveTurn(container)?.querySelector('strong')).toHaveTextContent('注意：');
      expect(liveTurn(container)?.textContent).not.toContain('**');

      rerender(<ConversationStream state={liveState([...events, t11LlmResponse(2, '**注意：**请检查')])} />);
      expect(liveTurn(container)?.querySelector('strong')).toHaveTextContent('注意：');
      expect(liveTurn(container)?.textContent).not.toContain('**');
    });

    it('正文 delta 增量增长，最终 LLM_RESPONSE 在同一 DOM 块内权威替换', () => {
      const events = [t11Delta(1, 1, '你好')];
      const { container, rerender } = render(<ConversationStream state={liveState(events)} />);

      expect(liveTurn(container)).toHaveTextContent('你好');
      expect(liveTurn(container)).toHaveAttribute('aria-busy', 'true');
      expect(screen.getByTestId('stream-cursor')).toHaveAttribute('data-motion', 'animated');

      rerender(<ConversationStream state={liveState([...events, t11Delta(2, 2, '，世界')])} />);
      expect(liveTurn(container)).toHaveTextContent('你好，世界');

      const before = liveTurn(container);
      rerender(<ConversationStream state={liveState([...events, t11Delta(2, 2, '，世界'), t11LlmResponse(3, '权威全文')])} />);
      expect(liveTurn(container)).toBe(before);
      expect(liveTurn(container)).toHaveTextContent('权威全文');
      expect(liveTurn(container)).not.toHaveTextContent('你好');
      expect(liveTurn(container)).not.toHaveAttribute('aria-busy');
      expect(screen.queryByTestId('stream-cursor')).not.toBeInTheDocument();
    });

    it('reasoning 只在思考块增长，最终 LLM_REASONING 原地替换并默认收起', async () => {
      const events = [t11Delta(1, 1, '先确认', 'reasoning'), t11Delta(2, 2, ' 价格页。', 'reasoning')];
      const { container, rerender } = render(<ConversationStream state={liveState(events)} />);

      expect(screen.getByText(/深度思考 · 正在思考…/)).toBeInTheDocument();
      expect(liveTurn(container)).toHaveTextContent('先确认 价格页。');
      expect(container.querySelector('[data-llm-invocation-id] [data-testid="stream-cursor"]')).toBeNull();

      const before = liveTurn(container);
      rerender(<ConversationStream state={liveState([...events, t11LlmReasoning(3, '最终思考。')])} />);
      expect(liveTurn(container)).toBe(before);
      expect(screen.getByText(/深度思考 · 已完成/)).toBeInTheDocument();
      expect(screen.getByTestId('reasoning-summary')).toHaveTextContent('最终思考。');
      expect(document.getElementById(`llm-reasoning-${T11_STREAM_INVOCATION}`)).toBeNull();
      await userEvent.setup().click(screen.getByRole('button', { name: /深度思考 · 已完成/ }));
      expect(liveTurn(container)).toHaveTextContent('最终思考。');
    });

    it('aria-live 只有一个状态区域，正文增长不逐 token 播报', () => {
      const { container } = render(<ConversationStream state={liveState([t11Delta(1, 1, '草稿文本')])} />);
      const liveRegions = container.querySelectorAll('[aria-live="polite"]');
      expect(liveRegions).toHaveLength(1);
      expect(liveRegions[0]).toHaveTextContent('正在运行');
      expect(liveRegions[0]).not.toHaveTextContent('草稿文本');
      expect(liveTurn(container)).not.toHaveAttribute('aria-live');
    });

    it('prefers-reduced-motion 下光标静止但仍可见', () => {
      const original = window.matchMedia;
      Object.defineProperty(window, 'matchMedia', {
        configurable: true, writable: true,
        value: vi.fn().mockImplementation((query: string) => ({
          matches: query.includes('reduce'), media: query, onchange: null,
          addEventListener: vi.fn(), removeEventListener: vi.fn(),
          addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
        })),
      });
      try {
        render(<ConversationStream state={liveState([t11Delta(1, 1, '减少动效')])} />);
        expect(screen.getByTestId('stream-cursor')).toHaveAttribute('data-motion', 'reduced');
      } finally {
        Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: original });
      }
    });

    it('运行中草稿不出现 $$$、artifact ID、工具名或内部路径', () => {
      const { container } = render(<ConversationStream state={liveState([
        t11Delta(1, 1, '使用 web_search 查询，正在处理 $$$ call_abc::'),
      ])} />);
      const text = liveTurn(container)?.textContent ?? '';
      expect(text).toContain('搜索网页');
      expect(text).not.toMatch(/\$\$\$|call_/);

      const second = render(<ConversationStream state={liveState([
        t11Delta(1, 1, '使用 web_search 查询 artifact ID art_ab12 outputs/secret/report.md'),
      ])} />);
      const artifactText = liveTurn(second.container)?.textContent ?? '';
      expect(artifactText).not.toMatch(/artifact[\s_-]?id/i);
      expect(artifactText).not.toMatch(/art_[0-9a-f]+/i);
      expect(artifactText).not.toMatch(/outputs[\\/]/i);
      expect(artifactText).toContain('report.md');
    });

    it('工具出现时当前文本段收口，光标移除但已收文本保留', () => {
      const toolStarted: RuntimeEvent = {
        ...t11Delta(2, 1, '占位'),
        eventId: 'live:t11-tool-started',
        sequence: 2,
        eventType: 'TOOL_STARTED',
        payload: {
          toolInvocationId: 'tool-t11-1', parentLlmInvocationId: T11_STREAM_INVOCATION,
          toolName: 'web_search', status: 'RUNNING', stepNo: 2,
        },
      };
      const { container } = render(<ConversationStream state={liveState([
        t11Delta(1, 1, '先说一句'),
        toolStarted,
      ])} />);

      expect(liveTurn(container)).toHaveTextContent('先说一句');
      expect(screen.queryByTestId('stream-cursor')).not.toBeInTheDocument();
      expect(liveTurn(container)).not.toHaveAttribute('aria-busy');
    });

    it('失败终态停止增长并保留已收部分', () => {
      const { container } = render(<ConversationStream state={liveState([
        t11Delta(1, 1, '失败前部分'),
        failedEvent(2),
      ])} />);
      expect(liveTurn(container)).toHaveAttribute('data-llm-stream-state', 'failed');
      expect(liveTurn(container)).toHaveTextContent('失败前部分');
      expect(screen.queryByTestId('stream-cursor')).not.toBeInTheDocument();
    });
  });

  describe('T-158 思考深度与阅读节奏', () => {
    const liveState = (events: RuntimeEvent[]) => events.reduce(
      (state, event) => runtimeReducer(state, { type: 'EVENT_RECEIVED', event }),
      runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run: t11LiveRun }),
    );
    const reasoningEvent = (
      sequence: number,
      text: string,
      patch: { durationMs?: number | null; stepNo?: number; llmInvocationId?: string } = {},
    ): RuntimeEvent => {
      const base = t11LlmReasoning(sequence, text, patch.llmInvocationId);
      return {
        ...base,
        payload: {
          ...(base.payload as LlmResponsePayload),
          ...(patch.durationMs !== undefined ? { durationMs: patch.durationMs } : {}),
          ...(patch.stepNo !== undefined ? { stepNo: patch.stepNo } : {}),
        },
      };
    };

    it('最终 LLM_REASONING 带 durationMs 时显示真实时长与步骤', () => {
      render(<ConversationStream state={liveState([
        reasoningEvent(1, '先核对价格页\n\n**结论：可退**', { durationMs: 12_300, stepNo: 4 }),
      ])} />);

      const toggle = screen.getByRole('button', { name: /深度思考/ });
      expect(toggle).toHaveTextContent('深度思考 · 12.3 s');
      expect(toggle).not.toHaveTextContent('第 4 步');
      expect(screen.getByTestId('reasoning-summary')).toHaveTextContent('结论：可退');
      expect(toggle).not.toHaveTextContent(/0 ms|—/);
    });

    it('缺失 duration 时回退“已完成”，不显示 0/假时长', () => {
      render(<ConversationStream state={liveState([
        reasoningEvent(1, '旧回放思考行', { stepNo: 2 }),
      ])} />);

      const toggle = screen.getByRole('button', { name: /深度思考/ });
      expect(toggle).toHaveTextContent('深度思考 · 已完成');
      expect(toggle).not.toHaveTextContent(/思考 0 ms|思考 —|NaN/);
    });

    it('同一 Run 的多段思考按 llmInvocationId 分块，stepNo 各自可见', () => {
      render(<ConversationStream state={liveState([
        reasoningEvent(1, '第一段思考', { stepNo: 2, llmInvocationId: 'llm-a' }),
        reasoningEvent(2, '第二段思考', { stepNo: 5, llmInvocationId: 'llm-b' }),
      ])} />);

      const blocks = screen.getAllByRole('button', { name: /深度思考/ });
      expect(blocks).toHaveLength(2);
      expect(blocks[0]).toHaveTextContent('深度思考 · 已完成');
      expect(blocks[1]).toHaveTextContent('深度思考 · 已完成');
      expect(blocks[0]).not.toHaveTextContent('第 2 步');
      expect(blocks[1]).not.toHaveTextContent('第 5 步');
      expect(document.querySelectorAll('[data-llm-invocation-id]')).toHaveLength(2);
    });

    it('replay 使用事件时长且无光标/打字动画', async () => {
      const replayRun = { ...t11LiveRun, status: 'COMPLETED' as const, isHistorical: true, finishedAt: '2026-12-06T10:15:40+08:00' };
      const state = runtimeReducer(createInitialState(), {
        type: 'REPLAY_LOADED', run: replayRun,
        events: [reasoningEvent(1, '回放思考。', { durationMs: 2_000, stepNo: 1 })],
      });
      const { container } = render(<ConversationStream state={state} />);
      await userEvent.setup().click(screen.getByRole('button', { name: /展开运行过程/ }));

      expect(screen.getByRole('button', { name: /深度思考/ })).toHaveTextContent('深度思考 · 2 s');
      expect(screen.getByRole('button', { name: /深度思考/ })).not.toHaveTextContent('第 1 步');
      expect(screen.queryByTestId('stream-cursor')).not.toBeInTheDocument();
      expect(container.querySelector('[data-motion="animated"]')).toBeNull();
    });
  });

  describe('T-08 P1-1 失败态可读错误', () => {
    const rawError = '200 OK from POST http://127.0.0.1:18103/v1/chat/completions, but response failed with cause: java.io.IOException: chunked transfer encoding, state: READING_LENGTH';

    it('主对话只显示可读错误与继续入口，原始异常仍保留在事件中', () => {
      const failedRun = {
        ...historyFailureReplay.run,
        status: 'FAILED' as const,
        summary: undefined,
        error: { code: 'react_workflow_execute_failed', message: rawError },
      };
      const failedEvent: RuntimeEvent = {
        schemaVersion: 'v1', eventId: 't08a-failed', sequence: 1, eventType: 'RUN_FAILED',
        occurredAt: '2026-12-06T10:00:00Z', sessionId: failedRun.sessionId,
        runId: failedRun.runId, requestId: failedRun.requestId, agentId: failedRun.agentId,
        payload: { status: 'FAILED', errorCode: 'react_workflow_execute_failed', errorMessage: rawError },
      };
      const state = runtimeReducer(createInitialState(failedRun.sessionId), {
        type: 'REPLAY_LOADED', run: failedRun, events: [failedEvent],
      });
      render(<ConversationStream state={state} />);

      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('上游模型服务连接中断，已完成的内容已保留，可稍后重试。');
      expect(alert).not.toHaveTextContent('http://');
      expect(alert).not.toHaveTextContent('java.io');
      expect(alert).not.toHaveTextContent('chunked');
      expect(screen.getByRole('button', { name: /继续/ })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '返回对话' })).not.toBeInTheDocument();
      // 原始错误不丢失，检查器/运行动态仍可从事件中读取。
      expect(JSON.stringify(state.eventsByRunId[failedRun.runId])).toContain('http://127.0.0.1:18103');
      expect(state.runsById[failedRun.runId].error?.message).toBe(rawError);
    });
  });
  describe('T-08b 过程可观察与终答投影', () => {
    const baseRun = historySuccessReplay.run;
    const ev = <T extends RuntimeEvent['payload']>(sequence: number, eventType: RuntimeEvent['eventType'], payload: T): RuntimeEvent => ({
      schemaVersion: 'v1', eventId: `evt-t08b-${sequence}`, sequence, eventType,
      occurredAt: `2026-12-07T00:00:0${sequence}Z`, sessionId: baseRun.sessionId, runId: baseRun.runId,
      requestId: baseRun.requestId, agentId: baseRun.agentId, payload,
    });
    const liveState = (events: RuntimeEvent[], run = { ...baseRun, status: 'RUNNING' as const, summary: undefined, isHistorical: false }) => {
      let state = runtimeReducer(createInitialState(run.sessionId), { type: 'RUN_CREATED', run });
      events.forEach((event) => { state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event }); });
      return state;
    };

    it('整卡可点击、可聚焦，Enter/Space 展开行内详情；行尾独立按钮打开右侧详情', async () => {
      const state = runtimeReducer(createInitialState(), { type: 'REPLAY_LOADED', run: baseRun, events: historySuccessReplay.events });
      const onWorkspaceSelect = vi.fn();
      render(<ConversationStream state={state} operationsByRunId={operationsFor(state)} onWorkspaceSelect={onWorkspaceSelect} />);
      await userEvent.setup().click(screen.getByRole('button', { name: /展开运行过程/ }));
      expect(screen.queryByRole('button', { name: '明细' })).not.toBeInTheDocument();
      const card = screen.getByTestId('tool-step-tool-history-1');
      card.focus();
      expect(card).toHaveFocus();
      await userEvent.setup().keyboard('{Enter}');
      expect(onWorkspaceSelect).not.toHaveBeenCalled();
      expect(card).toHaveAttribute('aria-expanded', 'true');
      await userEvent.setup().keyboard('{Escape}');
      expect(card).toHaveAttribute('aria-expanded', 'false');
      card.focus();
      await userEvent.setup().keyboard(' ');
      expect(card).toHaveAttribute('aria-expanded', 'true');
      expect(onWorkspaceSelect).not.toHaveBeenCalled();

      const inspect = screen.getByTestId('tool-inspect-tool-history-1');
      expect(inspect.tagName).toBe('BUTTON');
      inspect.focus();
      await userEvent.setup().keyboard('{Enter}');
      expect(onWorkspaceSelect).toHaveBeenCalledWith({ kind: 'operation', runId: 'run-history-success', operationId: 'tool-history-1' });
    });

    it('每步显示目标、结果与耗时；缺失结果不显示死文字', () => {
      const events = [
        ev(1, 'RUN_STARTED', { status: 'RUNNING', task: baseRun.task }),
        ev(2, 'TOOL_STARTED', { toolInvocationId: 'tool-t08b-1', toolName: 'web_search', status: 'RUNNING', stepNo: 1, argumentsSummary: '搜索：课程反馈' }),
        ev(3, 'TOOL_RESULT', { toolInvocationId: 'tool-t08b-1', toolName: 'web_search', status: 'SUCCEEDED', stepNo: 1, argumentsSummary: '搜索：课程反馈', resultSummary: '找到 3 个来源', observation: '原始观察不应出现' }),
        ev(4, 'TOOL_RESULT', { toolInvocationId: 'tool-t08b-2', toolName: 'workspace_read', status: 'SUCCEEDED', stepNo: 2, argumentsSummary: '读取：notes.md', observation: '原始观察不应出现' }),
      ];
      const state = liveState(events);
      render(<ConversationStream state={state} operationsByRunId={{ [baseRun.runId]: projectRuntimeOperations(state.eventsByRunId[baseRun.runId] ?? []) }} />);
      const summary = document.querySelector('[data-run-summary]') as HTMLElement;
      expect(summary).toHaveTextContent('运行中 · 已完成 2 步 · 2 个操作');
      expect(summary).not.toHaveTextContent('正在第');
      const cards = screen.getAllByTestId(/^tool-step-/);
      expect(cards[0]).toHaveTextContent('搜索网页');
      expect(cards[0]).toHaveTextContent('找到 3 个来源');
      expect(cards[0]).not.toHaveTextContent('目标');
      expect(cards[1]).toHaveTextContent('读取文件');
      expect(cards[1]).toHaveTextContent('notes.md');
      expect(cards[1]).not.toHaveTextContent('结果');
      expect(cards[1]).not.toHaveTextContent('该步骤无摘要');
      expect(screen.queryByText('原始观察不应出现')).not.toBeInTheDocument();
    });

    it('T-177：ask_user 工具行只显示人话题目与选项数量，不出现原始 JSON/英文键名', () => {
      const args = 'questions=[{"allowOther":true,"question":"统计范围取哪一种？","options":['
        + '{"id":"all","label":"全部"},{"id":"core","label":"仅核心"}],"multiSelect":false}]';
      const events = [
        ev(1, 'RUN_STARTED', { status: 'RUNNING', task: baseRun.task }),
        ev(2, 'TOOL_STARTED', { toolInvocationId: 'tool-ask', toolName: 'ask_user', status: 'RUNNING', stepNo: 1, argumentsSummary: args }),
        ev(3, 'TOOL_RESULT', {
          toolInvocationId: 'tool-ask', toolName: 'ask_user', status: 'SUCCEEDED', stepNo: 1,
          argumentsSummary: args, resultSummary: '提问：统计范围 · 等待回答', observation: '',
          toolResult: JSON.stringify({
            kind: 'QUESTION',
            questions: [{ id: 'scope', header: '统计范围', question: '统计范围取哪一种？', multiSelect: false, allowOther: true,
              options: [{ id: 'all', label: '全部' }, { id: 'core', label: '仅核心' }] }],
            answers: [], requestStatus: 'PENDING',
          }),
        }),
      ];
      const state = liveState(events);
      render(<ConversationStream state={state} operationsByRunId={{ [baseRun.runId]: projectRuntimeOperations(state.eventsByRunId[baseRun.runId] ?? []) }} />);
      const card = screen.getByTestId('tool-step-tool-ask');
      expect(card).toHaveTextContent('统计范围取哪一种？');
      expect(card).toHaveTextContent('2 个选项');
      expect(card).not.toHaveTextContent('allowOther');
      expect(card).not.toHaveTextContent('[{');
      expect(card).not.toHaveTextContent('questions=');
      expect(card).not.toHaveTextContent('"question"');
    });

    it('运行中工具无结果时不显示“结果”或“该步骤无摘要”', () => {
      const events = [
        ev(1, 'RUN_STARTED', { status: 'RUNNING', task: baseRun.task }),
        ev(2, 'TOOL_STARTED', {
          toolInvocationId: 'tool-running', toolName: 'web_search', status: 'RUNNING', stepNo: 1,
          argumentsSummary: '搜索：课程反馈',
        }),
      ];
      const state = liveState(events);
      render(<ConversationStream state={state} operationsByRunId={{ [baseRun.runId]: projectRuntimeOperations(state.eventsByRunId[baseRun.runId] ?? []) }} />);
      const card = screen.getByTestId('tool-step-tool-running');
      expect(card).toHaveTextContent('进行中');
      expect(card).toHaveTextContent('搜索网页');
      expect(card).toHaveTextContent('课程反馈');
      expect(card).not.toHaveTextContent('目标');
      expect(card).not.toHaveTextContent('结果');
      expect(card).not.toHaveTextContent('该步骤无摘要');
    });

    it('toolCallCount=0 的终答只在普通 assistant 消息出现，不进入过程区', () => {
      const events = [
        ev(1, 'RUN_STARTED', { status: 'RUNNING', task: baseRun.task }),
        ev(2, 'TOOL_RESULT', { toolInvocationId: 'tool-final-1', toolName: 'workspace_read', status: 'SUCCEEDED', observation: 'ok' }),
        ev(3, 'LLM_RESPONSE', { llmInvocationId: 'llm-final', stepNo: 1, toolCallCount: 0, text: '这是最终结论。' }),
        ev(4, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '这是最终结论。' }),
      ];
      let state = runtimeReducer(createInitialState(baseRun.sessionId), { type: 'RUN_CREATED', run: baseRun });
      events.forEach((event) => { state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event }); });
      render(<ConversationStream state={state} operationsByRunId={{ [baseRun.runId]: projectRuntimeOperations(state.eventsByRunId[baseRun.runId] ?? []) }} />);
      expect(screen.getByTestId('final-answer')).toHaveTextContent('这是最终结论。');
      expect(screen.queryByText('最终回答')).not.toBeInTheDocument();
      expect(screen.getAllByText('这是最终结论。')).toHaveLength(1);
    });

    it('运行中不铺产物入口，也不出现预览/下载失败', () => {
      const events = [
        ev(1, 'RUN_STARTED', { status: 'RUNNING', task: baseRun.task }),
        ev(2, 'ARTIFACT_CREATED', {
          artifactId: 'artifact-generating', reference: 'artifact:generating', name: '报告.md', artifactType: 'report',
          visibility: 'VISIBLE', accessState: 'UNAVAILABLE', size: 10,
        }),
      ];
      const state = liveState(events);
      render(<ConversationStream state={state} />);
      expect(screen.queryByRole('button', { name: /在右侧打开|预览文件/ })).not.toBeInTheDocument();
      expect(screen.queryByText(/预览失败|下载失败/)).not.toBeInTheDocument();
    });

    it('RUN_COMPLETED 不自动折叠过程，终答出现时既不丢字也不重复', () => {
      const activeRun = { ...baseRun, status: 'RUNNING' as const, summary: undefined, isHistorical: false };
      let activeState = runtimeReducer(createInitialState(activeRun.sessionId), { type: 'RUN_CREATED', run: activeRun });
      historySuccessReplay.events
        .filter((event) => event.eventType !== 'RUN_COMPLETED')
        .forEach((event) => { activeState = runtimeReducer(activeState, { type: 'EVENT_RECEIVED', event }); });
      const { rerender } = render(<ConversationStream state={activeState} operationsByRunId={{ [baseRun.runId]: projectRuntimeOperations(activeState.eventsByRunId[baseRun.runId] ?? []) }} />);
      const activeToggle = screen.getByRole('button', { name: /收起运行过程/ });
      expect(activeToggle).toHaveAttribute('aria-expanded', 'true');

      const completed = historySuccessReplay.events.find((event) => event.eventType === 'RUN_COMPLETED')!;
      const completedState = runtimeReducer(activeState, { type: 'EVENT_RECEIVED', event: completed });
      rerender(<ConversationStream state={completedState} operationsByRunId={{ [baseRun.runId]: projectRuntimeOperations(completedState.eventsByRunId[baseRun.runId] ?? []) }} />);

      expect(screen.getByRole('button', { name: /收起运行过程/ })).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByTestId('final-answer')).toHaveTextContent('已完成反馈汇总');
      expect(screen.queryByText('最终回答')).not.toBeInTheDocument();
      // 过程叙述与终答文本不同；过程文本仍保留一份，终答只出现一次。
      const finalText = screen.getByTestId('final-answer').textContent ?? '';
      expect(finalText.length).toBeGreaterThan(0);
    });

    it('多产物无 primary 时每个文件同级可打开，不任选第一个', async () => {
      const completedRun = { ...baseRun, status: 'RUNNING' as const, summary: undefined, isHistorical: false };
      const state = liveState([
        ev(1, 'RUN_STARTED', { status: 'RUNNING', task: baseRun.task }),
        ev(2, 'ARTIFACT_CREATED', { artifactId: 'artifact-same-1', reference: 'artifact:same-1', name: '同名.md', artifactType: 'report', visibility: 'VISIBLE' }),
        ev(3, 'ARTIFACT_CREATED', { artifactId: 'artifact-same-2', reference: 'artifact:same-2', name: '同名.md', artifactType: 'report', visibility: 'VISIBLE' }),
        ev(4, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成。' }),
      ], completedRun);
      const onWorkspaceSelect = vi.fn();
      render(<ConversationStream state={state} onWorkspaceSelect={onWorkspaceSelect} />);
      const entries = screen.getAllByRole('button', { name: /同名\.md[\s\S]*在右侧打开/ });
      expect(entries).toHaveLength(2);
      expect(screen.queryByText('主产物')).not.toBeInTheDocument();
      await userEvent.setup().click(entries[1]);
      expect(onWorkspaceSelect).toHaveBeenCalledWith({ kind: 'artifact', runId: baseRun.runId, artifactId: 'artifact-same-2' });
    });

    it('四个文件默认展示 3 个，可展开全部并收起', async () => {
      const completedRun = { ...baseRun, status: 'RUNNING' as const, summary: undefined, isHistorical: false };
      const state = liveState([
        ev(1, 'RUN_STARTED', { status: 'RUNNING', task: baseRun.task }),
        ...['a', 'b', 'c', 'd'].map((suffix, index) => ev(index + 2, 'ARTIFACT_CREATED', {
          artifactId: `artifact-many-${suffix}`, reference: `artifact:many-${suffix}`,
          name: `文件-${suffix}.md`, artifactType: 'report', visibility: 'VISIBLE',
        })),
        ev(6, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成。' }),
      ], completedRun);
      render(<ConversationStream state={state} />);

      expect(screen.getAllByRole('button', { name: /在右侧打开/ })).toHaveLength(3);
      const expand = screen.getByRole('button', { name: '查看全部 4 个文件' });
      const user = userEvent.setup();
      await user.click(expand);
      expect(screen.getAllByRole('button', { name: /在右侧打开/ })).toHaveLength(4);
      expect(screen.getByRole('button', { name: /文件-d\.md[\s\S]*在右侧打开/ })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: '收起' }));
      expect(screen.getAllByRole('button', { name: /在右侧打开/ })).toHaveLength(3);
      expect(screen.queryByRole('button', { name: /文件-d\.md/ })).not.toBeInTheDocument();
    });

    it('文件元数据缺失或不可访问时显示“文件信息不可用”，不崩也不伪造', () => {
      const completedRun = { ...baseRun, status: 'COMPLETED' as const, summary: '完成。' };
      let state = runtimeReducer(createInitialState(completedRun.sessionId), { type: 'RUN_CREATED', run: completedRun });
      state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: ev(1, 'RUN_COMPLETED', {
        status: 'COMPLETED', summary: '完成。', artifactIds: ['artifact-broken', 'artifact-missing'],
      }) });
      // ARTIFACT_CREATED 会在 reducer 拒绝空名称；这里直接构造“已有但元数据缺失/不可访问”的终态快照。
      state = { ...state, artifactsById: {
        ...state.artifactsById,
        'artifact-broken': { artifactId: 'artifact-broken', reference: 'artifact:broken', name: '', artifactType: 'report', visibility: 'VISIBLE' as const },
        'artifact-missing': {
          artifactId: 'artifact-missing', reference: 'artifact:missing', name: '不可访问.md', artifactType: 'report',
          visibility: 'VISIBLE' as const, accessState: 'UNAVAILABLE' as const,
        },
      } };
      render(<ConversationStream state={state} />);
      expect(screen.getAllByText('文件信息不可用')).toHaveLength(2);
      expect(screen.queryByRole('button', { name: /在右侧打开/ })).not.toBeInTheDocument();
      expect(screen.queryByText(/不可访问\.md/)).not.toBeInTheDocument();
    });

    it('半截工具名不闪出：分片累计到完整工具名后才转人话', () => {
      const state = liveState([
        ev(1, 'RUN_STARTED', { status: 'RUNNING', task: baseRun.task }),
        { ...t11Delta(2, 1, '使用 web_sear'), eventId: 'evt-t08b-2', sessionId: baseRun.sessionId, runId: baseRun.runId, requestId: baseRun.requestId, agentId: baseRun.agentId },
      ]);
      const { container } = render(<ConversationStream state={state} />);
      expect(container.textContent).not.toContain('web_sear');
      const complete = liveState([
        ev(1, 'RUN_STARTED', { status: 'RUNNING', task: baseRun.task }),
        { ...t11Delta(2, 1, '使用 web_search 查询'), eventId: 'evt-t08b-2', sessionId: baseRun.sessionId, runId: baseRun.runId, requestId: baseRun.requestId, agentId: baseRun.agentId },
      ]);
      const second = render(<ConversationStream state={complete} />);
      expect(second.container.textContent).toContain('搜索网页');
    });
  });

  describe('T-20261210-57 工具行分型', () => {
    const baseRun = { ...historySuccessReplay.run, status: 'COMPLETED' as const, summary: '完成。' };
    const ev = <T extends RuntimeEvent['payload']>(sequence: number, eventType: RuntimeEvent['eventType'], payload: T): RuntimeEvent => ({
      schemaVersion: 'v1', eventId: `evt-w7-${sequence}`, sequence, eventType,
      occurredAt: `2026-12-10T00:00:${String(sequence).padStart(2, '0')}Z`, sessionId: baseRun.sessionId, runId: baseRun.runId,
      requestId: baseRun.requestId, agentId: baseRun.agentId, payload,
    });
    const replay = (events: RuntimeEvent[]) =>
      runtimeReducer(createInitialState(baseRun.sessionId), { type: 'REPLAY_LOADED', run: baseRun, events });
    const renderExpanded = async (events: RuntimeEvent[]) => {
      const state = replay(events);
      const operations = projectRuntimeOperations(state.eventsByRunId[baseRun.runId] ?? [], state.artifactsById);
      render(<ConversationStream state={state} operationsByRunId={{ [baseRun.runId]: operations }} />);
      const expand = screen.queryByRole('button', { name: /展开运行过程/ });
      if (expand) await userEvent.setup().click(expand);
    };
    const row = (family: string) => {
      const element = document.querySelector<HTMLElement>(`[data-tool-family="${family}"]`);
      if (!element) throw new Error(`未找到工具家族行：${family}`);
      return element;
    };

    const familyEvents = (): RuntimeEvent[] => [
      ev(1, 'RUN_STARTED', { status: 'RUNNING', task: baseRun.task }),
      ev(2, 'TOOL_STARTED', { toolInvocationId: 'op-web', toolName: 'web_search', status: 'RUNNING', stepNo: 1, argumentsSummary: '搜索：课程反馈' }),
      ev(3, 'TOOL_RESULT', { toolInvocationId: 'op-web', toolName: 'web_search', status: 'SUCCEEDED', stepNo: 1, argumentsSummary: '搜索：课程反馈', resultSummary: '找到 3 个来源', observation: '' }),
      ev(4, 'TOOL_STARTED', { toolInvocationId: 'op-read', toolName: 'workspace_read', status: 'RUNNING', stepNo: 2, argumentsSummary: '{"path":"outputs/notes.md"}' }),
      ev(5, 'TOOL_RESULT', { toolInvocationId: 'op-read', toolName: 'workspace_read', status: 'SUCCEEDED', stepNo: 2, argumentsSummary: '{"path":"outputs/notes.md"}', observation: '' }),
      ev(6, 'TOOL_STARTED', { toolInvocationId: 'op-edit', toolName: 'workspace_edit', status: 'RUNNING', stepNo: 3, argumentsSummary: '{"path":"outputs/notes.md"}' }),
      ev(7, 'TOOL_RESULT', {
        toolInvocationId: 'op-edit', toolName: 'workspace_edit', status: 'SUCCEEDED', stepNo: 3,
        argumentsSummary: '{"path":"outputs/notes.md"}', observation: '',
        toolResult: JSON.stringify({ files: [{ path: 'notes.md', diff: '@@\n-a\n+b\n+c' }] }),
      }),
      ev(8, 'TOOL_STARTED', { toolInvocationId: 'op-cmd', toolName: 'code_execution', status: 'RUNNING', stepNo: 4, argumentsSummary: '{"source":"print(1)\\nprint(2)"}' }),
      ev(9, 'TOOL_RESULT', { toolInvocationId: 'op-cmd', toolName: 'code_execution', status: 'SUCCEEDED', stepNo: 4, argumentsSummary: '{"source":"print(1)\\nprint(2)"}', observation: '' }),
      ev(10, 'TOOL_STARTED', { toolInvocationId: 'op-mcp', toolName: 'mcp__filesystem__read', status: 'RUNNING', stepNo: 5 }),
      ev(11, 'TOOL_RESULT', { toolInvocationId: 'op-mcp', toolName: 'mcp__filesystem__read', status: 'SUCCEEDED', stepNo: 5, observation: '' }),
      ev(12, 'TOOL_STARTED', { toolInvocationId: 'op-sub', toolName: 'task', status: 'RUNNING', stepNo: 6, argumentsSummary: '{"agent":"reviewer","prompt":"检查计划"}' }),
      ev(13, 'TOOL_RESULT', { toolInvocationId: 'op-sub', toolName: 'task', status: 'SUCCEEDED', stepNo: 6, argumentsSummary: '{"agent":"reviewer","prompt":"检查计划"}', resultSummary: '审查完成', observation: '' }),
      ev(14, 'TOOL_STARTED', { toolInvocationId: 'op-ask', toolName: 'ask_user', status: 'RUNNING', stepNo: 7, argumentsSummary: '{"question":"用哪个口径统计？"}' }),
      ev(15, 'TOOL_RESULT', { toolInvocationId: 'op-ask', toolName: 'ask_user', status: 'SUCCEEDED', stepNo: 7, argumentsSummary: '{"question":"用哪个口径统计？"}', observation: '' }),
      ev(16, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成。' }),
    ];

    it('每类工具行显示家族动作与关键对象，不显示内部 ID', async () => {
      await renderExpanded(familyEvents());

      expect(row('web-search')).toHaveTextContent('搜索网页');
      expect(row('web-search')).toHaveTextContent('课程反馈');
      expect(row('web-search')).toHaveTextContent('找到 3 个来源');
      expect(row('file-read')).toHaveTextContent('读取文件');
      expect(row('file-read')).toHaveTextContent('notes.md');
      expect(row('file-write')).toHaveTextContent('编辑文件');
      expect(row('file-write')).toHaveTextContent('notes.md');
      expect(row('file-write')).toHaveTextContent('+2 −1');
      expect(row('command')).toHaveTextContent('执行代码');
      expect(row('command')).toHaveTextContent('Python 源码 · 2 行');
      expect(row('mcp')).toHaveTextContent('调用 MCP 工具');
      expect(row('mcp')).toHaveTextContent('filesystem · read');
      expect(row('subagent')).toHaveTextContent('交给子 Agent');
      expect(row('subagent')).toHaveTextContent('reviewer');
      expect(row('subagent')).toHaveTextContent('审查完成');
      expect(row('ask-user')).toHaveTextContent('向你提问');
      expect(row('ask-user')).toHaveTextContent('用哪个口径统计？');

      const text = document.body.textContent ?? '';
      ['op-web', 'op-read', 'op-edit', 'op-cmd', 'op-mcp', 'op-sub', 'op-ask', baseRun.runId]
        .forEach((id) => expect(text).not.toContain(id));
    });

    it('编辑行没有可解析行数变化时只显示文件名，不出现假数字', async () => {
      await renderExpanded([
        ev(1, 'RUN_STARTED', { status: 'RUNNING', task: baseRun.task }),
        ev(2, 'TOOL_STARTED', { toolInvocationId: 'op-edit-nodiff', toolName: 'workspace_edit', status: 'RUNNING', stepNo: 1, argumentsSummary: '{"path":"outputs/notes.md"}' }),
        ev(3, 'TOOL_RESULT', {
          toolInvocationId: 'op-edit-nodiff', toolName: 'workspace_edit', status: 'SUCCEEDED', stepNo: 1,
          argumentsSummary: '{"path":"outputs/notes.md"}', observation: '',
          toolResult: JSON.stringify({ path: 'notes.md', charsBefore: 10, charsAfter: 12 }),
        }),
        ev(4, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成。' }),
      ]);
      const editRow = row('file-write');
      expect(editRow).toHaveTextContent('notes.md');
      expect(editRow?.textContent ?? '').not.toMatch(/\+\d+\s*−\d+/u);
      expect(editRow?.textContent ?? '').not.toContain('已写入');
    });

    it('工具行仍是原生按钮，状态与展开属性保持不变', async () => {
      await renderExpanded([
        ev(1, 'RUN_STARTED', { status: 'RUNNING', task: baseRun.task }),
        ev(2, 'TOOL_STARTED', { toolInvocationId: 'op-running', toolName: 'workspace_read', status: 'RUNNING', stepNo: 1, argumentsSummary: '{"path":"outputs/notes.md"}' }),
      ]);
      const runningRow = row('file-read');
      expect(runningRow?.tagName).toBe('BUTTON');
      expect(runningRow).toHaveAttribute('aria-expanded', 'false');
      expect(runningRow).toHaveTextContent('进行中');
      expect(runningRow).toHaveTextContent('读取文件');
      expect(runningRow).toHaveTextContent('notes.md');
    });
  });
});

describe('T-20261210-77 主对话工具分组', () => {
  const baseRun = historySuccessReplay.run;
  const completedRun = { ...baseRun, status: 'COMPLETED' as const, summary: '完成。' };
  const ev = <T extends RuntimeEvent['payload']>(sequence: number, eventType: RuntimeEvent['eventType'], payload: T): RuntimeEvent => ({
    schemaVersion: 'v1', eventId: `evt-w11-${sequence}`, sequence, eventType,
    occurredAt: `2026-12-10T00:00:${String(sequence).padStart(2, '0')}Z`, sessionId: baseRun.sessionId,
    runId: baseRun.runId, requestId: baseRun.requestId, agentId: baseRun.agentId, payload,
  });
  const replay = (events: RuntimeEvent[], run = completedRun) =>
    runtimeReducer(createInitialState(run.sessionId), { type: 'REPLAY_LOADED', run, events });
  const start = (sequence: number, id: string, toolName = 'workspace_read') =>
    ev(sequence, 'TOOL_STARTED', {
      toolInvocationId: id, toolName, status: 'RUNNING', argumentsSummary: '{"path":"outputs/notes.md"}',
    });
  const finish = (
    sequence: number, id: string,
    status: 'SUCCEEDED' | 'FAILED' | 'PARTIAL_SUCCESS' = 'SUCCEEDED', toolName = 'workspace_read',
  ) => ev(sequence, 'TOOL_RESULT', {
    toolInvocationId: id, toolName, status, argumentsSummary: '{"path":"outputs/notes.md"}',
    resultSummary: '已完成', observation: '',
  });
  const operationsForState = (state: ReturnType<typeof createInitialState>) =>
    projectRuntimeOperations(state.eventsByRunId[baseRun.runId] ?? [], state.artifactsById);
  const renderRun = (state: ReturnType<typeof createInitialState>, props: Record<string, unknown> = {}) =>
    render(<ConversationStream state={state} operationsByRunId={{ [baseRun.runId]: operationsForState(state) }} {...props} />);
  const basicThreeTools = (): RuntimeEvent[] => [
    ev(1, 'RUN_STARTED', { status: 'RUNNING', task: completedRun.task }),
    start(2, 'op-a'), finish(3, 'op-a'),
    start(4, 'op-b'), finish(5, 'op-b'),
    start(6, 'op-c'), finish(7, 'op-c'),
    ev(8, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成。' }),
  ];
  const groupBody = () => document.querySelector<HTMLOListElement>('ol[aria-label$="个操作"]');
  const openProcess = async () => {
    const expand = screen.queryByRole('button', { name: /展开运行过程/ });
    if (expand) await userEvent.setup().click(expand);
  };

  it('连续 3 个工具合成 1 组，组头显示数量与状态；终态默认折叠', async () => {
    renderRun(replay(basicThreeTools()));
    await openProcess();

    expect(screen.getAllByTestId('tool-group')).toHaveLength(1);
    const header = screen.getByRole('button', { name: /3 个操作 · 已完成/ });
    expect(header).toHaveAttribute('aria-expanded', 'false');
    const body = groupBody();
    expect(body).not.toBeNull();
    expect(body).toHaveAttribute('hidden');
    expect(document.getElementById(header.getAttribute('aria-controls') ?? '')).toBe(body);
    // 折叠时组内工具行仍保留在 DOM，展开后直接复用 W7 工具行。
    expect(screen.getAllByTestId(/^tool-step-/)).toHaveLength(3);
  });

  it('assistant 叙述打断分组，前后各成一组', async () => {
    renderRun(replay([
      ev(1, 'RUN_STARTED', { status: 'RUNNING', task: completedRun.task }),
      start(2, 'op-a'), finish(3, 'op-a'),
      start(4, 'op-b'), finish(5, 'op-b'),
      ev(6, 'LLM_RESPONSE', { llmInvocationId: 'llm-mid', scene: 'react-think', text: '我先汇总这两步，然后继续。' }),
      start(7, 'op-c'), finish(8, 'op-c'),
      start(9, 'op-d'), finish(10, 'op-d'),
      ev(11, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成。' }),
    ]));
    await openProcess();
    expect(screen.getAllByTestId('tool-group')).toHaveLength(2);
    expect(screen.getAllByText('2 个操作 · 已完成')).toHaveLength(2);
    expect(screen.getByText('我先汇总这两步，然后继续。')).toBeInTheDocument();
  });

  it('单个工具保持原工具行，不套组', async () => {
    const state = runtimeReducer(createInitialState(), {
      type: 'REPLAY_LOADED', run: baseRun, events: historySuccessReplay.events,
    });
    render(<ConversationStream state={state} operationsByRunId={{ [baseRun.runId]: operationsForState(state) }} />);
    await openProcess();
    expect(screen.queryByTestId('tool-group')).not.toBeInTheDocument();
    expect(screen.getByTestId('tool-step-tool-history-1')).toHaveAttribute('data-tool-family');
  });

  it('运行中默认展开；全部终态后未手动操作则自动折叠', () => {
    const liveRun = { ...baseRun, status: 'RUNNING' as const, summary: undefined, isHistorical: false };
    const running = runtimeReducer(createInitialState(liveRun.sessionId), { type: 'RUN_CREATED', run: liveRun });
    const withStarted = [
      ev(1, 'RUN_STARTED', { status: 'RUNNING', task: liveRun.task }),
      start(2, 'op-a'), start(3, 'op-b'),
    ].reduce((state, event) => runtimeReducer(state, { type: 'EVENT_RECEIVED', event }), running);
    const { rerender } = renderRun(withStarted);
    const activeBody = () => document.querySelector<HTMLOListElement>('ol[aria-label="本批工具操作"]');

    // 活跃运行无 stepNo：进入末尾「未标注步骤」组；当前组执行中默认展开。
    expect(screen.getByRole('button', { name: /正在执行 · 正在调用 读取文件/ })).toHaveAttribute('aria-expanded', 'true');
    expect(activeBody()).not.toHaveAttribute('hidden');

    const finished = [
      finish(4, 'op-a'), finish(5, 'op-b'),
      ev(6, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成。' }),
    ].reduce((state, event) => runtimeReducer(state, { type: 'EVENT_RECEIVED', event }), withStarted);
    rerender(<ConversationStream state={finished} operationsByRunId={{ [baseRun.runId]: operationsForState(finished) }} />);

    expect(screen.getByRole('button', { name: /未标注步骤 · 2 个操作/ })).toHaveAttribute('aria-expanded', 'false');
    expect(activeBody()).toBeNull();
  });

  it('用户手动开合后，后续事件不重置', async () => {
    const liveRun = { ...baseRun, status: 'RUNNING' as const, summary: undefined, isHistorical: false };
    const running = runtimeReducer(createInitialState(liveRun.sessionId), { type: 'RUN_CREATED', run: liveRun });
    const withStarted = [
      ev(1, 'RUN_STARTED', { status: 'RUNNING', task: liveRun.task }),
      start(2, 'op-a'), start(3, 'op-b'),
    ].reduce((state, event) => runtimeReducer(state, { type: 'EVENT_RECEIVED', event }), running);
    const { rerender } = renderRun(withStarted);

    const user = userEvent.setup();
    // 运行中默认展开 → 手动收起 → 再手动展开，留下 manualOpen=true。
    await user.click(screen.getByRole('button', { name: /正在执行 · 正在调用 读取文件/ }));
    await user.click(screen.getByRole('button', { name: /正在执行 · 正在调用 读取文件/ }));

    const finished = [
      finish(4, 'op-a'), finish(5, 'op-b'),
      ev(6, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成。' }),
    ].reduce((state, event) => runtimeReducer(state, { type: 'EVENT_RECEIVED', event }), withStarted);
    rerender(<ConversationStream state={finished} operationsByRunId={{ [baseRun.runId]: operationsForState(finished) }} />);
    expect(screen.getByRole('button', { name: /未标注步骤 · 2 个操作/ })).toHaveAttribute('aria-expanded', 'true');
  });

  it('主动停止的提问和模型步骤不再等待或报错，同轮真超时仍保留', async () => {
    const events = [
      ev(1, 'RUN_STARTED', { status: 'RUNNING', task: baseRun.task }),
      ev(2, 'LLM_FAILED', { llmInvocationId: 'timeout', stepNo: 1, model: null, scene: null,
        status: 'FAILED', errorCode: 'UPSTREAM_TIMEOUT', errorMessage: null, latencyMs: 1800 }),
      start(3, 'ask', 'ask_user'), finish(4, 'ask', 'SUCCEEDED', 'ask_user'),
      ev(5, 'LLM_FAILED', { llmInvocationId: 'stop', stepNo: 2, model: null, scene: null,
        status: null, errorCode: 'LLM_CANCELLED', errorMessage: null, latencyMs: 200 }),
      ev(6, 'RUN_CANCELLED', { status: 'CANCELLED', message: '运行已由用户停止' }),
    ];
    renderRun(runtimeReducer(createInitialState(baseRun.sessionId), {
      type: 'REPLAY_LOADED', run: { ...baseRun, status: 'CANCELLED' }, events,
    }));
    const toggle = screen.queryByRole('button', { name: /展开运行过程/ });
    if (toggle) await userEvent.setup().click(toggle);
    expect(screen.getByText('模型步骤 1 未完成')).toBeVisible();
    expect(screen.getByText('模型步骤 2 已停止')).toBeVisible();
    // 单工具组默认折叠；展开后可见停止提问的工具行状态。
    const batchHead = screen.getByTestId('batch-head');
    await userEvent.setup().click(batchHead);
    expect(screen.getByText('问题已停止')).toBeVisible();
    expect(screen.queryByText('等待你回答')).not.toBeInTheDocument();
  });

  it('失败组头保留可见失败计数；部分失败与全失败文案正确', async () => {
    const { unmount } = renderRun(replay([
      ev(1, 'RUN_STARTED', { status: 'RUNNING', task: completedRun.task }),
      start(2, 'op-fail'), finish(3, 'op-fail', 'FAILED'),
      start(4, 'op-ok'), finish(5, 'op-ok'),
      ev(6, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成。' }),
    ]));
    await openProcess();
    expect(screen.getByRole('button', { name: /2 个操作，1 个失败/ })).toBeInTheDocument();
    unmount();
    // 第二段是新的独立回放场景（复用同一 Run fixture），清掉上一段显式展开的内存记录。
    resetConversationExpansionStoreForTests();

    renderRun(replay([
      ev(1, 'RUN_STARTED', { status: 'RUNNING', task: completedRun.task }),
      start(2, 'op-fail-1'), finish(3, 'op-fail-1', 'FAILED'),
      start(4, 'op-fail-2'), finish(5, 'op-fail-2', 'FAILED'),
      ev(6, 'RUN_COMPLETED', { status: 'COMPLETED', summary: '完成。' }),
    ]));
    await openProcess();
    expect(screen.getByRole('button', { name: /2 个操作 · 未完成 · 2 个失败/ })).toBeInTheDocument();
  });

  it('组内工具点击仍选中正确 target，且可见文本不出现内部 ID 或路径', async () => {
    const onWorkspaceSelect = vi.fn();
    renderRun(replay(basicThreeTools()), { onWorkspaceSelect });
    const user = userEvent.setup();
    await openProcess();
    await user.click(screen.getByRole('button', { name: /3 个操作 · 已完成/ }));
    // 行点击展开内联详情（不打开检查器）；行尾兄弟按钮按需打开唯一检查器。
    await user.click(screen.getByTestId('tool-step-op-b'));
    expect(onWorkspaceSelect).not.toHaveBeenCalled();
    await user.click(screen.getByTestId('tool-inspect-op-b'));
    expect(onWorkspaceSelect).toHaveBeenCalledWith({ kind: 'operation', runId: baseRun.runId, operationId: 'op-b' });

    const text = document.body.textContent ?? '';
    ['op-a', 'op-b', 'op-c', baseRun.runId, 'toolCallId', 'operationId'].forEach((value) => {
      expect(text).not.toContain(value);
    });
    expect(text).not.toMatch(/outputs[\\/]/i);
  });

  it('S2b：运行中显示重试瞬态与失败模型步骤，文本表达状态', () => {
    const liveRun = { ...baseRun, status: 'RUNNING' as const, summary: undefined, isHistorical: false };
    let state = runtimeReducer(createInitialState(liveRun.sessionId), { type: 'RUN_CREATED', run: liveRun });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: ev(1, 'RUN_STARTED', { status: 'RUNNING', task: liveRun.task }) });
    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: ev(2, 'LLM_RETRY', {
      attempt: 2, maxAttempts: 3, delayMs: 1500, errorCode: 'RATE_LIMITED', model: 'model-x',
    }) });
    const first = renderRun(state);
    expect(screen.getByTestId('llm-retry')).toHaveTextContent('第 2/3 次重试 · 等待 1.5s');
    expect(screen.getByTestId('llm-retry')).toHaveTextContent('请求过于频繁');
    expect(screen.queryByText('RATE_LIMITED')).not.toBeInTheDocument();
    first.unmount();

    state = runtimeReducer(state, { type: 'EVENT_RECEIVED', event: ev(3, 'LLM_FAILED', {
      llmInvocationId: 'llm-failed-1', stepNo: 2, model: 'model-x', scene: 'react_tool_ask', status: 'FAILED',
      errorCode: 'UPSTREAM_TIMEOUT', errorMessage: '上游模型服务连接中断。', latencyMs: 1500,
    }) });
    renderRun(state);
    expect(screen.queryByTestId('llm-retry')).not.toBeInTheDocument();
    expect(screen.getByText('模型步骤 2 未完成')).toBeInTheDocument();
    expect(screen.getByText(/上游服务超时 · 1.5 s/)).toBeInTheDocument();
    expect(screen.queryByText(/UPSTREAM_TIMEOUT/)).not.toBeInTheDocument();
    expect(screen.getByText('上游模型服务连接中断。')).toBeInTheDocument();
    expect(screen.queryByText(/model-x/)).not.toBeInTheDocument();
  });

  describe('T-20261212-148 编辑重跑 / 重新生成 / 回退', () => {
    const SESSION = 'session-t148';
    const turnRun = (runId: string, task: string, startedAt: string, status: 'COMPLETED' | 'RUNNING' | 'WAITING_USER_INPUT' = 'COMPLETED', isHistorical = false) => ({
      runId, sessionId: SESSION, requestId: `request-${runId}`, agentId: 'agent-t148', task,
      status, startedAt, finishedAt: status === 'COMPLETED' ? startedAt : undefined,
      summary: status === 'COMPLETED' ? `回答 ${task}` : undefined, isHistorical,
    });
    const seed = (...runs: ReturnType<typeof turnRun>[]) => runtimeReducer(createInitialState(SESSION), {
      type: 'RUNS_LOADED', runs,
    });
    const threeTurns = () => seed(
      turnRun('run-a', '第一轮问题', '2026-12-12T09:00:00Z'),
      turnRun('run-b', '第二轮问题', '2026-12-12T09:01:00Z'),
      turnRun('run-c', '第三轮问题', '2026-12-12T09:02:00Z'),
    );

    it('最后一轮显示编辑/重新生成/回退，非最后一轮只显示回退', async () => {
      const onEditTurn = vi.fn();
      const onRegenerateTurn = vi.fn();
      const onRevertTurn = vi.fn().mockResolvedValue({ ok: true });
      const user = userEvent.setup();
      const { container } = render(<ConversationStream state={threeTurns()} supersede={{ onEditTurn, onRegenerateTurn, onRevertTurn }} />);

      const tail = container.querySelector<HTMLElement>('[data-run-id="run-c"]')!;
      // R1：尾轮三个动作都要在，顺序为编辑并重跑 → 重新生成 → 回退到此。
      const tailActions = within(tail).getAllByRole('button', { name: /^(编辑并重跑|重新生成|回退到此)$/ });
      expect(tailActions.map((button) => button.textContent)).toEqual(['编辑并重跑', '重新生成', '回退到此']);
      const first = container.querySelector<HTMLElement>('[data-run-id="run-a"]')!;
      expect(within(first).queryByRole('button', { name: '编辑并重跑' })).not.toBeInTheDocument();
      expect(within(first).queryByRole('button', { name: '重新生成' })).not.toBeInTheDocument();
      expect(within(first).getByRole('button', { name: '回退到此' })).toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: '回退到此' })).toHaveLength(3);

      await user.click(within(tail).getByRole('button', { name: '编辑并重跑' }));
      expect(onEditTurn).toHaveBeenCalledWith('run-c', '第三轮问题');
      await user.click(within(tail).getByRole('button', { name: '重新生成' }));
      expect(onRegenerateTurn).toHaveBeenCalledWith('run-c');
    });

    it('尾轮回退沿用同一确认对话框，取消后焦点回到触发按钮', async () => {
      const onRevertTurn = vi.fn().mockResolvedValue({ ok: true });
      const user = userEvent.setup();
      const { container } = render(<ConversationStream state={threeTurns()} supersede={{ onRevertTurn }} />);
      const tail = container.querySelector<HTMLElement>('[data-run-id="run-c"]')!;
      const trigger = within(tail).getByRole('button', { name: '回退到此' });

      await user.click(trigger);
      const dialog = screen.getByRole('dialog', { name: '回退到此轮？' });
      expect(dialog).toHaveTextContent('会隐藏此轮及之后的对话，内容不会删除。');
      await user.click(within(dialog).getByRole('button', { name: '取消' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(trigger).toHaveFocus();
      expect(onRevertTurn).not.toHaveBeenCalled();
    });

    it('尾轮回退确认后调用同一 onRevertTurn 并携带该轮原输入', async () => {
      const onRevertTurn = vi.fn().mockResolvedValue({ ok: true });
      const user = userEvent.setup();
      const { container } = render(<ConversationStream state={threeTurns()} supersede={{ onRevertTurn }} />);
      const tail = container.querySelector<HTMLElement>('[data-run-id="run-c"]')!;

      await user.click(within(tail).getByRole('button', { name: '回退到此' }));
      await user.click(within(screen.getByRole('dialog', { name: '回退到此轮？' })).getByRole('button', { name: '回退' }));
      expect(onRevertTurn).toHaveBeenCalledWith('run-c', '第三轮问题');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('最后一轮运行中/等待回答时禁用并说明原因，非最后一轮回退仍可用', () => {
      const onEditTurn = vi.fn();
      const onRegenerateTurn = vi.fn();
      const onRevertTurn = vi.fn().mockResolvedValue({ ok: true });
      render(<ConversationStream state={seed(
        turnRun('run-a', '第一轮问题', '2026-12-12T09:00:00Z'),
        turnRun('run-c', '第三轮问题', '2026-12-12T09:02:00Z', 'RUNNING'),
      )} supersede={{ onEditTurn, onRegenerateTurn, onRevertTurn }} />);

      const edit = screen.getByRole('button', { name: '编辑并重跑' });
      const regenerate = screen.getByRole('button', { name: '重新生成' });
      expect(edit).toBeDisabled();
      expect(edit).toHaveAttribute('title', '运行结束后可用');
      expect(regenerate).toBeDisabled();
      // R1：尾轮运行中不可回退；已完成的前序轮仍可回退。
      const revertButtons = screen.getAllByRole('button', { name: '回退到此' });
      expect(revertButtons).toHaveLength(2);
      expect(revertButtons[0]).toBeEnabled();
      expect(revertButtons[1]).toBeDisabled();
      expect(revertButtons[1]).toHaveAttribute('title', '运行结束后可用');
    });

    it('回退请求进行中所有回合的回退按钮都禁用并说明原因', () => {
      render(<ConversationStream state={threeTurns()} supersede={{
        busy: true, onEditTurn: vi.fn(), onRegenerateTurn: vi.fn(), onRevertTurn: vi.fn().mockResolvedValue({ ok: true }),
      }} />);
      const revertButtons = screen.getAllByRole('button', { name: '回退到此' });
      expect(revertButtons).toHaveLength(3);
      revertButtons.forEach((button) => {
        expect(button).toBeDisabled();
        expect(button).toHaveAttribute('title', '正在处理替代请求…');
      });
      expect(screen.getByRole('button', { name: '编辑并重跑' })).toBeDisabled();
      expect(screen.getByRole('button', { name: '重新生成' })).toBeDisabled();
    });

    it('会话归档时所有替代操作禁用且原因可见', () => {
      render(<ConversationStream state={threeTurns()} supersede={{
        sessionArchived: true, onEditTurn: vi.fn(), onRegenerateTurn: vi.fn(), onRevertTurn: vi.fn().mockResolvedValue({ ok: true }),
      }} />);
      expect(screen.getByRole('button', { name: '编辑并重跑' })).toBeDisabled();
      expect(screen.getByRole('button', { name: '重新生成' })).toBeDisabled();
      expect(screen.getByRole('button', { name: '编辑并重跑' }))
        .toHaveAttribute('title', '会话已归档，无法修改这一轮');
      screen.getAllByRole('button', { name: '回退到此' }).forEach((button) => {
        expect(button).toBeDisabled();
        expect(button).toHaveAttribute('title', '会话已归档，无法回退');
      });
    });

    it('回退确认说明隐藏范围，成功后关闭对话框并把焦点还给触发按钮', async () => {
      const onRevertTurn = vi.fn().mockResolvedValue({ ok: true });
      const user = userEvent.setup();
      render(<ConversationStream state={threeTurns()} supersede={{ onRevertTurn }} />);

      const revertButtons = screen.getAllByRole('button', { name: '回退到此' });
      await user.click(revertButtons[0]);
      const dialog = screen.getByRole('dialog', { name: '回退到此轮？' });
      expect(dialog).toHaveTextContent('会隐藏此轮及之后的对话，内容不会删除。');
      expect(dialog).toHaveTextContent('原输入会填回输入框');
      await user.click(within(dialog).getByRole('button', { name: '回退' }));
      expect(onRevertTurn).toHaveBeenCalledWith('run-a', '第一轮问题');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.getAllByRole('button', { name: '回退到此' })[0]).toHaveFocus();
    });

    it('回退失败留在对话框内显示原因，不关闭也不丢触发点', async () => {
      const onRevertTurn = vi.fn().mockResolvedValue({ ok: false, message: '网络不可用，回退请求未发送，当前对话未改变。' });
      const user = userEvent.setup();
      render(<ConversationStream state={threeTurns()} supersede={{ onRevertTurn }} />);

      await user.click(screen.getAllByRole('button', { name: '回退到此' })[1]);
      const dialog = screen.getByRole('dialog', { name: '回退到此轮？' });
      await user.click(within(dialog).getByRole('button', { name: '回退' }));
      expect(await within(dialog).findByText('网络不可用，回退请求未发送，当前对话未改变。')).toBeInTheDocument();
      expect(screen.getByRole('dialog', { name: '回退到此轮？' })).toBeInTheDocument();
      expect(onRevertTurn).toHaveBeenCalledWith('run-b', '第二轮问题');
    });

    it('窄屏把操作收进可键盘访问的 overflow 菜单，并显示禁用原因', async () => {
      const originalMatchMedia = window.matchMedia;
      Object.defineProperty(window, 'matchMedia', {
        writable: true,
        value: vi.fn().mockImplementation((query: string) => ({
          matches: query === '(max-width: 640px)', media: query,
          onchange: null, addEventListener: vi.fn(), removeEventListener: vi.fn(),
          addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
        })),
      });
      const onEditTurn = vi.fn();
      const onRegenerateTurn = vi.fn();
      const onRevertTurn = vi.fn().mockResolvedValue({ ok: true });
      const user = userEvent.setup();
      try {
        render(<ConversationStream state={threeTurns()} supersede={{ onEditTurn, onRegenerateTurn, onRevertTurn }} />);
        expect(screen.queryByRole('button', { name: '编辑并重跑' })).not.toBeInTheDocument();
        const trigger = screen.getByRole('button', { name: '最后一轮操作' });
        expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
        await user.click(trigger);
        const menu = screen.getByRole('menu', { name: '最后一轮操作' });
        // R1：尾轮三项全部收进 overflow 菜单，且可键盘到达。
        expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent))
          .toEqual(['编辑并重跑', '重新生成', '回退到此']);
        expect(within(menu).getByRole('menuitem', { name: '编辑并重跑' })).toHaveFocus();
        await user.keyboard('{ArrowDown}');
        expect(within(menu).getByRole('menuitem', { name: '重新生成' })).toHaveFocus();
        await user.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
        expect(trigger).toHaveFocus();
        await user.click(trigger);
        await user.click(within(screen.getByRole('menu', { name: '最后一轮操作' })).getByRole('menuitem', { name: '编辑并重跑' }));
        expect(onEditTurn).toHaveBeenCalledWith('run-c', '第三轮问题');
      } finally {
        Object.defineProperty(window, 'matchMedia', { writable: true, value: originalMatchMedia });
      }
    });
  });
});

describe('ConversationStream T-154 逐回合水合', () => {
  function summaryState() {
    return runtimeReducer(createInitialState(), {
      type: 'REPLAY_LOADED', run: historySuccessReplay.run, events: [],
    });
  }

  it('未水合显示“尚未加载”，不渲染假结论；点击才请求正文', async () => {
    const user = userEvent.setup();
    const runId = historySuccessReplay.run.runId;
    const onHydrateTurn = vi.fn();
    render(<ConversationStream state={summaryState()} turnHydration={{ [runId]: 'summary' }} onHydrateTurn={onHydrateTurn} />);

    expect(screen.getByTestId('turn-hydration-summary')).toHaveTextContent('尚未加载');
    expect(screen.queryByTestId('final-answer')).not.toBeInTheDocument();
    expect(screen.queryByText('运行已完成，但没有可展示的结论。')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '加载该回合内容' }));
    expect(onHydrateTurn).toHaveBeenCalledWith(runId);
  });

  it('水合失败显示本回合错误与重试；其他回合不受影响', async () => {
    const user = userEvent.setup();
    const runId = historySuccessReplay.run.runId;
    const onHydrateTurn = vi.fn();
    render(<ConversationStream state={summaryState()} turnHydration={{ [runId]: 'error' }} onHydrateTurn={onHydrateTurn} />);

    expect(screen.getByTestId('turn-hydration-error')).toHaveTextContent('该回合加载失败');
    await user.click(screen.getByRole('button', { name: '重试' }));
    expect(onHydrateTurn).toHaveBeenCalledWith(runId);
  });

  it('水合中显示 spinner 文案；ready 后披露显示事件数', () => {
    const runId = historySuccessReplay.run.runId;
    const state = runtimeReducer(createInitialState(), {
      type: 'REPLAY_LOADED', run: historySuccessReplay.run, events: historySuccessReplay.events,
    });
    const { rerender } = render(<ConversationStream state={state} turnHydration={{ [runId]: 'loading' }} />);
    expect(screen.getByTestId('turn-hydration-loading')).toHaveTextContent('正在加载该回合');

    rerender(<ConversationStream state={state} turnHydration={{ [runId]: 'ready' }} />);
    expect(screen.queryByTestId('turn-hydration-loading')).not.toBeInTheDocument();
    expect(screen.getByTestId('run-disclosure-meta')).toHaveTextContent(`${historySuccessReplay.events.length} 条事件`);
  });

  it('重连标记出现在对应回合', () => {
    const runId = historySuccessReplay.run.runId;
    const state = runtimeReducer(createInitialState(), {
      type: 'REPLAY_LOADED', run: { ...historySuccessReplay.run, status: 'RUNNING', isHistorical: false },
      events: historySuccessReplay.events,
    });
    render(<ConversationStream state={state} reconnectingRunIds={new Set([runId])} turnHydration={{ [runId]: 'ready' }} />);
    expect(screen.getByTestId('turn-reconnecting')).toHaveTextContent('重连中');
  });
});

describe('ConversationStream T-156 工具参数草稿', () => {
  const toolArgsEvent = (
    sequence: number,
    chunkIndex: number,
    argumentsDelta: string,
    patch: Partial<{ toolCallId: string; toolName: string }> = {},
  ): RuntimeEvent => ({
    schemaVersion: 'v1',
    eventId: `tool-args-${sequence}`,
    sequence,
    eventType: 'TOOL_ARGS_DELTA',
    occurredAt: '2026-12-12T10:15:30.000Z',
    sessionId: t11LiveRun.sessionId,
    runId: t11LiveRun.runId,
    requestId: t11LiveRun.requestId,
    agentId: t11LiveRun.agentId,
    payload: {
      llmInvocationId: 'llm-tool-1', stepNo: 2, toolCallId: 'call_abc', toolName: 'workspace_write',
      argumentsDelta, chunkIndex, ...patch,
    },
  });
  const withDraft = (...events: RuntimeEvent[]) => events.reduce(
    (state, event) => runtimeReducer(state, { type: 'EVENT_RECEIVED', event }),
    runtimeReducer(createInitialState(), { type: 'RUN_CREATED', run: t11LiveRun }),
  );
  const toolStartedEvent = (sequence: number): RuntimeEvent => ({
    schemaVersion: 'v1', eventId: `tool-started-${sequence}`, sequence, eventType: 'TOOL_STARTED',
    occurredAt: '2026-12-12T10:15:31.000Z', sessionId: t11LiveRun.sessionId, runId: t11LiveRun.runId,
    requestId: t11LiveRun.requestId, agentId: t11LiveRun.agentId,
    payload: {
      toolInvocationId: 'tool-1', toolCallId: 'call_abc', parentLlmInvocationId: 'llm-tool-1',
      toolName: 'workspace_write', status: 'RUNNING', argumentsSummary: 'path=outputs/report.md',
    },
  });

  it('首帧出现“准备调用 {name}”/“参数中”，展开显示随帧增长的参数', async () => {
    const user = userEvent.setup();
    const partial = withDraft(toolArgsEvent(1, 1, '{"path":"outputs/re'));
    const { rerender } = render(<ConversationStream state={partial} />);

    const row = screen.getByTestId('tool-args-draft-call_abc');
    expect(row).toHaveTextContent('准备调用 workspace_write');
    expect(row).toHaveTextContent('参数中');
    expect(row).toHaveAttribute('data-state', 'PREPARING');
    expect(row).toHaveAttribute('aria-expanded', 'false');

    await user.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('tool-args-preview-call_abc')).toHaveTextContent('{"path":"outputs/re');
    expect(screen.getByTestId('tool-args-preview-call_abc')).not.toHaveTextContent('参数不完整');

    // 参数生成完毕但 TOOL_STARTED 未到：显示“参数已就绪”，预览随帧增长。
    const complete = withDraft(toolArgsEvent(1, 1, '{"path":"outputs/re'), toolArgsEvent(2, 2, 'port.md"}'));
    rerender(<ConversationStream state={complete} />);
    expect(screen.getByTestId('tool-args-draft-call_abc')).toHaveTextContent('参数已就绪');
    expect(screen.getByTestId('tool-args-preview-call_abc')).toHaveTextContent('{"path":"outputs/report.md"}');
  });

  it('T-20261213-167：展开参数区可 Tab 聚焦、有可访问名称', async () => {
    const user = userEvent.setup();
    const state = withDraft(toolArgsEvent(1, 1, '{"path":"outputs/re'));
    render(<ConversationStream state={state} />);
    await user.click(screen.getByTestId('tool-args-draft-call_abc'));

    const pre = screen.getByRole('region', { name: '工具参数预览' });
    expect(pre.tagName).toBe('PRE');
    expect(pre).toHaveAttribute('tabindex', '0');
    expect(pre).toHaveTextContent('{"path":"outputs/re');

    // 参数区在行内“在检查器中查看”之后进入 Tab 顺序。
    screen.getByTestId('tool-args-inspect-call_abc').focus();
    await user.tab();
    expect(pre).toHaveFocus();
  });

  it('解析失败显示错误态，不显示成功/完成', async () => {
    const state = withDraft(toolArgsEvent(1, 1, '{"path":}'));
    render(<ConversationStream state={state} />);

    const row = screen.getByTestId('tool-args-draft-call_abc');
    expect(row).toHaveTextContent('参数不完整或格式错误');
    expect(row).toHaveAttribute('data-state', 'INVALID');
    expect(screen.queryByText(/参数已就绪/)).not.toBeInTheDocument();
    await userEvent.setup().click(row);
    expect(screen.getByRole('alert')).toHaveTextContent('参数不完整或格式错误');
  });

  it('展开预览二次脱敏，不出现 storageKey/storageRef、Bearer、sk-', async () => {
    // R2：单帧 ready 会先等 250ms；这里用未闭合 JSON（真实流式中的 partial 帧）保持即时可见。
    const state = withDraft(toolArgsEvent(1, 1, JSON.stringify({
      storageKey: 'private-key', storageRef: '/private/ref',
      authorization: 'Bearer secret-token-123', apiKey: 'sk-abcdef123456',
      path: 'outputs/report.md',
    }).slice(0, -1)));
    render(<ConversationStream state={state} />);
    await userEvent.setup().click(screen.getByTestId('tool-args-draft-call_abc'));

    const preview = screen.getByTestId('tool-args-preview-call_abc');
    expect(preview).toHaveTextContent('outputs/report.md');
    expect(preview).not.toHaveTextContent('private-key');
    expect(preview).not.toHaveTextContent('/private/ref');
    expect(preview).not.toHaveTextContent('secret-token-123');
    expect(preview).not.toHaveTextContent('sk-abcdef123456');
    expect(preview).not.toHaveTextContent('storageKey');
    expect(preview).not.toHaveTextContent('storageRef');
  });

  it('R1：展开与“在检查器中查看”是两个独立操作，键盘 Tab 可达', async () => {
    const user = userEvent.setup();
    const onWorkspaceSelect = vi.fn();
    const state = withDraft(toolArgsEvent(1, 1, '{"path":"outputs/re'));
    render(<ConversationStream state={state} onWorkspaceSelect={onWorkspaceSelect} />);

    const expand = screen.getByTestId('tool-args-draft-call_abc');
    const inspect = screen.getByTestId('tool-args-inspect-call_abc');
    expect(inspect).toHaveAccessibleName(`在检查器中查看 准备调用 workspace_write 的参数`);
    expect(expand).toHaveAttribute('aria-expanded', 'false');
    // 不嵌套 button：两个操作互为兄弟，点击任一不会触发另一操作。
    expect(expand.querySelector('button')).toBeNull();
    expect(inspect.querySelector('button')).toBeNull();
    expect(expand.contains(inspect)).toBe(false);
    expect(inspect.contains(expand)).toBe(false);

    await user.click(inspect);
    expect(onWorkspaceSelect).toHaveBeenCalledWith({
      kind: 'args-draft', runId: t11LiveRun.runId, toolCallId: 'call_abc',
    });
    // 打开检查器不改变行内展开状态。
    expect(expand).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('tool-args-preview-call_abc')).not.toBeInTheDocument();

    expand.focus();
    await user.tab();
    expect(inspect).toHaveFocus();
  });

  it('TOOL_STARTED 到达后草稿替换为正式工具行，不出现重复工具行', () => {
    const state = runtimeReducer(withDraft(toolArgsEvent(1, 1, '{"path":"outputs/report.md"')), {
      type: 'EVENT_RECEIVED',
      event: toolStartedEvent(2),
    });
    render(<ConversationStream state={state} />);

    expect(screen.queryByTestId('tool-args-draft-call_abc')).not.toBeInTheDocument();
    expect(screen.getByTestId('tool-step-tool-1')).toBeInTheDocument();
    expect(screen.getAllByTestId(/^tool-step-/u)).toHaveLength(1);
  });

  it('草稿不进入事件列表/replay 投影', () => {
    const state = withDraft(toolArgsEvent(1, 1, '{"path":'));
    expect(state.eventsByRunId[t11LiveRun.runId]).toEqual([]);
    expect(state.toolArgsDraftsByToolCallId['call_abc'].argsText).toBe('{"path":');
  });

  it('R2-2：单帧完整参数在 250ms 内被 STARTED 收敛时不渲染草稿，正式行不延迟', () => {
    vi.useFakeTimers();
    try {
      const ready = withDraft(toolArgsEvent(1, 1, '{"path":"outputs/report.md"}'));
      const { rerender } = render(<ConversationStream state={ready} />);
      // 单帧 ready 先观察阈值：不立即绘制不可点击的假入口。
      expect(screen.queryByTestId('tool-args-draft-call_abc')).not.toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(DRAFT_INTERACTIVE_DELAY_MS - 1); });
      expect(screen.queryByTestId('tool-args-draft-call_abc')).not.toBeInTheDocument();

      // STARTED 在阈值内到达：草稿从未出现，正式工具行立即渲染且只有一条。
      const started = runtimeReducer(ready, { type: 'EVENT_RECEIVED', event: toolStartedEvent(2) });
      rerender(<ConversationStream state={started} />);
      expect(screen.getByTestId('tool-step-tool-1')).toBeInTheDocument();
      expect(screen.queryByTestId('tool-args-draft-call_abc')).not.toBeInTheDocument();

      // 阈值过后也不得出现幽灵草稿。
      act(() => { vi.advanceTimersByTime(DRAFT_INTERACTIVE_DELAY_MS * 4); });
      expect(screen.queryByTestId('tool-args-draft-call_abc')).not.toBeInTheDocument();
      expect(screen.getAllByTestId(/^tool-step-/u)).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('R2-2：单帧慢启动在阈值前不渲染、阈值后渲染且检查器入口可用', () => {
    vi.useFakeTimers();
    try {
      const onWorkspaceSelect = vi.fn();
      const ready = withDraft(toolArgsEvent(1, 1, '{"path":"outputs/report.md"}'));
      render(<ConversationStream state={ready} onWorkspaceSelect={onWorkspaceSelect} />);
      expect(screen.queryByTestId('tool-args-draft-call_abc')).not.toBeInTheDocument();

      act(() => { vi.advanceTimersByTime(DRAFT_INTERACTIVE_DELAY_MS); });
      const row = screen.getByTestId('tool-args-draft-call_abc');
      expect(row).toHaveTextContent('准备调用 workspace_write');
      expect(row).toHaveTextContent('参数已就绪');

      fireEvent.click(screen.getByTestId('tool-args-inspect-call_abc'));
      expect(onWorkspaceSelect).toHaveBeenCalledWith({
        kind: 'args-draft', runId: t11LiveRun.runId, toolCallId: 'call_abc',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('R2-2：第二帧立即显示“参数中”，不等待阈值', () => {
    vi.useFakeTimers();
    try {
      const first = withDraft(toolArgsEvent(1, 1, '{"path":"outputs/report.md"}'));
      const { rerender } = render(<ConversationStream state={first} />);
      expect(screen.queryByTestId('tool-args-draft-call_abc')).not.toBeInTheDocument();

      const second = runtimeReducer(first, {
        type: 'EVENT_RECEIVED',
        event: toolArgsEvent(2, 2, '{"path":"outputs/report.md","note":"streaming'),
      });
      rerender(<ConversationStream state={second} />);
      // 不推进计时器：第二帧本身就是可增长的证据。
      const row = screen.getByTestId('tool-args-draft-call_abc');
      expect(row).toHaveTextContent('参数中');
      expect(row).toHaveTextContent('streaming');
      expect(row).not.toHaveTextContent('参数已就绪');
    } finally {
      vi.useRealTimers();
    }
  });

  it('R2-1：展开按钮的可访问名称包含可见文本，不再用冲突 aria-label 覆盖', () => {
    const state = withDraft(toolArgsEvent(1, 1, '{"path":"outputs/re'));
    render(<ConversationStream state={state} />);
    const row = screen.getByTestId('tool-args-draft-call_abc');
    expect(row).not.toHaveAttribute('aria-label');
    // 可见文本：标题 / 状态·参数预览 / 展开参数；axe label-in-name 要求名称含可见文本。
    expect(row).toHaveAccessibleName(/准备调用 workspace_write/);
    expect(row).toHaveAccessibleName(/参数中/);
    expect(row).toHaveAccessibleName(/outputs\/re/);
    expect(row).toHaveAccessibleName(/展开参数/);
  });
});
