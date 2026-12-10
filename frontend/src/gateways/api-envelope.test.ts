import { describe, expect, it } from 'vitest';
import { AppError } from './app-error';
import { readEnvelope } from './api-envelope';

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

async function failureOf(response: Response): Promise<AppError> {
  const failure = await readEnvelope<never>(response).catch((cause: unknown) => cause);
  expect(failure).toBeInstanceOf(AppError);
  return failure as AppError;
}

describe('readEnvelope', () => {
  it('code=0000 时返回 data', async () => {
    await expect(readEnvelope<{ ok: boolean }>(json({ code: '0000', info: '成功', data: { ok: true } })))
      .resolves.toEqual({ ok: true });
  });

  it('失败时优先解析 error，并保留 AUTH_FAILED 不折叠', async () => {
    const failure = await failureOf(json({
      code: 'LOGIN_FAILED',
      info: '登录名或密码错误',
      error: { code: 'AUTH_FAILED', message: '登录名或密码错误', retryable: false, action: 'FIX_INPUT', traceId: 'trace-login' },
    }, 401));

    expect(failure).toMatchObject({
      status: 401,
      code: 'AUTH_FAILED',
      message: '登录名或密码错误',
      retryable: false,
      action: 'FIX_INPUT',
      traceId: 'trace-login',
    });
  });

  it('缺 error 时用 info + 状态码兜底，并从响应头取 traceId', async () => {
    const failure = await failureOf(json({ code: 'INTERNAL_ERROR', info: '稍后再试' }, 500, { 'X-Trace-Id': 'trace-header' }));

    expect(failure).toMatchObject({ status: 500, code: 'HTTP_500', message: '稍后再试', traceId: 'trace-header' });
    expect(failure.action).toBe('CONTACT_SUPPORT');
  });

  it('旧后端 LOGIN_FAILED 归一为 AUTH_FAILED', async () => {
    const failure = await failureOf(json({ code: 'LOGIN_FAILED', info: '登录名或密码错误' }, 401));

    expect(failure.code).toBe('AUTH_FAILED');
    expect(failure.action).toBe('FIX_INPUT');
  });

  it('缺 error 且无 info 时使用状态默认文案与动作', async () => {
    const failure = await failureOf(json({ code: '404' }, 404));

    expect(failure).toMatchObject({ status: 404, code: 'HTTP_404', message: '内容不存在或已被删除' });
    expect(failure.action).toBe('BACK');
  });

  it('非 JSON 响应也能回退为 HTTP_<status>', async () => {
    const failure = await failureOf(new Response('<html>bad gateway</html>', { status: 502 }));

    expect(failure).toMatchObject({ status: 502, code: 'HTTP_502', retryable: true });
    expect(failure.action).toBe('RETRY');
  });

  it('兼容没有 json() 的响应对象', async () => {
    const failure = await failureOf({ ok: false, status: 403 } as Response);

    expect(failure).toMatchObject({ status: 403, code: 'HTTP_403', message: '你没有访问此资源的权限' });
  });

  it('409 只白名单保留 activeRunId/activeSessionId', async () => {
    const failure = await failureOf(json({
      code: 'RUN_IN_PROGRESS',
      error: {
        code: 'CONFLICT',
        message: '当前会话已有运行中的任务，请等待完成或先停止',
        details: { activeRunId: 'run-active', activeSessionId: 'session-1', extra: 'drop-me' },
      },
    }, 409));

    expect(failure.status).toBe(409);
    expect(failure.code).toBe('CONFLICT');
    expect(failure.details).toEqual({ activeRunId: 'run-active', activeSessionId: 'session-1' });
    expect(failure.details).not.toHaveProperty('extra');
  });

  it('details 中的非 string/空值键被丢弃，仍保留合法字段', async () => {
    const failure = await failureOf(json({
      code: 'RUN_IN_PROGRESS',
      error: {
        code: 'CONFLICT',
        message: '已存在运行中的任务',
        details: {
          activeRunId: 42,
          activeSessionId: ' session-1 ',
          nested: { activeRunId: 'run-hidden' },
        },
      },
    }, 409));

    expect(failure.details).toEqual({ activeSessionId: 'session-1' });
  });

  it('details 为数组/数字/空对象或缺失时不报错且不保留', async () => {
    const bodies = [
      { code: 'RUN_IN_PROGRESS', error: { code: 'CONFLICT', message: 'x', details: ['run-1'] } },
      { code: 'RUN_IN_PROGRESS', error: { code: 'CONFLICT', message: 'x', details: 7 } },
      { code: 'RUN_IN_PROGRESS', error: { code: 'CONFLICT', message: 'x', details: {} } },
      { code: 'RUN_IN_PROGRESS', error: { code: 'CONFLICT', message: 'x' } },
    ];
    for (const body of bodies) {
      const failure = await failureOf(json(body, 409));
      expect(failure.status).toBe(409);
      expect(failure.details).toBeUndefined();
    }
  });

  it('details 中两个字段都无效时整体丢弃，避免空对象扩散', async () => {
    const failure = await failureOf(json({
      code: 'RUN_IN_PROGRESS',
      error: { code: 'CONFLICT', message: 'x', details: { activeRunId: {}, activeSessionId: [] } },
    }, 409));

    expect(failure.details).toBeUndefined();
  });
});
