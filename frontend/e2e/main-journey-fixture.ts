import type { Page, Route } from '@playwright/test';

/** 契约层默认拦截 8091；本地隔离取证时可用 E2E_API_ORIGIN 指向独立前端使用的 API 基址。 */
const API_ORIGIN = process.env.E2E_API_ORIGIN ?? 'http://127.0.0.1:8091';

/**
 * 主旅程契约层 fixture：不依赖 Java/Python 服务与真实账号。
 *
 * 通过路由拦截同时提供认证、Runtime v1 API、SSE 与回放，覆盖
 * 首页发送 → /c/:id → 流式 → 停止 → “已停止” → 刷新恢复 → 产物/检查器。
 * 事件字段与 `RuntimeEventApiDataSource.ensureRuntimeEvent` 的校验保持一致。
 */

export const MAIN_SESSION_ID = 'e2e-main-session';
export const MAIN_RUN_ID = 'e2e-main-run';
export const MAIN_REQUEST_ID = 'e2e-main-request';
export const MAIN_AGENT_ID = 'e2e-main-agent';
export const MAIN_ARTIFACT_ID = 'e2e-main-artifact';
export const MAIN_ARTIFACT_NAME = '主旅程验收报告.md';
/** 预览正文；同时包含文件名，供检查器 viewer 的可见文本断言。 */
export const MAIN_ARTIFACT_PREVIEW_TEXT = '主旅程输入、运行状态与产物已核对完成。';

const occurredAt = '2026-11-30T10:00:00.000Z';
const userTask = '为 Wave 收口整理一份主旅程验收结论。';

export interface MainJourneyState {
  createSessionCalls: number;
  runCalls: number;
  cancelCalls: number;
  lastTask: string;
  /** 首次发送成功后会话已创建，后续列表与回放可见。 */
  sessionCreated: boolean;
  /** Run 已到达终态（停止或完成），刷新恢复应返回完整回放。 */
  runFinished: boolean;
  cancelled: boolean;
  completed: boolean;
}

/** 供测试直接读取的默认任务文案。 */
export const MAIN_JOURNEY_TASK = userTask;

function runtimeEvent(sequence: number, eventType: string, payload: Record<string, unknown>, sessionId = MAIN_SESSION_ID) {
  return {
    schemaVersion: 'v1',
    eventId: `e2e-main-event-${sequence}`,
    sequence,
    eventType,
    occurredAt,
    sessionId,
    runId: MAIN_RUN_ID,
    requestId: MAIN_REQUEST_ID,
    agentId: MAIN_AGENT_ID,
    payload,
  };
}

function journeyEvents(task: string): Array<Record<string, unknown>> {
  return [
    runtimeEvent(1, 'RUN_STARTED', { status: 'RUNNING', task }),
    runtimeEvent(2, 'LLM_RESPONSE', {
      llmInvocationId: 'e2e-main-llm-1',
      stepNo: 1,
      model: 'fixture-model',
      scene: 'react-think',
      text: '正在核对主旅程的输入、运行状态与产物。',
    }),
    runtimeEvent(3, 'TOOL_RESULT', {
      toolInvocationId: 'e2e-main-tool-1',
      toolName: 'skill_write_tool',
      status: 'SUCCEEDED',
      association: 'PERSISTED',
      argumentsSummary: `path=/workspace/${MAIN_ARTIFACT_NAME}`,
      observation: '已写入验收报告草稿。',
      artifactIds: [MAIN_ARTIFACT_ID],
    }),
    runtimeEvent(4, 'ARTIFACT_CREATED', {
      artifactId: MAIN_ARTIFACT_ID,
      reference: `artifact:${MAIN_ARTIFACT_ID}`,
      name: MAIN_ARTIFACT_NAME,
      artifactType: 'report',
      mimeType: 'text/markdown',
      size: 2048,
      summary: '主旅程契约层产出的验收报告。',
      visibility: 'VISIBLE',
      sourceToolInvocationId: 'e2e-main-tool-1',
      accessState: 'AVAILABLE',
      previewSupported: true,
      downloadSupported: true,
      preview: { kind: 'markdown', schemaVersion: 'v1' },
    }),
  ];
}

function terminalEvent(status: 'CANCELLED' | 'COMPLETED'): Record<string, unknown> {
  return status === 'CANCELLED'
    ? runtimeEvent(5, 'RUN_CANCELLED', { status: 'CANCELLED', message: '运行已由用户停止' })
    : runtimeEvent(5, 'RUN_COMPLETED', {
      status: 'COMPLETED',
      summary: '主旅程已经完成：输入、工具调用与产物均可在同一会话回看。',
      artifactIds: [MAIN_ARTIFACT_ID],
      artifactSelection: 'explicit',
    });
}

function sessionSummary() {
  return {
    sessionId: MAIN_SESSION_ID,
    title: '主旅程验收',
    updatedAt: occurredAt,
    runCount: 1,
  };
}

function replayPayload(state: MainJourneyState) {
  const events = [...journeyEvents(state.lastTask || userTask)];
  if (state.cancelled || state.completed) {
    events.push(terminalEvent(state.cancelled ? 'CANCELLED' : 'COMPLETED'));
  }
  return {
    runId: MAIN_RUN_ID,
    sessionId: MAIN_SESSION_ID,
    requestId: MAIN_REQUEST_ID,
    agentId: MAIN_AGENT_ID,
    task: state.lastTask || userTask,
    status: state.cancelled ? 'CANCELLED' : state.completed ? 'COMPLETED' : 'RUNNING',
    startedAt: occurredAt,
    finishedAt: state.cancelled || state.completed ? occurredAt : undefined,
    // 与 RUN_COMPLETED 事件保持一致；取消态不伪造 summary。
    summary: state.completed
      ? '主旅程已经完成：输入、工具调用与产物均可在同一会话回看。'
      : undefined,
    historical: true,
    events,
  };
}

function envelope(data: unknown) {
  return JSON.stringify({ code: '0000', data });
}

function sseBody(events: Array<Record<string, unknown>>) {
  return events.map((event) => `event: runtime-event\ndata: ${JSON.stringify(event)}\n\n`).join('');
}

/**
 * 安装契约层拦截。`terminalOn` 决定发送后 SSE 是否直接以完成态结束：
 * - 'none'：保持 RUNNING，用于停止旅程；
 * - 'completed'：直接 RUN_COMPLETED，用于流式结束 + 产物 + 检查器旅程。
 */
export function installMainJourneyContract(page: Page, options: { terminalOn?: 'none' | 'completed'; failRun?: boolean } = {}): MainJourneyState {
  const state: MainJourneyState = {
    createSessionCalls: 0,
    runCalls: 0,
    cancelCalls: 0,
    lastTask: '',
    sessionCreated: false,
    runFinished: false,
    cancelled: false,
    completed: false,
  };

  const cors = (route: Route) => {
    const origin = route.request().headers().origin ?? 'http://127.0.0.1:5173';
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type,Accept',
      'Access-Control-Expose-Headers': 'X-Run-Id, X-Request-Id',
    };
  };

  void page.route(`${API_ORIGIN}/api/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const headers = cors(route);

    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });

    const json = (data: unknown, status = 200) => route.fulfill({
      status, contentType: 'application/json', headers, body: envelope(data),
    });

    if (path === '/api/auth/refresh' && method === 'POST') {
      return json({
        accessToken: 'e2e-contract-access-token',
        expiresIn: 3600,
        account: { userId: 'e2e-user', loginName: 'e2e-contract', nickname: '契约层用户', role: 'USER' },
      });
    }

    if (path.endsWith('/runtime-events/agents')) {
      return json([{ agentId: MAIN_AGENT_ID, displayName: '研究分析 Agent', available: true }]);
    }

    if (path.endsWith('/runtime-events/sessions') && method === 'GET') {
      return json(state.sessionCreated ? [sessionSummary()] : []);
    }

    if (path.endsWith('/conversation-files/sessions') && method === 'POST') {
      state.createSessionCalls += 1;
      state.sessionCreated = true;
      return json({ sessionId: MAIN_SESSION_ID, token: 'e2e-file-token', expiresAt: '2026-11-30T12:00:00.000Z' });
    }

    if (path.endsWith('/runtime-events/run') && method === 'POST') {
      state.runCalls += 1;
      const body = request.postDataJSON() as { message?: string; sessionId?: string };
      state.lastTask = body.message ?? userTask;
      if (options.failRun) {
        return route.fulfill({
          status: 500, contentType: 'application/json', headers,
          body: JSON.stringify({ code: 'INTERNAL_ERROR', info: '运行启动失败，请稍后重试。' }),
        });
      }
      const events = journeyEvents(state.lastTask);
      if (options.terminalOn === 'completed') {
        state.completed = true;
        state.runFinished = true;
        events.push(terminalEvent('COMPLETED'));
      }
      return route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        headers: {
          ...headers,
          'Cache-Control': 'no-cache',
          'X-Run-Id': MAIN_RUN_ID,
          'X-Request-Id': MAIN_REQUEST_ID,
        },
        body: sseBody(events),
      });
    }

    if (/\/runtime-events\/runs\/[^/]+\/cancel$/.test(path) && method === 'POST') {
      state.cancelCalls += 1;
      state.cancelled = true;
      state.runFinished = true;
      return json({ runId: MAIN_RUN_ID, status: 'CANCELLED', accepted: true });
    }

    if (/\/runtime-events\/runs\/[^/]+$/.test(path) && method === 'GET') {
      return json(replayPayload(state));
    }

    if (/\/runtime-events\/sessions\/[^/]+$/.test(path) && method === 'GET') {
      const replays = state.runFinished ? [replayPayload(state)] : [];
      return json({ session: sessionSummary(), replays });
    }

    if (/\/runtime-events\/sessions\/[^/]+\/desktop-controls$/.test(path)) {
      return json([]);
    }

    // 真实契约：GET /api/v1/artifacts/runs/{runId}/{artifactId}/preview
    // 成功返回原始文本（非 envelope），非二进制内容固定 text/plain; charset=UTF-8。
    // 见 WhatUWish-trigger ArtifactContentController#preview 与前端
    // HttpArtifactContentDataSource#loadPreview。
    if (/\/api\/v1\/artifacts\/runs\/[^/]+\/[^/]+\/preview$/.test(path) && method === 'GET') {
      const match = path.match(/\/api\/v1\/artifacts\/runs\/([^/]+)\/([^/]+)\/preview$/);
      const [, runId, artifactId] = match ?? [];
      if (runId === MAIN_RUN_ID && artifactId === MAIN_ARTIFACT_ID) {
        return route.fulfill({
          status: 200,
          contentType: 'text/plain; charset=UTF-8',
          headers,
          body: `# ${MAIN_ARTIFACT_NAME}\n\n${MAIN_ARTIFACT_PREVIEW_TEXT}\n`,
        });
      }
      return route.fulfill({
        status: 404,
        contentType: 'application/json',
        headers,
        body: JSON.stringify({
          code: 'NOT_FOUND',
          info: '内容不存在或已被删除',
          error: { code: 'NOT_FOUND', message: '内容不存在或已被删除', retryable: false, action: 'BACK' },
        }),
      });
    }

    if (path.endsWith('/browser/status')) return json({ connected: false });
    if (path.endsWith('/agent-browser/status')) return json({ exists: false });

    return route.fulfill({ status: 404, headers, body: '' });
  });

  return state;
}
