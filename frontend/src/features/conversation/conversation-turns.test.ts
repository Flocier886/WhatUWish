import { describe, expect, it } from 'vitest';
import type { RunSummary } from '@/domain/runtime/types';
import {
  buildConversationTurns, formatTurnTime, PENDING_TURN_ID, RECENT_TURN_HYDRATION_COUNT, TURN_NAVIGATOR_MIN_TURNS,
  turnAssistantPreview, turnDurationMs, turnStatusLabel, turnUserPreview,
} from './conversation-turns';
import { serializePromptContexts, type CodeCommentAttachment } from '@/features/prompt-contexts/codeCommentContext';

const run = (overrides: Partial<RunSummary> = {}): RunSummary => ({
  runId: 'run-1',
  requestId: 'request-1',
  sessionId: 'session-1',
  agentId: 'agent-1',
  task: '汇总本周课程反馈，列出行动建议。',
  status: 'COMPLETED',
  startedAt: '2026-07-23T02:00:05.000Z',
  isHistorical: true,
  ...overrides,
});

describe('conversation-turns', () => {
  it('按 Run 顺序派生稳定轮 key，不重排、不合并', () => {
    const turns = buildConversationTurns([
      run({ runId: 'run-a' }),
      run({ runId: 'run-b', task: '第二轮任务。' }),
    ]);
    expect(turns.map((turn) => turn.key)).toEqual(['run-a', 'run-b']);
    expect(turns.map((turn) => turn.runId)).toEqual(['run-a', 'run-b']);
  });

  it('用户输入取首句并截断；空输入给出可读占位', () => {
    expect(turnUserPreview('第一句。第二句不该出现。')).toBe('第一句');
    expect(turnUserPreview('  多行\n第二行  ')).toBe('多行');
    expect(turnUserPreview('')).toBe('（空消息）');
    expect(turnUserPreview('a'.repeat(80))).toHaveLength(46);
    expect(turnUserPreview('a'.repeat(80)).endsWith('…')).toBe(true);
  });

  it('引用过 Run 的 userPreview 只显示可见正文，不暴露 # userselect 尾块', () => {
    const taskWithSelections = '请基于引用继续\n\n# userselect:\n```userselect\n[{"text":"选段"}]\n```';
    const [turn] = buildConversationTurns([run({ task: taskWithSelections })]);
    expect(turn.userPreview).toBe('请基于引用继续');
    expect(turn.userPreview).not.toContain('# userselect');

    const [tailOnly] = buildConversationTurns([
      run({ task: '# userselect:\n```userselect\n[{"text":"选段"}]\n```' }),
    ]);
    expect(tailOnly.userPreview).toBe('引用 1 段对话');
    expect(tailOnly.userPreview).not.toContain('# userselect');
  });

  it('T-185 尾块遮蔽四类：仅 userselect、仅 code comments、两者同时、空正文两者同时', () => {
    const codeComment: CodeCommentAttachment = {
      id: 'c-1', sourcePath: 'src/demo.ts', sourceTitle: 'demo.ts',
      startLine: 12, endLine: 12, selectedText: 'const a = 1;', comment: '改成 let',
    };
    const selection = { id: 's-1', text: '选段' };
    const cases: Array<{ name: string; task: string; expected: string }> = [
      {
        name: '仅 userselect',
        task: [
          '正文一',
          '',
          '# userselect:',
          '```userselect',
          JSON.stringify([{ text: selection.text }]),
          '```',
        ].join('\n'),
        expected: '正文一',
      },
      {
        name: '仅 code comments',
        task: serializePromptContexts('', [], [codeComment]),
        expected: '1 条代码评论',
      },
      {
        name: '两者同时（有正文）',
        task: serializePromptContexts('两者同时', [selection], [codeComment]),
        expected: '两者同时',
      },
      {
        name: '空正文两者同时',
        task: serializePromptContexts('', [selection], [codeComment]),
        expected: '引用 1 段对话 · 1 条代码评论',
      },
    ];
    for (const item of cases) {
      const [turn] = buildConversationTurns([run({ task: item.task })]);
      expect(turn.userPreview, item.name).toBe(item.expected);
      expect(turn.userPreview, item.name).not.toContain('# userselect');
      expect(turn.userPreview, item.name).not.toContain('# Code comments');
      expect(turn.userPreview, item.name).not.toContain('File:');
      expect(turn.userPreview, item.name).not.toContain('```');
    }
    const [emptyOnly] = buildConversationTurns([run({ task: serializePromptContexts('', [], []) })]);
    expect(emptyOnly.userPreview).toBe('（空消息）');
  });

  it('时间当天的显示 HH:mm，跨天补 MM-DD；非法值不伪造时间', () => {
    const now = new Date(2026, 6, 23, 12, 0, 0);
    expect(formatTurnTime(new Date(2026, 6, 23, 9, 5).toISOString(), now)).toBe('09:05');
    expect(formatTurnTime(new Date(2026, 6, 20, 9, 5).toISOString(), now)).toBe('07-20 09:05');
    expect(formatTurnTime(undefined, now)).toBeUndefined();
    expect(formatTurnTime('not-a-date', now)).toBeUndefined();
  });

  it('状态文案覆盖运行、等待、终态与待启动', () => {
    expect(turnStatusLabel('RUNNING')).toBe('运行中');
    expect(turnStatusLabel('WAITING_USER_INPUT')).toBe('等待回答');
    expect(turnStatusLabel('ANSWERED')).toBe('已回答');
    expect(turnStatusLabel('EXPIRED')).toBe('问题已过期');
    expect(turnStatusLabel('FAILED')).toBe('失败');
    expect(turnStatusLabel('CANCELLED')).toBe('已停止');
    expect(turnStatusLabel('COMPLETED')).toBe('已完成');
    expect(turnStatusLabel('PENDING')).toBe('发送中');
  });

  it('HITL 终态覆盖 WAITING_USER_INPUT 的轮状态与 live 标记', () => {
    const waiting = run({ runId: 'run-wait', status: 'WAITING_USER_INPUT', isHistorical: false });
    const turn = (status?: 'PENDING' | 'ANSWERED' | 'EXPIRED' | 'CANCELLED') => buildConversationTurns(
      [waiting], undefined, new Date(), { userInputStatusByRunId: status ? { 'run-wait': status } : {} },
    )[0];
    expect(turn()).toMatchObject({ status: 'WAITING_USER_INPUT', statusLabel: '等待回答', isLive: true });
    expect(turn('PENDING')).toMatchObject({ status: 'WAITING_USER_INPUT', statusLabel: '等待回答', isLive: true });
    expect(turn('ANSWERED')).toMatchObject({ status: 'ANSWERED', statusLabel: '已回答', isLive: false });
    expect(turn('EXPIRED')).toMatchObject({ status: 'EXPIRED', statusLabel: '问题已过期', isLive: false });
    expect(turn('CANCELLED')).toMatchObject({ status: 'CANCELLED', statusLabel: '已停止', isLive: false });
  });

  it('待启动消息作为最后一轮，使用固定 key', () => {
    const turns = buildConversationTurns([run()], '新任务');
    expect(turns).toHaveLength(2);
    expect(turns[1]).toMatchObject({ key: PENDING_TURN_ID, status: 'PENDING', isLive: true });
    expect(turns[0].isLive).toBe(false);
  });

  it('导航阈值是 8 轮，首屏水合上限也是 8', () => {
    expect(TURN_NAVIGATOR_MIN_TURNS).toBe(8);
    expect(RECENT_TURN_HYDRATION_COUNT).toBe(8);
  });

  it('助手预览复用清洗并截断；空摘要不伪造文本', () => {
    expect(turnAssistantPreview('  第一行\n第二行  ')).toBe('第一行 第二行');
    const long = '助手结论。'.repeat(20);
    expect(turnAssistantPreview(long)).toHaveLength(60);
    expect(turnAssistantPreview(long)?.endsWith('…')).toBe(true);
    expect(turnAssistantPreview(undefined)).toBeUndefined();
    expect(turnAssistantPreview('   ')).toBeUndefined();
  });

  it('水合状态/重连标记/事件数只落到对应回合', () => {
    const turns = buildConversationTurns([
      run({ runId: 'run-a', summary: '甲轮结论' }),
      run({ runId: 'run-b', summary: '乙轮结论' }),
    ], undefined, new Date(), {
      hydrationByRunId: { 'run-a': 'summary', 'run-b': 'ready' },
      reconnectingRunIds: new Set(['run-b']),
      eventCountByRunId: { 'run-a': 9, 'run-b': 3 },
    });
    expect(turns[0]).toMatchObject({ hydration: 'summary', assistantPreview: '甲轮结论' });
    expect(turns[0].eventCount).toBeUndefined();
    expect(turns[0].reconnecting).toBeUndefined();
    expect(turns[1]).toMatchObject({ hydration: 'ready', reconnecting: true, eventCount: 3 });
  });

  it('未知 status 显示“未知状态”，不抛错；耗时只从合法起止时间计算', () => {
    expect(turnStatusLabel('FUTURE_STATUS')).toBe('未知状态');
    expect(turnStatusLabel(undefined)).toBe('未知状态');
    expect(turnDurationMs('2026-01-01T00:00:00Z', '2026-01-01T00:00:03Z')).toBe(3000);
    expect(turnDurationMs('2026-01-01T00:00:03Z', '2026-01-01T00:00:00Z')).toBeUndefined();
    expect(turnDurationMs(undefined, '2026-01-01T00:00:03Z')).toBeUndefined();
  });
});
