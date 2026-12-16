#!/usr/bin/env node
/**
 * WhatUWish T-45 真实 E2E 临时账号创建脚本（无第三方依赖）。
 *
 * 用途：调用真实后端 `POST {E2E_API_BASE_URL}/api/auth/register` 创建一次性测试账号，
 * 并把 `E2E_API_BASE_URL` / `E2E_LOGIN_NAME` / `E2E_PASSWORD` 写到仓库外的临时 .env 文件。
 * 安全约定：
 *   - 不直连 MySQL、不写数据库（只走公开注册接口）。
 *   - 不把密码写入仓库、docs/evidence、日志或 stdout；错误信息不含请求体/密码。
 *   - 默认只允许 localhost / 127.0.0.1；显式 E2E_ALLOW_REMOTE=1 才允许远程地址。
 *
 * 接口字段依据（2026-12-16 核对）：
 *   - `WhatUWish-api/src/main/java/com/flocier/api/dto/AuthRegisterRequestDTO.java:8-10`
 *     -> 请求体字段：loginName / password / nickname
 *   - `WhatUWish-trigger/src/main/java/com/flocier/trigger/http/auth/AuthController.java:40-47`
 *     -> POST /api/auth/register
 *   - `WhatUWish-case/src/main/java/com/flocier/application/agent/auth/AuthApplicationService.java:52-79`
 *     -> 昵称必填（≤64）；登录名 trim + 小写（≤64）；重复登录名抛 LOGIN_NAME_EXISTS
 *   - `WhatUWish-trigger/src/main/java/com/flocier/trigger/http/ApiExceptionHandler.java:109-115`
 *     + `WhatUWish-types/src/main/java/com/flocier/types/exception/ApiErrorCode.java:14`
 *     -> LOGIN_NAME_EXISTS 实际是 HTTP 400 + body.code=LOGIN_NAME_EXISTS（也兼容 409）
 *   - `WhatUWish-case/src/main/java/com/flocier/application/agent/auth/PasswordPolicy.java:18-45`
 *     -> 密码 8..72 字节，不得与登录名相同（忽略大小写/首尾空白）
 *   - 成功响应 envelope：`{ code: "0000", info: "成功", data: { accessToken, expiresIn, account } }`
 *     （`WhatUWish-trigger/.../AuthController.java:105-117`，`frontend/src/gateways/AuthApi.ts:9-13`）
 */
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_TIMEOUT_MS = 10_000;
export const MAX_TIMEOUT_MS = 120_000;
export const MIN_PASSWORD_BYTES = 8;
export const MAX_PASSWORD_BYTES = 72;
export const MAX_LOGIN_NAME_LENGTH = 64;
export const MAX_NICKNAME_LENGTH = 64;
export const REGISTER_PATH = '/api/auth/register';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const USAGE = `用法: node tools/e2e/create-e2e-account.mjs [--dry-run] [--help]

环境变量:
  E2E_API_BASE_URL      必填。后端地址，如 http://127.0.0.1:18161；仅允许 localhost/127.0.0.1
  E2E_ALLOW_REMOTE      设为 1 时允许非本地地址（默认拒绝）
  E2E_LOGIN_NAME        可选。未提供时生成随机登录名
  E2E_PASSWORD          可选。未提供时生成随机密码（8..72 字节）
  E2E_NICKNAME          可选。默认 "E2E <loginName>"（≤64 字符）
  E2E_REQUEST_TIMEOUT_MS 可选。请求超时毫秒，默认 ${DEFAULT_TIMEOUT_MS}，上限 ${MAX_TIMEOUT_MS}

选项:
  --dry-run             只校验配置并打印计划，不发送请求、不写文件
  --help                打印本帮助

成功后把 E2E_API_BASE_URL/E2E_LOGIN_NAME/E2E_PASSWORD 写入系统临时目录下仓库外的 .env 文件；
密码值只写文件，不打印。用后请删除该文件。`;

export class E2EAccountError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'E2EAccountError';
    this.code = code;
  }
}

export function parseArgs(argv = []) {
  let dryRun = false;
  let help = false;
  for (const arg of argv) {
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--help' || arg === '-h') {
      help = true;
    } else {
      throw new E2EAccountError('INVALID_ARGUMENT', `未知参数：${arg}（使用 --help 查看用法）`);
    }
  }
  return { dryRun, help };
}

export function validateBaseUrl(raw, { allowRemote = false } = {}) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) {
    throw new E2EAccountError('MISSING_BASE_URL', '缺少 E2E_API_BASE_URL；示例：E2E_API_BASE_URL=http://127.0.0.1:18161');
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new E2EAccountError('INVALID_BASE_URL', 'E2E_API_BASE_URL 不是合法 URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new E2EAccountError('INVALID_BASE_URL', 'E2E_API_BASE_URL 仅支持 http/https');
  }
  if (url.username || url.password) {
    throw new E2EAccountError('INVALID_BASE_URL', 'E2E_API_BASE_URL 不得内嵌用户名或密码');
  }
  if (url.search || url.hash) {
    throw new E2EAccountError('INVALID_BASE_URL', 'E2E_API_BASE_URL 不得包含查询串或 hash');
  }
  const host = url.hostname.toLowerCase();
  if (!LOCAL_HOSTS.has(host) && !allowRemote) {
    throw new E2EAccountError(
      'REMOTE_NOT_ALLOWED',
      `E2E_API_BASE_URL 仅允许 localhost/127.0.0.1（当前 host=${host}）；如确需远程请显式设置 E2E_ALLOW_REMOTE=1`,
    );
  }
  const pathname = url.pathname.replace(/\/+$/, '');
  return `${url.protocol}//${url.host}${pathname}`;
}

export function parseTimeoutMs(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_TIMEOUT_MS;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new E2EAccountError('INVALID_TIMEOUT', `E2E_REQUEST_TIMEOUT_MS 必须是正整数毫秒，当前：${raw}`);
  }
  return Math.min(parsed, MAX_TIMEOUT_MS);
}

export function validateLoginName(raw) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) {
    throw new E2EAccountError('INVALID_LOGIN_NAME', 'E2E_LOGIN_NAME 不能为空');
  }
  if (value.length > MAX_LOGIN_NAME_LENGTH) {
    throw new E2EAccountError('INVALID_LOGIN_NAME', `E2E_LOGIN_NAME 不得超过 ${MAX_LOGIN_NAME_LENGTH} 个字符`);
  }
  if (/[\r\n\0]/.test(value)) {
    throw new E2EAccountError('INVALID_LOGIN_NAME', 'E2E_LOGIN_NAME 不得包含换行或 NUL 字符');
  }
  return value;
}

export function validatePassword(password, loginName) {
  if (typeof password !== 'string' || password.length === 0) {
    throw new E2EAccountError('INVALID_PASSWORD', 'E2E_PASSWORD 不能为空');
  }
  if (/[\r\n\0]/.test(password)) {
    throw new E2EAccountError('INVALID_PASSWORD', 'E2E_PASSWORD 不得包含换行或 NUL 字符（避免破坏 env 文件）');
  }
  const bytes = Buffer.byteLength(password, 'utf8');
  if (bytes < MIN_PASSWORD_BYTES) {
    throw new E2EAccountError('INVALID_PASSWORD', `E2E_PASSWORD 至少 ${MIN_PASSWORD_BYTES} 字节`);
  }
  if (bytes > MAX_PASSWORD_BYTES) {
    throw new E2EAccountError('INVALID_PASSWORD', `E2E_PASSWORD 不得超过 ${MAX_PASSWORD_BYTES} 字节`);
  }
  if (password.trim().toLowerCase() === loginName.trim().toLowerCase()) {
    throw new E2EAccountError('INVALID_PASSWORD', 'E2E_PASSWORD 不得与登录名相同');
  }
  return password;
}

export function generateLoginName() {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
  const suffix = randomBytes(4).toString('hex');
  return `e2e_${stamp}_${suffix}`;
}

export function generatePassword(loginName) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = randomBytes(18).toString('base64url');
    if (!/[\r\n\0]/.test(candidate) && candidate.trim().toLowerCase() !== loginName.trim().toLowerCase()) {
      return validatePassword(candidate, loginName);
    }
  }
  throw new E2EAccountError('PASSWORD_GENERATION_FAILED', '无法生成符合策略的随机密码');
}

export function resolveCredentials(env = {}) {
  const rawLogin = typeof env.E2E_LOGIN_NAME === 'string' ? env.E2E_LOGIN_NAME.trim() : '';
  const loginNameGenerated = rawLogin.length === 0;
  const loginName = loginNameGenerated ? generateLoginName() : validateLoginName(rawLogin);

  const rawPassword = typeof env.E2E_PASSWORD === 'string' ? env.E2E_PASSWORD : '';
  const passwordGenerated = rawPassword.length === 0;
  const password = passwordGenerated
    ? generatePassword(loginName)
    : validatePassword(rawPassword, loginName);

  const rawNickname = typeof env.E2E_NICKNAME === 'string' ? env.E2E_NICKNAME.trim() : '';
  let nickname;
  if (rawNickname) {
    if (rawNickname.length > MAX_NICKNAME_LENGTH) {
      throw new E2EAccountError('INVALID_NICKNAME', `E2E_NICKNAME 不得超过 ${MAX_NICKNAME_LENGTH} 个字符`);
    }
    if (/[\r\n\0]/.test(rawNickname)) {
      throw new E2EAccountError('INVALID_NICKNAME', 'E2E_NICKNAME 不得包含换行或 NUL 字符');
    }
    nickname = rawNickname;
  } else {
    nickname = `E2E ${loginName}`.slice(0, MAX_NICKNAME_LENGTH);
  }

  return {
    loginName,
    password,
    nickname,
    generated: { loginName: loginNameGenerated, password: passwordGenerated },
  };
}

function extractErrorCode(payload) {
  if (payload && typeof payload === 'object') {
    if (typeof payload.code === 'string' && payload.code) return payload.code;
    if (payload.error && typeof payload.error.code === 'string' && payload.error.code) {
      return payload.error.code;
    }
  }
  return null;
}

function extractSafeInfo(payload) {
  if (!payload || typeof payload !== 'object') return '';
  const candidates = [
    typeof payload.info === 'string' ? payload.info : '',
    payload.error && typeof payload.error.message === 'string' ? payload.error.message : '',
  ];
  const text = candidates.find((item) => item.trim()) ?? '';
  return text.replace(/[\r\n]+/g, ' ').slice(0, 200);
}

/**
 * 调用真实注册接口。任何错误都不会包含请求体/密码。
 * 成功返回 { status, account }，不返回 accessToken。
 */
export async function registerAccount({
  baseUrl,
  loginName,
  password,
  nickname,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = fetch,
}) {
  const url = `${baseUrl}${REGISTER_PATH}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ loginName, password, nickname }),
      signal: controller.signal,
      redirect: 'error',
    });
  } catch (error) {
    if (controller.signal.aborted || (error && (error.name === 'AbortError' || error.name === 'TimeoutError'))) {
      throw new E2EAccountError('TIMEOUT', `请求注册接口超时（${timeoutMs}ms）：${baseUrl}${REGISTER_PATH}`);
    }
    throw new E2EAccountError(
      'NETWORK_ERROR',
      `无法连接注册接口（${baseUrl}${REGISTER_PATH}）：${error && error.name ? error.name : 'NetworkError'}`,
    );
  } finally {
    clearTimeout(timer);
  }

  const status = typeof response.status === 'number' ? response.status : 0;
  let text = '';
  try {
    text = typeof response.text === 'function' ? await response.text() : '';
  } catch {
    text = '';
  }
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  const code = extractErrorCode(payload);
  const safeInfo = extractSafeInfo(payload);

  if (response.ok) {
    const account = payload && payload.data && payload.data.account;
    const token = payload && payload.data && payload.data.accessToken;
    if (payload && payload.code === '0000' && account && account.userId && token) {
      return {
        status,
        account: {
          userId: account.userId,
          loginName: account.loginName,
          nickname: account.nickname,
          role: account.role,
        },
      };
    }
    throw new E2EAccountError(
      'UNEXPECTED_RESPONSE',
      `注册接口返回 ${status} 但响应结构不符合预期（缺少 code=0000/data.account/data.accessToken）`,
    );
  }

  if (status === 409 || code === 'LOGIN_NAME_EXISTS') {
    throw new E2EAccountError(
      'LOGIN_NAME_EXISTS',
      `登录名已存在（HTTP ${status}${code ? `, code=${code}` : ''}）。下一步：更换 E2E_LOGIN_NAME 重新运行，或确认是否连到已有临时 schema；不要复用他人账号。`,
    );
  }
  if (code === 'REGISTRATION_DISABLED') {
    throw new E2EAccountError(
      'REGISTRATION_DISABLED',
      '当前后端未开放注册（REGISTRATION_DISABLED）。请用临时 schema 启动并确认 AUTH_REGISTRATION_ENABLED=true，或按 docs/e2e/real-e2e-runbook.md 的替代种子方案处理。',
    );
  }
  if (status === 429) {
    throw new E2EAccountError('RATE_LIMITED', '注册被限流（HTTP 429），请稍后重试或检查登录限流配置');
  }
  const detail = [code, safeInfo].filter(Boolean).join(' - ');
  throw new E2EAccountError(
    'REGISTER_FAILED',
    `注册失败：HTTP ${status}${detail ? ` (${detail})` : ''}`,
  );
}

export function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

export function buildEnvFile({ baseUrl, loginName, password }) {
  const lines = [
    '# WhatUWish temporary E2E account. Generated by tools/e2e/create-e2e-account.mjs.',
    '# Do NOT commit this file. Delete it after use (see docs/e2e/real-e2e-runbook.md).',
    `E2E_API_BASE_URL=${shellQuote(baseUrl)}`,
    `E2E_LOGIN_NAME=${shellQuote(loginName)}`,
    `E2E_PASSWORD=${shellQuote(password)}`,
    '',
  ];
  return lines.join('\n');
}

export function makeEnvFilePath(tmpDir = os.tmpdir()) {
  const resolvedTmp = path.resolve(tmpDir);
  const relToRepo = path.relative(REPO_ROOT, resolvedTmp);
  const insideRepo = relToRepo !== '' && !relToRepo.startsWith('..') && !path.isAbsolute(relToRepo);
  if (insideRepo || relToRepo === '') {
    throw new E2EAccountError('UNSAFE_OUTPUT_PATH', '临时凭据文件目录不得位于仓库内');
  }
  const name = `whatuwish-e2e-account-${process.pid}-${Date.now()}-${randomBytes(4).toString('hex')}.env`;
  return path.join(resolvedTmp, name);
}

export function writeEnvFile(filePath, content) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(filePath, 0o600);
  } catch {
    // Windows 无 POSIX mode 时不阻塞；文件仍在用户临时目录。
  }
  return filePath;
}

export async function runCreateAccount({
  argv = [],
  env = process.env,
  fetchImpl = fetch,
  tmpDir = os.tmpdir(),
  out = (line) => console.log(line),
  errOut = (line) => console.error(line),
} = {}) {
  try {
    const args = parseArgs(argv);
    if (args.help) {
      out(USAGE);
      return 0;
    }
    const baseUrl = validateBaseUrl(env.E2E_API_BASE_URL, {
      allowRemote: env.E2E_ALLOW_REMOTE === '1',
    });
    const credentials = resolveCredentials(env);
    const timeoutMs = parseTimeoutMs(env.E2E_REQUEST_TIMEOUT_MS);
    const envFilePath = makeEnvFilePath(tmpDir);

    if (args.dryRun) {
      out('[DRY-RUN] 将调用真实注册接口（本次不发送请求、不写文件）');
      out(`  POST ${baseUrl}${REGISTER_PATH}`);
      out(`  loginName: ${credentials.loginName}${credentials.generated.loginName ? ' (generated)' : ''}`);
      out(`  password: ${credentials.generated.password ? 'generated (hidden)' : 'from E2E_PASSWORD (hidden)'}`);
      out(`  nickname: ${credentials.nickname}`);
      out(`  timeoutMs: ${timeoutMs}`);
      out(`  envFile: ${envFilePath} (not written)`);
      return 0;
    }

    const result = await registerAccount({
      baseUrl,
      loginName: credentials.loginName,
      password: credentials.password,
      nickname: credentials.nickname,
      timeoutMs,
      fetchImpl,
    });

    writeEnvFile(
      envFilePath,
      buildEnvFile({ baseUrl, loginName: credentials.loginName, password: credentials.password }),
    );

    out(`账号已创建：${result.account.loginName}（HTTP ${result.status}）`);
    out(`临时凭据文件（仓库外，密码未打印）：${envFilePath}`);
    out('使用方式：');
    out(`  set -a; source ${shellQuote(envFilePath)}; set +a`);
    out('  或由进程读取该文件后只注入 E2E_LOGIN_NAME/E2E_PASSWORD/E2E_API_BASE_URL。');
    out(`用后删除：rm -f ${shellQuote(envFilePath)}`);
    out('禁止把凭据文件内容提交到仓库、写入 docs/evidence、日志或对话。');
    return 0;
  } catch (error) {
    const code = error instanceof E2EAccountError ? error.code : 'UNEXPECTED_ERROR';
    const message = error instanceof E2EAccountError ? error.message : '发生未预期错误（细节已省略）';
    errOut(`ERROR [${code}] ${message}`);
    return code === 'LOGIN_NAME_EXISTS' ? 2 : 1;
  }
}

export function isMainModule(metaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  const current = path.resolve(fileURLToPath(metaUrl));
  const entry = path.resolve(argv1);
  return process.platform === 'win32'
    ? current.toLowerCase() === entry.toLowerCase()
    : current === entry;
}

if (isMainModule(import.meta.url)) {
  const exitCode = await runCreateAccount({ argv: process.argv.slice(2), env: process.env });
  process.exitCode = exitCode;
}
