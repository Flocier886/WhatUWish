import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  buildEnvFile,
  registerAccount,
  resolveCredentials,
  runCreateAccount,
  validateBaseUrl,
  validatePassword,
} from './create-e2e-account.mjs';

function tempDir() {
  return mkdtempSync(path.join(os.tmpdir(), 'whatuwish-e2e-test-'));
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const OK_BODY = {
  code: '0000',
  info: '成功',
  data: {
    accessToken: 'test-access-token',
    expiresIn: 900,
    account: { userId: 'u-1', loginName: 'e2e_user', nickname: 'E2E e2e_user', role: 'USER' },
  },
};

test('validateBaseUrl 仅允许 localhost/127.0.0.1，除非 E2E_ALLOW_REMOTE=1', () => {
  assert.equal(validateBaseUrl('http://127.0.0.1:18161/'), 'http://127.0.0.1:18161');
  assert.equal(validateBaseUrl('http://localhost:18161'), 'http://localhost:18161');
  assert.equal(validateBaseUrl('http://127.0.0.1:18161/prefix/'), 'http://127.0.0.1:18161/prefix');
  assert.throws(() => validateBaseUrl('https://example.com'), /仅允许 localhost/);
  assert.throws(() => validateBaseUrl('http://192.168.1.5:18161'), /仅允许 localhost/);
  assert.throws(() => validateBaseUrl(''), /缺少 E2E_API_BASE_URL/);
  assert.throws(() => validateBaseUrl('ftp://127.0.0.1'), /http\/https/);
  assert.throws(() => validateBaseUrl('http://user:pass@127.0.0.1:18161'), /不得内嵌用户名或密码/);
  assert.equal(
    validateBaseUrl('https://staging.example.com/', { allowRemote: true }),
    'https://staging.example.com',
  );
});

test('resolveCredentials 生成符合后端策略的随机凭据', () => {
  const creds = resolveCredentials({});
  assert.equal(creds.generated.loginName, true);
  assert.equal(creds.generated.password, true);
  assert.match(creds.loginName, /^e2e_\d{14}_[0-9a-f]{8}$/);
  assert.ok(Buffer.byteLength(creds.password, 'utf8') >= 8);
  assert.ok(Buffer.byteLength(creds.password, 'utf8') <= 72);
  assert.notEqual(creds.password.toLowerCase(), creds.loginName.toLowerCase());
  assert.equal(creds.nickname, `E2E ${creds.loginName}`);
});

test('resolveCredentials 校验显式登录名/密码', () => {
  const creds = resolveCredentials({ E2E_LOGIN_NAME: ' Alice ', E2E_PASSWORD: 'secret-pass-123' });
  assert.equal(creds.loginName, 'Alice');
  assert.equal(creds.password, 'secret-pass-123');
  assert.equal(creds.generated.loginName, false);
  assert.equal(creds.generated.password, false);
  assert.throws(() => resolveCredentials({ E2E_PASSWORD: 'short' }), /至少 8 字节/);
  assert.throws(
    () => resolveCredentials({ E2E_LOGIN_NAME: 'aliceuser', E2E_PASSWORD: 'ALICEUSER' }),
    /不得与登录名相同/,
  );
  assert.throws(
    () => resolveCredentials({ E2E_LOGIN_NAME: 'aliceuser', E2E_PASSWORD: 'aLiCeUsEr   ' }),
    /不得与登录名相同/,
  );
  assert.throws(
    () => resolveCredentials({ E2E_LOGIN_NAME: 'x'.repeat(65) }),
    /不得超过 64/,
  );
  assert.throws(() => validatePassword('line\nbreak1', 'user'), /换行或 NUL/);
});

test('buildEnvFile 安全引用并包含三项必需变量', () => {
  const content = buildEnvFile({
    baseUrl: 'http://127.0.0.1:18161',
    loginName: "o'hara",
    password: "p'a ss",
  });
  assert.match(content, /^E2E_API_BASE_URL='http:\/\/127\.0\.0\.1:18161'$/m);
  assert.match(content, /^E2E_LOGIN_NAME='o'\\''hara'$/m);
  assert.match(content, /^E2E_PASSWORD='p'\\''a ss'$/m);
});

test('registerAccount 调用真实注册字段并返回不含 token 的账号信息', async () => {
  let captured = null;
  const fetchImpl = async (url, init) => {
    captured = { url, init };
    return jsonResponse(200, OK_BODY);
  };
  const result = await registerAccount({
    baseUrl: 'http://127.0.0.1:18161',
    loginName: 'e2e_user',
    password: 'secret-pass-123',
    nickname: 'E2E e2e_user',
    timeoutMs: 1000,
    fetchImpl,
  });
  assert.equal(captured.url, 'http://127.0.0.1:18161/api/auth/register');
  assert.equal(captured.init.method, 'POST');
  assert.equal(captured.init.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(captured.init.body), {
    loginName: 'e2e_user',
    password: 'secret-pass-123',
    nickname: 'E2E e2e_user',
  });
  assert.equal(result.status, 200);
  assert.equal(result.account.userId, 'u-1');
  assert.equal(result.account.loginName, 'e2e_user');
  assert.equal(result.accessToken, undefined);
  assert.ok(!JSON.stringify(result).includes('test-access-token'));
});

test('registerAccount 对 LOGIN_NAME_EXISTS（HTTP 400）与 409 给出明确错误且不泄露密码', async () => {
  const fetchImpl = async () => jsonResponse(400, {
    code: 'LOGIN_NAME_EXISTS',
    info: '登录名已被占用',
    error: { code: 'VALIDATION_FAILED', message: '登录名已被占用' },
  });
  await assert.rejects(
    () => registerAccount({
      baseUrl: 'http://127.0.0.1:18161',
      loginName: 'dup',
      password: 'super-secret-password',
      nickname: 'E2E dup',
      fetchImpl,
    }),
    (error) => {
      assert.equal(error.code, 'LOGIN_NAME_EXISTS');
      assert.match(error.message, /E2E_LOGIN_NAME/);
      assert.ok(!error.message.includes('super-secret-password'));
      return true;
    },
  );

  const conflictFetch = async () => new Response('', { status: 409 });
  await assert.rejects(
    () => registerAccount({
      baseUrl: 'http://127.0.0.1:18161',
      loginName: 'dup',
      password: 'super-secret-password',
      nickname: 'E2E dup',
      fetchImpl: conflictFetch,
    }),
    (error) => error.code === 'LOGIN_NAME_EXISTS',
  );
});

test('registerAccount 对 500/未预期响应/网络错误/超时不泄露密码', async () => {
  await assert.rejects(
    () => registerAccount({
      baseUrl: 'http://127.0.0.1:18161',
      loginName: 'u',
      password: 'super-secret-password',
      nickname: 'n',
      fetchImpl: async () => jsonResponse(500, { code: 'INTERNAL', info: '服务异常' }),
    }),
    (error) => {
      assert.equal(error.code, 'REGISTER_FAILED');
      assert.match(error.message, /HTTP 500/);
      assert.match(error.message, /INTERNAL/);
      assert.ok(!error.message.includes('super-secret-password'));
      return true;
    },
  );

  await assert.rejects(
    () => registerAccount({
      baseUrl: 'http://127.0.0.1:18161',
      loginName: 'u',
      password: 'super-secret-password',
      nickname: 'n',
      fetchImpl: async () => jsonResponse(200, { code: '0000', data: {} }),
    }),
    (error) => {
      assert.equal(error.code, 'UNEXPECTED_RESPONSE');
      assert.ok(!error.message.includes('super-secret-password'));
      return true;
    },
  );

  await assert.rejects(
    () => registerAccount({
      baseUrl: 'http://127.0.0.1:18161',
      loginName: 'u',
      password: 'super-secret-password',
      nickname: 'n',
      fetchImpl: async () => {
        throw Object.assign(new Error('connect ECONNREFUSED'), { name: 'TypeError' });
      },
    }),
    (error) => {
      assert.equal(error.code, 'NETWORK_ERROR');
      assert.ok(!error.message.includes('super-secret-password'));
      return true;
    },
  );

  await assert.rejects(
    () => registerAccount({
      baseUrl: 'http://127.0.0.1:18161',
      loginName: 'u',
      password: 'super-secret-password',
      nickname: 'n',
      timeoutMs: 20,
      fetchImpl: (_url, init) => new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        });
      }),
    }),
    (error) => {
      assert.equal(error.code, 'TIMEOUT');
      assert.ok(!error.message.includes('super-secret-password'));
      return true;
    },
  );
});

test('runCreateAccount 成功时写仓库外临时 env 文件且 stdout/stderr 不含密码', async () => {
  const tmpDir = tempDir();
  try {
    const lines = [];
    const exitCode = await runCreateAccount({
      argv: [],
      env: { E2E_API_BASE_URL: 'http://127.0.0.1:18161', E2E_LOGIN_NAME: 'e2e_user' },
      tmpDir,
      out: (line) => lines.push(line),
      errOut: (line) => lines.push(line),
      fetchImpl: async () => jsonResponse(200, OK_BODY),
    });
    assert.equal(exitCode, 0);
    const text = lines.join('\n');
    const filePath = lines.find((line) => line.includes('临时凭据文件'))?.split('：').slice(1).join('：');
    assert.ok(filePath && existsSync(filePath), 'env file should exist');
    assert.ok(filePath.startsWith(path.resolve(tmpDir)));
    const content = readFileSync(filePath, 'utf8');
    const passwordMatch = content.match(/^E2E_PASSWORD='([^']+)'$/m);
    assert.ok(passwordMatch, 'env file should contain E2E_PASSWORD');
    const password = passwordMatch[1];
    assert.ok(Buffer.byteLength(password, 'utf8') >= 8);
    assert.ok(!text.includes(password), 'password must not be printed');
    assert.ok(!text.includes('test-access-token'), 'access token must not be printed');
    assert.match(content, /^E2E_API_BASE_URL='http:\/\/127\.0\.0\.1:18161'$/m);
    assert.match(content, /^E2E_LOGIN_NAME='e2e_user'$/m);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('runCreateAccount --dry-run 不发送请求、不写文件、不打印密码', async () => {
  const tmpDir = tempDir();
  try {
    const lines = [];
    let called = false;
    const exitCode = await runCreateAccount({
      argv: ['--dry-run'],
      env: {
        E2E_API_BASE_URL: 'http://127.0.0.1:18161',
        E2E_LOGIN_NAME: 'dry_user',
        E2E_PASSWORD: 'dry-run-secret-123',
      },
      tmpDir,
      out: (line) => lines.push(line),
      errOut: (line) => lines.push(line),
      fetchImpl: async () => {
        called = true;
        return jsonResponse(200, OK_BODY);
      },
    });
    assert.equal(exitCode, 0);
    assert.equal(called, false);
    const text = lines.join('\n');
    assert.match(text, /\[DRY-RUN\]/);
    assert.match(text, /dry_user/);
    assert.ok(!text.includes('dry-run-secret-123'));
    assert.match(text, /POST http:\/\/127\.0\.0\.1:18161\/api\/auth\/register/);
    assert.deepEqual(readdirSync(tmpDir), [], 'dry-run must not write files');
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('runCreateAccount 冲突返回退出码 2；缺少 URL 返回 1', async () => {
  const errors = [];
  const conflictCode = await runCreateAccount({
    argv: [],
    env: {
      E2E_API_BASE_URL: 'http://127.0.0.1:18161',
      E2E_LOGIN_NAME: 'dup',
      E2E_PASSWORD: 'secret-pass-123',
    },
    out: (line) => errors.push(line),
    errOut: (line) => errors.push(line),
    fetchImpl: async () => jsonResponse(400, { code: 'LOGIN_NAME_EXISTS', info: '登录名已被占用' }),
  });
  assert.equal(conflictCode, 2);
  assert.ok(errors.join('\n').includes('LOGIN_NAME_EXISTS'));
  assert.ok(!errors.join('\n').includes('secret-pass-123'));

  const missingCode = await runCreateAccount({
    argv: [],
    env: {},
    out: () => {},
    errOut: () => {},
  });
  assert.equal(missingCode, 1);
});
