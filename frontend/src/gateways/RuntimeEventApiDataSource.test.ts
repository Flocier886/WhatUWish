import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from './app-error';
import { RuntimeEventApiDataSource } from './RuntimeEventApiDataSource';

describe('RuntimeEventApiDataSource', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('HTTP 失败抛 AppError，并保留 error.code/traceId/action', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      code: 'NOT_FOUND',
      info: '内容不存在或已被删除',
      error: { code: 'NOT_FOUND', message: '内容不存在或已被删除', retryable: false, action: 'BACK', traceId: 'trace-404' },
    }), { status: 404, headers: { 'Content-Type': 'application/json', 'X-Trace-Id': 'trace-404' } })));

    const failure = await new RuntimeEventApiDataSource().getConversation('missing-session').catch((cause: unknown) => cause);

    expect(failure).toBeInstanceOf(AppError);
    expect(failure).toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
      message: '内容不存在或已被删除',
      action: 'BACK',
      traceId: 'trace-404',
    });
  });

  it('D172：未落账空会话仅按统一 404 错误码兜底，非 NOT_FOUND 原样抛错', async () => {
    const source = new RuntimeEventApiDataSource();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({
      code: '0000', data: { sessionId: 'shell-1' },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    const shell = await source.createSession();

    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        code: '404', info: '未找到该会话历史',
        error: { code: 'NOT_FOUND', message: '未找到该会话历史', retryable: false, action: 'BACK', traceId: 'trace-shell' },
      }), { status: 404, headers: { 'Content-Type': 'application/json', 'X-Trace-Id': 'trace-shell' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        code: '404', info: '内容不存在',
        error: { code: 'FORBIDDEN', message: '无权限', retryable: false, action: 'BACK', traceId: 'trace-other' },
      }), { status: 404, headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        code: '404', info: '内容不存在',
        error: { code: 'NOT_FOUND', message: '未找到该会话历史', retryable: false, action: 'BACK', traceId: 'trace-after' },
      }), { status: 404, headers: { 'Content-Type': 'application/json' } })));

    expect(await source.getConversation('shell-1')).toEqual({ session: shell, replays: [], hasMore: false });
    await expect(source.getConversation('shell-1')).rejects.toMatchObject({ status: 404, code: 'FORBIDDEN' });
    await expect(source.getConversation('shell-1', 'cursor-1')).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('D184：会话摘要映射 artifactCount，供删除影响统计免扫 Replay', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      code: '0000', data: {
        sessions: [{ sessionId: 'session-count', title: '计数会话', updatedAt: '2026-12-17T00:00:00Z', runCount: 4, artifactCount: 3 }],
        hasMore: false,
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })));

    const page = await new RuntimeEventApiDataSource().listSessions();

    expect(page.sessions[0]).toMatchObject({ sessionId: 'session-count', runCount: 4, artifactCount: 3 });
  });

  it('启动 Run 失败时解析 JSON envelope，而不是把响应当作 SSE', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      code: 'FORBIDDEN',
      info: '你没有访问此资源的权限',
      error: { code: 'FORBIDDEN', message: '你没有访问此资源的权限', retryable: false, action: 'BACK', traceId: 'trace-run' },
    }), { status: 403, headers: { 'Content-Type': 'application/json' } })));

    await expect(new RuntimeEventApiDataSource().startRun({
      agentId: 'research-react-agent', task: '任务', sessionId: 'session-a',
    })).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403, traceId: 'trace-run' });
  });

  it('从 Runtime Event 目录加载新 ReAct，而不是读取旧数据库 Agent 接口', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      code: '0000',
      data: [{
        agentId: 'react-runtime',
        displayName: 'ReAct Runtime',
        description: '独立运行时能力',
        available: true,
      }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    const agents = await new RuntimeEventApiDataSource().listAgents();

    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8091/api/v1/runtime-events/agents',
      expect.objectContaining({ credentials: 'include' }),
    );
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('Accept')).toBe('application/json');
    expect(agents).toEqual([{
      agentId: 'react-runtime',
      name: 'ReAct Runtime',
      description: '独立运行时能力',
      availability: 'AVAILABLE',
    }]);
  });

  it('保留后端对不可用运行时能力的明确状态', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      code: '0000',
      data: [{ agentId: 'future-runtime', displayName: 'Future Runtime' }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })));

    const [agent] = await new RuntimeEventApiDataSource().listAgents();

    expect(agent.availability).toBe('UNAVAILABLE');
  });

  it('从 HTTP 恢复历史 Session', async () => {
    const event = { schemaVersion: 'v1', eventId: 'history:run-a:final', sequence: 1, eventType: 'RUN_COMPLETED', occurredAt: '2026-07-25T12:00:00.000Z', sessionId: 'session-a', runId: 'run-a', requestId: 'request-a', agentId: 'react-runtime', payload: { status: 'COMPLETED', summary: 'done' } };
    vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string) => {
      if (url.includes('/sessions?')) return Promise.resolve(new Response(JSON.stringify({ code: '0000', data: [{ sessionId: 'session-a', title: '历史会话', updatedAt: '2026-07-25T12:00:00.000Z', runCount: 1 }] }), { status: 200 }));
      return Promise.resolve(new Response(JSON.stringify({ code: '0000', data: { session: { sessionId: 'session-a', title: '历史会话', updatedAt: '2026-07-25T12:00:00.000Z', runCount: 1 }, replays: [{ runId: 'run-a', sessionId: 'session-a', requestId: 'request-a', agentId: 'react-runtime', task: '测试任务', status: 'COMPLETED', historical: true, dataIncomplete: false, events: [event] }] } }), { status: 200 }));
    }));
    const source = new RuntimeEventApiDataSource();
    expect((await source.listSessions()).sessions.map((session) => session.sessionId)).toEqual(['session-a']);
    const conversation = await source.getConversation('session-a');
    expect(conversation.replays[0].run.isHistorical).toBe(true);
    expect(conversation.replays[0].events[0].eventType).toBe('RUN_COMPLETED');
  });

  it('S2b：映射回放 contextUsage/tokenSummary，maxTokens 与 cached 缺失保持 null；旧回放不新增字段', async () => {
    const base = { sessionId: 'session-a', requestId: 'request-a', agentId: 'react-runtime', task: '测试任务', status: 'COMPLETED', historical: true };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: '0000', data: {
      session: { sessionId: 'session-a', title: '历史会话', updatedAt: '2026-07-25T12:00:00.000Z', runCount: 2 },
      replays: [
        {
          ...base, runId: 'run-observable',
          contextUsage: {
            promptTokens: 6400, completionTokens: null, maxTokens: null, used: 6400,
            source: 'measured', cacheStatus: 'NOT_SUPPORTED',
          },
          tokenSummary: {
            promptTokens: 6400, completionTokens: 200, totalTokens: 6600,
            cachedPromptTokens: null, invocationCount: 2, failedInvocationCount: 1,
          },
          events: [{ schemaVersion: 'v1', eventId: 'e-1', sequence: 1, eventType: 'LLM_FAILED', occurredAt: '2026-07-25T12:00:00.000Z', sessionId: 'session-a', runId: 'run-observable', requestId: 'request-a', agentId: 'react-runtime', payload: { llmInvocationId: 'llm-1', stepNo: 1, status: 'FAILED', errorCode: 'UPSTREAM_TIMEOUT', latencyMs: 1200 } }],
        },
        { ...base, runId: 'run-legacy', status: 'FAILED', events: [] },
      ],
    } }), { status: 200 })));

    const conversation = await new RuntimeEventApiDataSource().getConversation('session-a');
    const observable = conversation.replays[0];
    expect(observable.run.contextUsage).toEqual({
      promptTokens: 6400, completionTokens: null, maxTokens: null, used: 6400,
      source: 'measured', cacheStatus: 'NOT_SUPPORTED',
    });
    expect(observable.run.tokenSummary).toEqual({
      promptTokens: 6400, completionTokens: 200, totalTokens: 6600,
      cachedPromptTokens: null, invocationCount: 2, failedInvocationCount: 1,
    });
    expect(observable.events[0].eventType).toBe('LLM_FAILED');
    expect(conversation.replays[1].run.contextUsage).toBeUndefined();
    expect(conversation.replays[1].run.tokenSummary).toBeUndefined();
  });

  it('从后端统一历史恢复受控会话，无需浏览器令牌', async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/sessions?')) return Promise.resolve(new Response(JSON.stringify({ code: '0000', data: [
        { sessionId: 'controlled-session', title: '搜索测试', updatedAt: '2026-11-14T12:00:00Z', runCount: 1 },
      ] }), { status: 200 }));
      return Promise.resolve(new Response(JSON.stringify({ code: '0000', data: {
        session: { sessionId: 'controlled-session', title: '搜索测试', updatedAt: '2026-11-14T12:00:00Z', runCount: 1 }, replays: [],
      } }), { status: 200 }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const source = new RuntimeEventApiDataSource();
    expect(await source.listSessions()).toMatchObject({ sessions: [{ sessionId: 'controlled-session', title: '搜索测试', runCount: 1 }], hasMore: false });
    await source.getConversation('controlled-session');
    expect(new Headers(fetchMock.mock.calls[1][1].headers).get('Accept')).toBe('application/json');
  });

  it('历史映射接受 TOOL_STARTED 并保留给 reducer 做安全白名单清洗', async () => {
    const started = { schemaVersion: 'v1', eventId: 'history:run-a:tool-started', sequence: 1, eventType: 'TOOL_STARTED', occurredAt: '2026-08-16T12:00:00.000Z', sessionId: 'session-a', runId: 'run-a', requestId: 'request-a', agentId: 'react-runtime', payload: { toolInvocationId: 'tool-1', toolName: 'skill_view', status: 'RUNNING', argumentsSummary: 'path=report.md' } };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: '0000', data: { session: { sessionId: 'session-a', title: '历史会话', updatedAt: '2026-08-16T12:00:00.000Z', runCount: 1 }, replays: [{ runId: 'run-a', sessionId: 'session-a', requestId: 'request-a', agentId: 'react-runtime', task: '测试任务', status: 'RUNNING', historical: true, events: [started] }] } }), { status: 200 })));

    const conversation = await new RuntimeEventApiDataSource().getConversation('session-a');

    expect(conversation.replays[0].events[0]).toMatchObject({ eventType: 'TOOL_STARTED', payload: { toolInvocationId: 'tool-1', status: 'RUNNING' } });
  });

  it('校验 Live Report delta，但拒绝将不完整 delta 当作 Runtime Event', async () => {
    const delta = { schemaVersion: 'v1', eventId: 'live-delta-1', sequence: 1, eventType: 'REPORT_CONTENT_DELTA', occurredAt: '2026-08-28T12:00:00.000Z', sessionId: 'session-a', runId: 'run-a', requestId: 'request-a', agentId: 'react-runtime', payload: { schemaVersion: 'report.content_delta.v1', toolInvocationId: 'tool-1', toolName: 'report_tool', outputType: 'html', chunkIndex: 1, content: '<h1>草稿</h1>' } };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: '0000', data: { session: { sessionId: 'session-a', title: 'Live', updatedAt: '2026-08-28T12:00:00.000Z', runCount: 1 }, replays: [{ runId: 'run-a', sessionId: 'session-a', requestId: 'request-a', agentId: 'react-runtime', task: '测试任务', status: 'RUNNING', historical: true, events: [delta] }] } }), { status: 200 })));

    const conversation = await new RuntimeEventApiDataSource().getConversation('session-a');

    expect(conversation.replays[0].events[0].eventType).toBe('REPORT_CONTENT_DELTA');
  });

  it('停止请求按 T-02 envelope 解析 200 accepted=true/false', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        code: '0000', info: '已请求停止', data: { runId: 'run-1', status: 'CANCELLING', accepted: true },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        code: '0000', info: '运行已结束', data: { runId: 'run-1', status: 'COMPLETED', accepted: false },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const source = new RuntimeEventApiDataSource();

    expect(await source.cancelRun('run-1')).toEqual({ runId: 'run-1', status: 'CANCELLING', accepted: true });
    expect(await source.cancelRun('run-1')).toEqual({ runId: 'run-1', status: 'COMPLETED', accepted: false });
    expect(fetchMock.mock.calls[0][0]).toContain('/api/v1/runtime-events/runs/run-1/cancel');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST' });
  });

  it('停止请求把 409/404 交给统一错误契约', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        code: 'RUN_NOT_CANCELLABLE', info: '该运行已经结束，无需停止。',
        error: { code: 'RUN_NOT_CANCELLABLE', message: '该运行已经结束，无需停止。', retryable: false, action: 'BACK', traceId: 'trace-409' },
      }), { status: 409, headers: { 'Content-Type': 'application/json', 'X-Trace-Id': 'trace-409' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        code: 'NOT_FOUND', info: '运行不存在或已被删除。',
        error: { code: 'NOT_FOUND', message: '运行不存在或已被删除。', retryable: false, action: 'BACK', traceId: 'trace-404' },
      }), { status: 404, headers: { 'Content-Type': 'application/json', 'X-Trace-Id': 'trace-404' } })));
    const source = new RuntimeEventApiDataSource();

    await expect(source.cancelRun('run-1')).rejects.toMatchObject({
      status: 409, code: 'RUN_NOT_CANCELLABLE', action: 'BACK', traceId: 'trace-409',
    });
    await expect(source.cancelRun('run-1')).rejects.toMatchObject({
      status: 404, code: 'NOT_FOUND', traceId: 'trace-404',
    });
  });

  it('停止请求网络失败时抛出带固定文案的 AppError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));

    const failure = await new RuntimeEventApiDataSource().cancelRun('run-1').catch((cause: unknown) => cause);

    expect(failure).toBeInstanceOf(AppError);
    expect(failure).toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
      message: '网络不可用，停止请求未发送。',
      retryable: true,
      action: 'RETRY',
    });
  });

  describe('T-20261210-86 运行中指导 injectRun', () => {
    it('解析 queued/new_run/cancelling/waiting_user_input 四种 200 结果', async () => {
      const cases = [
        { accepted: true, mode: 'queued', runId: 'run-1', message: null },
        { accepted: false, mode: 'new_run', runId: 'run-1', message: '当前运行已结束，请作为新消息发送' },
        { accepted: false, mode: 'cancelling', runId: 'run-1', message: '正在停止，未加入指导' },
        { accepted: false, mode: 'waiting_user_input', runId: 'run-1', message: '正在等待你的回答，请先回答' },
      ] as const;
      const fetchMock = vi.fn();
      cases.forEach((data) => fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
        code: '0000', info: 'ok', data,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
      vi.stubGlobal('fetch', fetchMock);
      const source = new RuntimeEventApiDataSource();

      const queued = await source.injectRun('run-1', '先查官方文档');
      expect(queued).toEqual({ accepted: true, mode: 'queued', runId: 'run-1' });
      expect(fetchMock.mock.calls[0][0]).toContain('/api/v1/runtime-events/runs/run-1/inject');
      expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST' });
      expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ text: '先查官方文档' });

      expect(await source.injectRun('run-1', '继续')).toMatchObject({ accepted: false, mode: 'new_run', message: '当前运行已结束，请作为新消息发送' });
      expect(await source.injectRun('run-1', '继续')).toMatchObject({ accepted: false, mode: 'cancelling' });
      expect(await source.injectRun('run-1', '继续')).toMatchObject({ accepted: false, mode: 'waiting_user_input' });
    });

    it('400/404 走统一错误契约，网络失败映射为可重试 NETWORK_ERROR', async () => {
      vi.stubGlobal('fetch', vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({
          code: 'RUN_INJECT_TEXT_EMPTY',
          info: '指导内容不能为空',
          error: { code: 'VALIDATION_FAILED', message: '指导内容不能为空', retryable: false, action: 'FIX_INPUT', traceId: 'trace-400' },
        }), { status: 400, headers: { 'Content-Type': 'application/json', 'X-Trace-Id': 'trace-400' } }))
        .mockResolvedValueOnce(new Response(JSON.stringify({
          code: 'RESOURCE_NOT_FOUND', info: '运行不存在或已被删除',
          error: { code: 'NOT_FOUND', message: '运行不存在或已被删除', retryable: false, action: 'BACK', traceId: 'trace-404' },
        }), { status: 404, headers: { 'Content-Type': 'application/json', 'X-Trace-Id': 'trace-404' } }))
        .mockRejectedValueOnce(new TypeError('fetch failed')));
      const source = new RuntimeEventApiDataSource();

      await expect(source.injectRun('run-1', 'x')).rejects.toMatchObject({
        status: 400, code: 'VALIDATION_FAILED', action: 'FIX_INPUT', traceId: 'trace-400',
      });
      await expect(source.injectRun('run-1', 'x')).rejects.toMatchObject({
        status: 404, code: 'NOT_FOUND', traceId: 'trace-404',
      });
      await expect(source.injectRun('run-1', 'x')).rejects.toMatchObject({
        status: 0, code: 'NETWORK_ERROR', retryable: true, message: '网络不可用，指导未加入，文字已保留。',
      });
    });

    it('拒绝 runId 回传不一致或未知 mode 的响应', async () => {
      vi.stubGlobal('fetch', vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({
          code: '0000', data: { accepted: true, mode: 'queued', runId: 'other-run' },
        }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({
          code: '0000', data: { accepted: true, mode: 'unknown', runId: 'run-1' },
        }), { status: 200 })));
      const source = new RuntimeEventApiDataSource();

      await expect(source.injectRun('run-1', 'x')).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE', status: 502 });
      await expect(source.injectRun('run-1', 'x')).rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE', status: 502 });
    });
  });

  it('SSE 将 RUN_CANCELLED 视为终态，不误报收到终态前断开', async () => {
    const base = { schemaVersion: 'v1', occurredAt: '2026-11-29T00:00:00Z',
      sessionId: 'session-a', runId: 'run-cancel', requestId: 'request-cancel', agentId: 'react-runtime' };
    const started = { ...base, eventId: 'event-1', sequence: 1, eventType: 'RUN_STARTED', payload: { status: 'RUNNING', task: '任务' } };
    const cancelled = { ...base, eventId: 'event-2', sequence: 2, eventType: 'RUN_CANCELLED', payload: { status: 'CANCELLED', message: '用户已停止运行' } };
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(`event: runtime-event\ndata: ${JSON.stringify(started)}\n\n`));
        controller.enqueue(encoder.encode(`event: runtime-event\ndata: ${JSON.stringify(cancelled)}\n\n`));
        controller.close();
      },
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, {
      status: 200, headers: { 'X-Run-Id': 'run-cancel', 'X-Request-Id': 'request-cancel' },
    })));
    const source = new RuntimeEventApiDataSource();
    const run = await source.startRun({ agentId: 'react-runtime', sessionId: 'session-a', task: '任务' });
    const listener = vi.fn();

    await expect(source.subscribeRunEvents(run.runId, listener, new AbortController().signal)).resolves.toBeUndefined();

    expect(listener.mock.calls.map(([event]) => event.eventType)).toEqual(['RUN_STARTED', 'RUN_CANCELLED']);
  });

  it('SSE 放行 TOOL_ARGS_DELTA、LLM_STREAM_DELTA 与 LLM_REASONING，不把 live 增量当成协议损坏', async () => {
    const base = { schemaVersion: 'v1', occurredAt: '2026-12-06T00:00:00Z',
      sessionId: 'session-a', runId: 'run-stream', requestId: 'request-stream', agentId: 'react-runtime' };
    const started = { ...base, eventId: 'event-1', sequence: 1, eventType: 'RUN_STARTED', payload: { status: 'RUNNING', task: '任务' } };
    const toolArgs = { ...base, eventId: 'event-tool-args', sequence: 2, eventType: 'TOOL_ARGS_DELTA', payload: {
      llmInvocationId: 'llm-1', stepNo: 2, toolCallId: 'call-1', toolName: 'workspace_write',
      argumentsDelta: '{"path":"outputs/re', chunkIndex: 1,
    } };
    const delta = { ...base, eventId: 'event-2', sequence: 3, eventType: 'LLM_STREAM_DELTA', payload: {
      schemaVersion: 'llm.stream_delta.v1', llmInvocationId: 'llm-1', channel: 'content', chunkIndex: 1, text: ' ',
    } };
    const reasoning = { ...base, eventId: 'event-3', sequence: 4, eventType: 'LLM_REASONING', payload: {
      llmInvocationId: 'llm-1', scene: 'llm_reasoning', text: '先确认价格页。',
    } };
    const response = { ...base, eventId: 'event-4', sequence: 5, eventType: 'LLM_RESPONSE', payload: {
      llmInvocationId: 'llm-1', scene: 'react_tool_ask', text: '核对公开定价。',
    } };
    const completed = { ...base, eventId: 'event-5', sequence: 6, eventType: 'RUN_COMPLETED', payload: { status: 'COMPLETED', summary: '核对公开定价。' } };
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode([started, toolArgs, delta, reasoning, response, completed]
          .map((event) => `event: runtime-event\ndata: ${JSON.stringify(event)}\n\n`).join('')));
        controller.close();
      },
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, {
      status: 200, headers: { 'X-Run-Id': 'run-stream', 'X-Request-Id': 'request-stream' },
    })));
    const source = new RuntimeEventApiDataSource();
    const run = await source.startRun({ agentId: 'react-runtime', sessionId: 'session-a', task: '任务' });
    const listener = vi.fn();

    await expect(source.subscribeRunEvents(run.runId, listener, new AbortController().signal)).resolves.toBeUndefined();

    expect(listener.mock.calls.map(([event]) => event.eventType)).toEqual([
      'RUN_STARTED', 'TOOL_ARGS_DELTA', 'LLM_STREAM_DELTA', 'LLM_REASONING', 'LLM_RESPONSE', 'RUN_COMPLETED',
    ]);
  });

  it('默认 startRun 请求体不携带 maxStep；显式传入时才保留', async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(new Response(
      new ReadableStream<Uint8Array>({ start(controller) { controller.close(); } }),
      { status: 200, headers: { 'X-Run-Id': 'run-budget', 'X-Request-Id': 'request-budget' } },
    )));
    vi.stubGlobal('fetch', fetchMock);
    const source = new RuntimeEventApiDataSource();

    await source.startRun({ agentId: 'react-runtime', sessionId: 'session-a', task: '任务' });
    const defaultBody = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(defaultBody).toEqual({ aiAgentId: 'react-runtime', message: '任务', sessionId: 'session-a', fileIds: [] });
    expect(defaultBody).not.toHaveProperty('maxStep');

    await source.startRun({ agentId: 'react-runtime', sessionId: 'session-a', task: '任务', maxStep: 3 });
    const explicitBody = JSON.parse(String(fetchMock.mock.calls[1][1].body));
    expect(explicitBody.maxStep).toBe(3);
  });

  it('T-20261212-148 startRun 仅在显式替代时携带 supersedesRunId/supersedeMode', async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(new Response(
      new ReadableStream<Uint8Array>({ start(controller) { controller.close(); } }),
      { status: 200, headers: { 'X-Run-Id': 'run-new', 'X-Request-Id': 'request-new' } },
    )));
    vi.stubGlobal('fetch', fetchMock);
    const source = new RuntimeEventApiDataSource();

    await source.startRun({ agentId: 'react-runtime', sessionId: 'session-a', task: '新任务', supersedesRunId: 'run-old', supersedeMode: 'EDIT' });
    const editBody = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(editBody).toMatchObject({ message: '新任务', supersedesRunId: 'run-old', supersedeMode: 'EDIT' });

    await source.startRun({ agentId: 'react-runtime', sessionId: 'session-a', task: '', supersedesRunId: 'run-old', supersedeMode: 'REGENERATE' });
    const regenerateBody = JSON.parse(String(fetchMock.mock.calls[1][1].body));
    expect(regenerateBody).toMatchObject({ message: '', supersedesRunId: 'run-old', supersedeMode: 'REGENERATE' });
    expect(regenerateBody.supersedeMode).not.toBe('REVERT');

    await source.startRun({ agentId: 'react-runtime', sessionId: 'session-a', task: '普通任务' });
    const normalBody = JSON.parse(String(fetchMock.mock.calls[2][1].body));
    expect(normalBody).not.toHaveProperty('supersedesRunId');
    expect(normalBody).not.toHaveProperty('supersedeMode');
  });

  it('T-20261212-148 revertRun POST /revert 并解析 revertedRunIds/count', async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify({
      code: '0000', data: { revertedRunIds: ['run-2', 'run-3'], count: 2 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    vi.stubGlobal('fetch', fetchMock);
    const source = new RuntimeEventApiDataSource();

    await expect(source.revertRun('run-2', '分支回退')).resolves.toEqual({ revertedRunIds: ['run-2', 'run-3'], count: 2 });
    expect(fetchMock.mock.calls[0][0]).toContain('/api/v1/runtime-events/runs/run-2/revert');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST' });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ reason: '分支回退' });

    await source.revertRun('run-3');
    expect(JSON.parse(String(fetchMock.mock.calls[1][1].body))).toEqual({});
  });

  it('T-20261212-148 revertRun 保留具体 409 业务码并映射 AppError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      code: 'RUN_ALREADY_SUPERSEDED', info: '该运行已被替代，请刷新后查看',
      error: { code: 'CONFLICT', message: '该运行已被替代，请刷新后查看', retryable: false, action: 'REFRESH', traceId: 'trace-409' },
    }), { status: 409, headers: { 'Content-Type': 'application/json', 'X-Trace-Id': 'trace-409' } })));

    await expect(new RuntimeEventApiDataSource().revertRun('run-old')).rejects.toMatchObject({
      status: 409, code: 'RUN_ALREADY_SUPERSEDED', action: 'REFRESH', traceId: 'trace-409',
    });
  });

  it('T-20261212-148 revertRun 拒绝缺少 revertedRunIds/count 的响应', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      code: '0000', data: { revertedRunIds: 'run-2', count: '2' },
    }), { status: 200 })));

    await expect(new RuntimeEventApiDataSource().revertRun('run-2')).rejects.toMatchObject({
      code: 'UPSTREAM_UNAVAILABLE', status: 502, retryable: true,
    });
  });

  it('attachRunEvents 带 Last-Event-ID，解析 id:/多行 data/心跳并复用终态语义', async () => {
    const run = { runId: 'run-attach', sessionId: 'session-a', requestId: 'request-attach', agentId: 'react-runtime', task: '任务', status: 'RUNNING' as const };
    const base = { schemaVersion: 'v1', occurredAt: '2026-12-02T00:00:00Z', sessionId: run.sessionId, runId: run.runId,
      requestId: run.requestId, agentId: run.agentId };
    const first = { ...base, eventId: 'history:run-attach:started', sequence: 1, eventType: 'RUN_STARTED', payload: { status: 'RUNNING', task: '任务' } };
    const second = { ...base, eventId: 'history:run-attach:completed', sequence: 2, eventType: 'RUN_COMPLETED', payload: { status: 'COMPLETED', summary: '完成' } };
    const firstJson = JSON.stringify(first);
    const splitAt = firstJson.indexOf('"eventId"');
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(`: heartbeat 2026-12-02T00:00:00Z\n\n`));
        controller.enqueue(encoder.encode(`id: history:run-attach:started\nevent: runtime-event\ndata: ${firstJson.slice(0, splitAt)}\ndata: ${firstJson.slice(splitAt)}\n\n`));
        controller.enqueue(encoder.encode(`id: history:run-attach:completed\nevent: runtime-event\ndata: ${JSON.stringify(second)}\n\n`));
        controller.close();
      },
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
    vi.stubGlobal('fetch', fetchMock);
    const source = new RuntimeEventApiDataSource();
    const listener = vi.fn();
    const onCursor = vi.fn();

    await expect(source.attachRunEvents('run-attach', listener, {
      lastEventId: 'history:run-attach:previous', signal: new AbortController().signal, run,
    }, onCursor)).resolves.toBeUndefined();

    expect(fetchMock.mock.calls[0][0]).toBe('http://127.0.0.1:8091/api/v1/runtime-events/runs/run-attach/events');
    const headers = new Headers(fetchMock.mock.calls[0][1].headers);
    expect(headers.get('Accept')).toBe('text/event-stream');
    expect(headers.get('Last-Event-ID')).toBe('history:run-attach:previous');
    expect(listener.mock.calls.map(([event]) => event.eventType)).toEqual(['RUN_STARTED', 'RUN_COMPLETED']);
    expect(onCursor.mock.calls.map(([cursor]) => cursor)).toEqual(['history:run-attach:started', 'history:run-attach:completed']);
  });

  it('attachRunEvents 不带游标时不发送 Last-Event-ID，终态前关闭按可重试错误上报', async () => {
    const run = { runId: 'run-attach', sessionId: 'session-a', requestId: 'request-attach', agentId: 'react-runtime', task: '任务', status: 'RUNNING' as const };
    const started = { schemaVersion: 'v1', eventId: 'history:run-attach:started', sequence: 1, eventType: 'RUN_STARTED',
      occurredAt: '2026-12-02T00:00:00Z', sessionId: run.sessionId, runId: run.runId, requestId: run.requestId, agentId: run.agentId,
      payload: { status: 'RUNNING', task: '任务' } };
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(`id: ${started.eventId}\nevent: runtime-event\ndata: ${JSON.stringify(started)}\n\n`));
        controller.close();
      },
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(stream, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const failure = await new RuntimeEventApiDataSource().attachRunEvents('run-attach', vi.fn(), {
      signal: new AbortController().signal, run,
    }).catch((cause: unknown) => cause);

    expect(failure).toBeInstanceOf(AppError);
    expect(failure).toMatchObject({ code: 'NETWORK_ERROR', retryable: true });
    expect(new Headers(fetchMock.mock.calls[0][1].headers).has('Last-Event-ID')).toBe(false);
  });

  it('attachRunEvents 被 abort 时正常结束，不误报断线', async () => {
    const run = { runId: 'run-attach', sessionId: 'session-a', requestId: 'request-attach', agentId: 'react-runtime', task: '任务', status: 'RUNNING' as const };
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(`: heartbeat 2026-12-02T00:00:00Z\n\n`));
      },
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, { status: 200 })));
    const controller = new AbortController();

    const pending = new RuntimeEventApiDataSource().attachRunEvents('run-attach', vi.fn(), {
      signal: controller.signal, run,
    });
    controller.abort();

    await expect(pending).resolves.toBeUndefined();
  });

  it('followSessionEvents 走会话 /events 端点，解析 X-Run-Id、游标、心跳并按单 Run 校验', async () => {
    const base = { schemaVersion: 'v1', occurredAt: '2026-12-18T00:00:00Z', sessionId: 'session-a',
      runId: 'run-live', requestId: 'request-live', agentId: 'react-runtime' };
    const replayEvent = { ...base, eventId: 'history:run-live:started', sequence: 1,
      eventType: 'RUN_STARTED', payload: { status: 'RUNNING', task: '任务' } };
    const liveEvent = { ...base, eventId: 'live-1', sequence: 2,
      eventType: 'RUN_COMPLETED', payload: { status: 'COMPLETED', summary: '完成' } };
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(': heartbeat 2026-12-18T00:00:00Z\n\n'));
        controller.enqueue(encoder.encode(`id: history:run-live:started\nevent: runtime-event\ndata: ${JSON.stringify(replayEvent)}\n\n`));
        controller.enqueue(encoder.encode(`id: 7\nevent: runtime-event\ndata: ${JSON.stringify(liveEvent)}\n\n`));
        controller.close();
      },
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(stream, {
      status: 200, headers: { 'Content-Type': 'text/event-stream', 'X-Run-Id': 'run-live' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const listener = vi.fn();
    const onCursor = vi.fn();
    const onTarget = vi.fn();

    await new RuntimeEventApiDataSource().followSessionEvents('session-a', listener, {
      signal: new AbortController().signal, lastEventId: 'history:run-live:previous', onTarget,
    }, onCursor);

    expect(fetchMock.mock.calls[0][0]).toBe('http://127.0.0.1:8091/api/v1/runtime-events/sessions/session-a/events');
    const headers = new Headers(fetchMock.mock.calls[0][1].headers);
    expect(headers.get('Accept')).toBe('text/event-stream');
    expect(headers.get('Last-Event-ID')).toBe('history:run-live:previous');
    expect(onTarget).toHaveBeenCalledWith('run-live');
    expect(listener.mock.calls.map(([event]) => event.eventType)).toEqual(['RUN_STARTED', 'RUN_COMPLETED']);
    expect(onCursor.mock.calls.map(([cursor]) => cursor)).toEqual(['history:run-live:started', '7']);
  });

  it('followSessionEvents 拒绝混入其他 Run 的事件，404 走统一 AppError', async () => {
    const base = { schemaVersion: 'v1', occurredAt: '2026-12-18T00:00:00Z', sessionId: 'session-a',
      runId: 'run-live', requestId: 'request-live', agentId: 'react-runtime' };
    const first = { ...base, eventId: 'live-1', sequence: 1,
      eventType: 'RUN_STARTED', payload: { status: 'RUNNING', task: '任务' } };
    const otherRun = { ...first, eventId: 'live-2', sequence: 2, runId: 'run-other' };
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(`id: 1\nevent: runtime-event\ndata: ${JSON.stringify(first)}\n\n`));
        controller.enqueue(encoder.encode(`id: 2\nevent: runtime-event\ndata: ${JSON.stringify(otherRun)}\n\n`));
        controller.close();
      },
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, {
      status: 200, headers: { 'Content-Type': 'text/event-stream', 'X-Run-Id': 'run-live' },
    })));

    await expect(new RuntimeEventApiDataSource().followSessionEvents('session-a', vi.fn(), {
      signal: new AbortController().signal,
    })).rejects.toMatchObject({ status: 502, code: 'UPSTREAM_UNAVAILABLE' });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      code: 'RESOURCE_NOT_FOUND', info: '会话不存在或已被删除',
      error: { code: 'NOT_FOUND', message: '会话不存在或已被删除', retryable: false, action: 'BACK', traceId: 'trace-follow' },
    }), { status: 404, headers: { 'Content-Type': 'application/json', 'X-Trace-Id': 'trace-follow' } })));

    await expect(new RuntimeEventApiDataSource().followSessionEvents('session-missing', vi.fn(), {
      signal: new AbortController().signal,
    })).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND', traceId: 'trace-follow' });
  });

  it('解析会话与 Run 分页游标并透传 after', async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/sessions?')) return Promise.resolve(new Response(JSON.stringify({ code: '0000', data: {
        sessions: [{ sessionId: 'session-a', title: '分页会话', updatedAt: '2026-11-20T00:00:00Z', runCount: 1 }],
        nextCursor: 'cursor-1', hasMore: true,
      } }), { status: 200 }));
      return Promise.resolve(new Response(JSON.stringify({ code: '0000', data: {
        session: { sessionId: 'session-a', title: '分页会话', updatedAt: '2026-11-20T00:00:00Z', runCount: 1 },
        replays: [], nextCursor: 'run-cursor-1', hasMore: true,
      } }), { status: 200 }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const source = new RuntimeEventApiDataSource();

    const first = await source.listSessions();
    expect(first).toEqual({ sessions: [expect.objectContaining({ sessionId: 'session-a' })], nextCursor: 'cursor-1', hasMore: true });
    expect(fetchMock.mock.calls[0][0]).toContain('limit=20');

    const second = await source.listSessions({ after: 'cursor-1' });
    expect(second.sessions.map((session) => session.sessionId)).toEqual(['session-a']);
    expect(fetchMock.mock.calls[1][0]).toContain('after=cursor-1');

    const conversation = await source.getConversation('session-a', 'run-cursor-1');
    expect(conversation.nextCursor).toBe('run-cursor-1');
    expect(conversation.hasMore).toBe(true);
    expect(fetchMock.mock.calls[2][0]).toContain('after=run-cursor-1');
  });

  describe('HITL user inputs', () => {
    const request = {
      requestId: 'ui_1', runId: 'run-a', sessionId: 'session-a', kind: 'QUESTION',
      question: '要用哪个口径？', options: [{ id: 'opt_1', label: '按注册时间', description: '账号创建时间' }],
      allowFreeText: true, status: 'PENDING', expiresAt: '2026-12-02T08:00:00Z',
      resumeRequestId: 'resume_1', resumeRunId: 'run-resumed',
    };

    it('查询问题列表时丢弃未知状态与跨 Run 条目', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: '0000', data: [
        request,
        { ...request, requestId: 'ui_other', runId: 'run-b' },
        { ...request, requestId: 'ui_bad', status: 'UNKNOWN' },
      ] }), { status: 200 })));

      const list = await new RuntimeEventApiDataSource().listUserInputs('run-a');
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        requestId: 'ui_1', status: 'PENDING', allowFreeText: true,
        resumeRequestId: 'resume_1', resumeRunId: 'run-resumed',
      });
    });

    it('回答发送 optionId/text 并返回 resumeRequestId', async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: '0000', data: {
        requestId: 'ui_1', status: 'ANSWERED', resumeRequestId: 'resume_1',
      } }), { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);

      const ack = await new RuntimeEventApiDataSource().answerUserInput('session-a', 'ui_1', { optionId: 'opt_1', text: '备注' });
      expect(ack).toEqual({ requestId: 'ui_1', status: 'ANSWERED', resumeRequestId: 'resume_1' });
      expect(fetchMock.mock.calls[0][0]).toContain('/sessions/session-a/user-inputs/ui_1/answer');
      expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ optionId: 'opt_1', text: '备注' });
    });

    it('回答成功但缺少 resumeRequestId 时按失败处理，不猜续跑参数', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: '0000', data: {
        requestId: 'ui_1', status: 'ANSWERED',
      } }), { status: 200 })));

      await expect(new RuntimeEventApiDataSource().answerUserInput('session-a', 'ui_1', { optionId: 'opt_1' }))
        .rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE', status: 502 });
    });

    it('网络失败统一映射为可重试 NETWORK_ERROR', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

      await expect(new RuntimeEventApiDataSource().answerUserInput('session-a', 'ui_1', { optionId: 'opt_1' }))
        .rejects.toMatchObject({ status: 0, code: 'NETWORK_ERROR', retryable: true });
    });

    it('续跑读取 X-Run-Id/X-Request-Id 并返回新 Run', async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response('', {
        status: 200,
        headers: { 'X-Run-Id': 'run-resumed', 'X-Request-Id': 'resume_1' },
      }));
      vi.stubGlobal('fetch', fetchMock);

      const run = await new RuntimeEventApiDataSource().resumeUserInput('session-a', 'resume_1', 'agent-a');
      expect(run).toMatchObject({
        runId: 'run-resumed', requestId: 'resume_1', sessionId: 'session-a', agentId: 'agent-a', status: 'CONNECTING',
      });
      expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ resumeRequestId: 'resume_1', agentId: 'agent-a' });
    });

    it('T-88 解析 questions/answers；非法题目丢弃，旧响应不产生 questions', async () => {
      const multi = {
        ...request,
        question: '这次研究覆盖哪些来源？',
        questions: [
          { id: 'q1', header: '研究范围', question: '这次研究覆盖哪些来源？',
            options: [{ id: 'official', label: '仅官方文档' }, { id: 'market', label: '市场报告', description: '第三方' }],
            multiSelect: false, allowOther: true },
          { id: 'q2', question: '需要包含哪些来源？',
            options: [{ id: 'blog', label: '博客' }, { id: 'news', label: '新闻' }], multiSelect: true, allowOther: false },
          { id: '', question: '缺少 id 应丢弃' },
        ],
        answers: [
          { questionId: 'q1', optionIds: ['official'], text: '只要官方' },
          { questionId: 'q2', optionIds: ['blog', 'news'] },
        ],
      };
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: '0000', data: [
        multi, request,
      ] }), { status: 200 })));

      const list = await new RuntimeEventApiDataSource().listUserInputs('run-a');
      expect(list[0].questions).toEqual([
        {
          id: 'q1', header: '研究范围', question: '这次研究覆盖哪些来源？',
          options: [{ id: 'official', label: '仅官方文档' }, { id: 'market', label: '市场报告', description: '第三方' }],
          multiSelect: false, allowOther: true,
        },
        {
          id: 'q2', question: '需要包含哪些来源？',
          options: [{ id: 'blog', label: '博客' }, { id: 'news', label: '新闻' }],
          multiSelect: true, allowOther: false,
        },
      ]);
      expect(list[0].answers).toEqual([
        { questionId: 'q1', optionIds: ['official'], text: '只要官方' },
        { questionId: 'q2', optionIds: ['blog', 'news'] },
      ]);
      // 旧单题响应没有 questions/answers：不写空数组，Dock 走原单题布局。
      expect(list[1]).not.toHaveProperty('questions');
      expect(list[1]).not.toHaveProperty('answers');
    });

    it('T-116 会话级待答：URL/Accept 正确，只保留同 session 条目并丢弃未知字段', async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: '0000', data: [
        { ...request, storageKey: 'secret/locator', internalNote: '不应进入前端' },
        { ...request, requestId: 'ui_cross', sessionId: 'session-b' },
        { ...request, requestId: 'ui_bad', status: 'UNKNOWN' },
        { ...request, requestId: 'ui_null', expiresAt: null, runId: 'run-old' },
      ] }), { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);

      const list = await new RuntimeEventApiDataSource().listPendingUserInputs('session-a');

      expect(fetchMock).toHaveBeenCalledWith(
        'http://127.0.0.1:8091/api/v1/runtime-events/sessions/session-a/user-inputs',
        expect.objectContaining({ credentials: 'include' }),
      );
      expect(new Headers(fetchMock.mock.calls[0][1].headers).get('Accept')).toBe('application/json');
      expect(list.map((item) => item.requestId)).toEqual(['ui_1', 'ui_null']);
      expect(list[0]).not.toHaveProperty('storageKey');
      expect(list[0]).not.toHaveProperty('internalNote');
      // expiresAt=null 表示永不过期：不得据此丢弃问题。
      expect(list[1]).not.toHaveProperty('expiresAt');
    });

    it('T-116 会话级待答：非数组响应按 malformed 失败', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: '0000', data: {
        items: [request],
      } }), { status: 200 })));

      await expect(new RuntimeEventApiDataSource().listPendingUserInputs('session-a'))
        .rejects.toMatchObject({ code: 'UPSTREAM_UNAVAILABLE', status: 502, retryable: true });
    });

    it('T-116 无 agentId 的孤儿续跑仍能消费服务端真实 agent 的终态事件', async () => {
      const terminal = {
        schemaVersion: 'v1', eventId: 'e-resume-1', sequence: 1, eventType: 'RUN_COMPLETED',
        occurredAt: '2026-12-11T10:00:00.000Z', sessionId: 'session-a', runId: 'run-resumed',
        requestId: 'resume_1', agentId: 'agent-real', payload: { status: 'COMPLETED', summary: '完成' },
      };
      const body = `event: runtime-event\ndata: ${JSON.stringify(terminal)}\n\n`;
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, {
        status: 200,
        headers: { 'X-Run-Id': 'run-resumed', 'X-Request-Id': 'resume_1' },
      })));
      const source = new RuntimeEventApiDataSource();
      const run = await source.resumeUserInput('session-a', 'resume_1');
      expect(run.agentId).toBe('');

      const listener = vi.fn();
      await expect(source.subscribeRunEvents(run.runId, listener, new AbortController().signal)).resolves.toBeUndefined();
      expect(listener).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'RUN_COMPLETED' }));
    });

    it('T-88 多题回答发送 answers，不混入旧 optionId/text', async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: '0000', data: {
        requestId: 'ui_1', status: 'ANSWERED', resumeRequestId: 'resume_1',
      } }), { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);

      await new RuntimeEventApiDataSource().answerUserInput('session-a', 'ui_1', {
        answers: [
          { questionId: 'q1', optionIds: ['official'] },
          { questionId: 'q2', text: '近 30 天' },
        ],
      });

      expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ answers: [
        { questionId: 'q1', optionIds: ['official'] },
        { questionId: 'q2', text: '近 30 天' },
      ] });
    });
  });
});

describe('RuntimeEventApiDataSource T-154 会话 Run 摘要', () => {
  it('只映射轻量字段并按契约拼查询参数；未知 status 保留原值兜底', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      code: '0000',
      data: {
        // T-153 摘要 brief：只有 lastActiveAt，没有 updatedAt/runCount。
        session: { sessionId: 'session-a', title: '摘要会话', lastActiveAt: '2026-07-25T12:00:00.000Z' },
        runs: [
          {
            runId: 'run-a', sessionId: 'session-a', requestId: 'req-a', agentId: 'react-runtime',
            task: '任务 A', status: 'COMPLETED', startedAt: '2026-07-25T12:00:00.000Z',
            finishedAt: '2026-07-25T12:00:03.000Z', summary: '助手结论', error: null,
            isSuperseded: false,
          },
          {
            runId: 'run-future', sessionId: 'session-a', requestId: 'req-f', agentId: 'react-runtime',
            task: '任务 F', status: 'FUTURE_STATUS',
          },
          // 缺 requestId：整条丢弃，不产生半行。
          { runId: 'run-broken', sessionId: 'session-a', agentId: 'react-runtime', status: 'FAILED' },
          {
            runId: 'run-failed', sessionId: 'session-a', requestId: 'req-x', agentId: 'react-runtime',
            task: '任务 X', status: 'FAILED', error: { code: 'UPSTREAM_TIMEOUT', message: '上游超时' },
            isSuperseded: true, supersededByRunId: 'run-new',
          },
        ],
        nextCursor: 'cursor-2',
        hasMore: true,
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    const page = await new RuntimeEventApiDataSource().listSessionRunSummaries('session-a', { limit: 50 });

    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/v1/runtime-events/sessions/session-a/runs?limit=50');
    expect(page.runs).toHaveLength(3);
    expect(page.session?.title).toBe('摘要会话');
    expect(page.session?.updatedAt).toBe('2026-07-25T12:00:00.000Z');
    expect(page.runs[0]).toMatchObject({
      runId: 'run-a', status: 'COMPLETED', summary: '助手结论',
      startedAt: '2026-07-25T12:00:00.000Z', finishedAt: '2026-07-25T12:00:03.000Z',
    });
    // error:null 表示确实没有错误，不得伪造错误对象。
    expect(page.runs[0].error).toBeUndefined();
    expect((page.runs[0] as { events?: unknown }).events).toBeUndefined();
    expect(page.runs[1]).toMatchObject({ status: 'COMPLETED', statusRaw: 'FUTURE_STATUS' });
    expect(page.runs[2]).toMatchObject({
      runId: 'run-failed', status: 'FAILED', isSuperseded: true, supersededByRunId: 'run-new',
      error: { code: 'UPSTREAM_TIMEOUT', message: '上游超时' },
    });
    expect(page.nextCursor).toBe('cursor-2');
    expect(page.hasMore).toBe(true);
  });

  it('旧后端的扁平 errorCode/errorMessage 仍兼容', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      code: '0000',
      data: {
        session: { sessionId: 'session-a' },
        runs: [{
          runId: 'run-flat', sessionId: 'session-a', requestId: 'req-flat', agentId: 'react-runtime',
          task: '任务 Flat', status: 'FAILED', errorCode: 'UPSTREAM_TIMEOUT', errorMessage: '上游超时',
        }],
        hasMore: false,
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })));

    const page = await new RuntimeEventApiDataSource().listSessionRunSummaries('session-a');

    expect(page.runs[0].error).toEqual({ code: 'UPSTREAM_TIMEOUT', message: '上游超时' });
  });

  it('摘要 brief 用 lastActiveAt 回退 updatedAt，与缓存会话合并且不清零已有元数据', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        code: '0000',
        data: {
          sessions: [{
            sessionId: 'session-cache', title: '缓存标题', updatedAt: '2026-01-01T00:00:00.000Z', runCount: 12,
            pinned: true, archived: true, status: 'WAITING_USER_INPUT', latestSummaryText: '旧摘要',
          }],
          hasMore: false,
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        code: '0000',
        data: {
          // brief 缺 title/runCount/pinned/archived：必须保留缓存值。
          session: { sessionId: 'session-cache', lastActiveAt: '2026-02-02T00:00:00.000Z' },
          runs: [],
          hasMore: false,
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const source = new RuntimeEventApiDataSource();

    await source.listSessions();
    const page = await source.listSessionRunSummaries('session-cache');

    expect(page.session).toMatchObject({
      sessionId: 'session-cache', title: '缓存标题', updatedAt: '2026-02-02T00:00:00.000Z',
      runCount: 12, pinned: true, archived: true, status: 'WAITING_USER_INPUT',
      latestSummaryText: '旧摘要',
    });
  });

  it('摘要端点 404 原样抛 AppError，供上层回退旧详情路径', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      code: 'NOT_FOUND',
      info: '未找到该会话历史',
      error: { code: 'NOT_FOUND', message: '未找到该会话历史', retryable: false, action: 'BACK' },
    }), { status: 404, headers: { 'Content-Type': 'application/json' } })));

    await expect(new RuntimeEventApiDataSource().listSessionRunSummaries('missing-session'))
      .rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });
});
