import type { RuntimeOperation } from '@/domain/runtime/runtime-operation';
import {
  askUserRowSummary, askUserSnapshot, mcpParameterSummary, toolGoalCopy, type AskUserSnapshotView,
} from '@/domain/runtime/run-timeline';

export type ToolDetailFamily =
  | 'read' | 'edit' | 'search' | 'code' | 'artifact' | 'browser'
  | 'report' | 'image' | 'mcp' | 'ask-user' | 'generic';

export interface ToolDetailHit {
  path?: string;
  title?: string;
  line?: number;
  snippet?: string;
  url?: string;
}

export interface ToolDetailFileDiff {
  path?: string;
  diff?: string;
  status?: string;
}

/** 无法从路径取出可展示文件名时的统一回退文案。 */
export const WORKSPACE_FILE_FALLBACK = '工作区文件';

const UUID_BASENAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const DRIVE_ROOT = /^[a-z]:$/iu;
// 已知工作区内部目录；值本身就是目录时不当作文件名展示。
const INTERNAL_DIRECTORY_BASENAMES = new Set(['outputs', 'inputs', '.whatuwish', 'observations']);

/**
 * 只展示文件名 basename，隐去目录、绝对路径与 UUID。
 * 空值、仅目录（含尾部分隔符）、盘符根与 UUID 文件名回退“工作区文件”。
 * Windows 与 POSIX 分隔符都按目录处理；已有 basename 原样返回。
 */
export function displayFileName(value?: string | null): string {
  const raw = value?.trim();
  if (!raw) return WORKSPACE_FILE_FALLBACK;
  if (/[\\/]$/u.test(raw)) return WORKSPACE_FILE_FALLBACK;
  const segments = raw.split(/[\\/]+/u).filter(Boolean);
  const basename = segments[segments.length - 1];
  if (!basename || basename === '.' || basename === '..') return WORKSPACE_FILE_FALLBACK;
  if (DRIVE_ROOT.test(basename) || UUID_BASENAME.test(basename)) return WORKSPACE_FILE_FALLBACK;
  if (INTERNAL_DIRECTORY_BASENAMES.has(basename.toLowerCase())) return WORKSPACE_FILE_FALLBACK;
  return basename;
}

/** 原始结果清洗后为空时的安全占位，避免展示 `{}` 或空白。 */
export const HIDDEN_RESULT_PLACEHOLDER = '结果包含内部定位信息，已隐藏';

// JSON 中的内部定位键：递归删除，不进入用户可见的“原始结果”。
const INTERNAL_JSON_KEYS = new Set([
  'storagekey', 'storageref', 'runid', 'requestid', 'sessionid', 'traceid',
  'toolcallid', 'toolinvocationid', 'artifactid', 'userid', 'observation',
]);
// 文件身份键：只展示 basename，隐去目录。
const PATH_JSON_KEYS = new Set(['path', 'relativepath', 'file', 'filename']);

// 文本中的工作区内部目录（相对路径）：保留文件名，去掉 outputs/inputs/.whatuwish 前缀。
const INTERNAL_PATH_IN_TEXT = /(^|[\s("'`=：])((?:[A-Za-z]:[\\/]|[\\/])?(?:outputs|inputs|\.whatuwish|observations)[\\/][^\s，。；;、"'`）)】\]]*)/giu;
// 绝对文件路径：要求最后一段有扩展名，避免把 /api/users 之类的普通路径误当文件。
const ABSOLUTE_FILE_PATH_IN_TEXT = /(^|[\s("'`=：])((?:[A-Za-z]:[\\/]|\/)[^\s，。；;、"'`）)】\]]*\.[A-Za-z0-9]{1,8})/gu;
const UUID_IN_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/giu;

/**
 * 展示层路径清洗：任意字符串中的工作区目录、绝对文件路径与 UUID 都隐去，
 * 文件名保留 basename。只用于 UI，不改工具结果原文。
 */
export function humanPathText(value?: string | null): string {
  const source = value ?? '';
  if (!source) return '';
  const replacePath = (_match: string, lead: string, path: string) => `${lead}${displayFileName(path)}`;
  return source
    .replace(ABSOLUTE_FILE_PATH_IN_TEXT, replacePath)
    .replace(INTERNAL_PATH_IN_TEXT, replacePath)
    .replace(UUID_IN_TEXT, '');
}

function sanitizeJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeJsonValue);
  const object = record(value);
  if (object) {
    const cleaned: Record<string, unknown> = {};
    Object.entries(object).forEach(([key, raw]) => {
      const lower = key.toLowerCase();
      if (INTERNAL_JSON_KEYS.has(lower)) return;
      if (PATH_JSON_KEYS.has(lower) && typeof raw === 'string') {
        cleaned[key] = displayFileName(raw);
        return;
      }
      cleaned[key] = sanitizeJsonValue(raw);
    });
    return cleaned;
  }
  if (typeof value === 'string') return humanPathText(value);
  return value;
}

/**
 * 原始结果展示清洗：
 * - JSON 可解析时递归删除内部键、路径键只留 basename，并清洗任意字符串中的路径/UUID；
 * - JSON 不可解析时按字符串规则清洗；
 * - 清洗后为空显示安全占位。
 * content/text/command/stdout/stderr 正文只替换路径片段，不做删减。
 */
export function sanitizeToolResultDisplay(raw?: string | null): string | undefined {
  const source = raw?.trim();
  if (!source) return undefined;
  if (source.startsWith('{') || source.startsWith('[')) {
    try {
      const parsed = JSON.parse(source) as unknown;
      const text = JSON.stringify(sanitizeJsonValue(parsed), null, source.includes('\n') ? 2 : undefined);
      if (!text || text === '{}' || text === '[]') return HIDDEN_RESULT_PLACEHOLDER;
      return text;
    } catch {
      // 非法 JSON 继续走下面的字符串规则，保留可读部分。
    }
  }
  const text = humanPathText(source);
  return text.trim() ? text : HIDDEN_RESULT_PLACEHOLDER;
}

export interface ToolDetailModel {
  family: ToolDetailFamily;
  title: string;
  goal?: string;
  resultSummary?: string;
  /** 只来自 TOOL_RESULT.toolResult；旧 replay 为 undefined。 */
  rawResult?: string;
  truncated: boolean;
  parseKind: 'none' | 'text' | 'json' | 'shell' | 'invalid-json';
  parsed?: unknown;
  /** T-28 的 `{text:"..."}` JSON 壳：原样展示，不自行解包。 */
  jsonShell: boolean;
  presentationKind?: string;
  unknownPresentation: boolean;
  /** 结构化对象里是否存在真正可展示的字段；为空时回退原始结果。 */
  hasVisibleStructured: boolean;
  read?: {
    path?: string; startLine?: number; endLine?: number; lineCount?: number; content?: string;
    unchanged?: boolean; message?: string; nextLine?: number; truncated?: boolean;
  };
  edit?: {
    path?: string; files: ToolDetailFileDiff[]; diff?: string;
    replacements?: number; charsBefore?: number; charsAfter?: number; registered?: boolean;
    /** T-144：服务端已截断 diff 文本，不能当完整 patch 展示。 */
    diffTruncated?: boolean;
    /** T-20261215-236：Write/Edit 真实结果字段，用于诚实摘要与无 diff 说明。 */
    changeType?: string; diffUnavailable?: boolean; addedLines?: number; removedLines?: number;
    bytes?: number; contentSummary?: { lines?: number; bytes?: number; chars?: number };
  };
  search?: {
    count?: number; hits: ToolDetailHit[]; globFiles?: string[]; pattern?: string;
    searchPath?: string; truncated?: boolean; skippedFiles?: number;
    deepSearch?: { summary?: string; sourceCount?: number; evidenceCount?: number; artifacts: string[] };
  };
  code?: { command?: string; stdout?: string; stderr?: string; exitCode?: string; generatedFiles: string[] };
  artifact?: {
    name?: string; path?: string; size?: number; type?: string; mimeType?: string;
    bytes?: number; registered?: boolean; next?: string; created?: boolean; updated?: boolean;
    reason?: string; artifactId?: string;
  };
  browser?: {
    command?: string; url?: string; title?: string; screenshot?: string; exitCode?: string;
    ok?: boolean; stdout?: string; stderr?: string; truncated?: boolean; notice?: string;
    durationMs?: number; stdoutParsed?: boolean;
  };
  /** T-177：ask_user 的结构化题目/选项/状态/回答；原始 JSON 仍只走折叠区。 */
  askUser?: AskUserSnapshotView;
}

function detailTitle(toolName: string, family: ToolDetailFamily): string {
  if (toolName === 'ask_user') return '问题与回答';
  if (toolName === 'deep_search_tool') return '深度研究';
  if (toolName === 'artifact_read') return '读取产物';
  if (toolName === 'artifact_list') return '查看产物';
  if (toolName === 'artifact_save') return '保存产物';
  if (toolName === 'workspace_write') return '写入文件';
  if (toolName === 'workspace_register') return '登记文件';
  return FAMILY_TITLE[family];
}

const FAMILY_TITLE: Record<ToolDetailFamily, string> = {
  read: '读取文件',
  edit: '编辑文件',
  search: '搜索内容',
  code: '执行代码',
  artifact: '保存产物',
  browser: '浏览网页',
  report: '生成报告',
  image: '生成图片',
  mcp: '调用工具',
  'ask-user': '问题与回答',
  generic: '调用工具',
};

const READ_TOOLS = new Set(['workspace_read', 'skill_read_tool']);
const EDIT_TOOLS = new Set(['workspace_edit', 'workspace_write']);
const SEARCH_TOOLS = new Set(['workspace_grep', 'workspace_search', 'workspace_glob', 'skill_grep_tool', 'web_search', 'deep_search_tool']);
const CODE_TOOLS = new Set(['code_execution', 'code_interpreter', 'bash', 'host_cli', 'skill_script_runner_tool']);
const ARTIFACT_TOOLS = new Set(['artifact_save', 'artifact_read', 'artifact_list', 'workspace_register']);
const BROWSER_TOOLS = new Set(['browser', 'agent_browser']);
const REPORT_TOOLS = new Set(['report_tool', 'document_generation_tool', 'docgen', 'docgen_tool']);
const IMAGE_TOOLS = new Set(['image_generation_tool', 'image_tool']);
const ASK_USER_TOOLS = new Set(['ask_user', 'ask_question', 'request_user_input', 'user_input', 'elicitation']);

export function toolDetailFamily(toolName: string): ToolDetailFamily {
  if (ASK_USER_TOOLS.has(toolName)) return 'ask-user';
  if (READ_TOOLS.has(toolName)) return 'read';
  if (EDIT_TOOLS.has(toolName)) return 'edit';
  if (SEARCH_TOOLS.has(toolName)) return 'search';
  if (CODE_TOOLS.has(toolName)) return 'code';
  if (ARTIFACT_TOOLS.has(toolName)) return 'artifact';
  if (BROWSER_TOOLS.has(toolName)) return 'browser';
  if (REPORT_TOOLS.has(toolName)) return 'report';
  if (IMAGE_TOOLS.has(toolName)) return 'image';
  if (toolName.startsWith('mcp') || toolName.includes('mcp__')) return 'mcp';
  return 'generic';
}

export function toolDetailIndicatesImage(operation: RuntimeOperation): boolean {
  return toolDetailFamily(operation.toolName) === 'image';
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function text(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() ? value : undefined;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return undefined;
}

function firstText(source: Record<string, unknown>, names: string[]): string | undefined {
  for (const name of names) {
    const value = text(source[name]);
    if (value) return value;
  }
  return undefined;
}

function numberValue(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}

function firstNumber(source: Record<string, unknown>, names: string[]): number | undefined {
  for (const name of names) {
    const value = numberValue(source[name]);
    if (value !== undefined) return value;
  }
  return undefined;
}

function booleanValue(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}

function firstBoolean(source: Record<string, unknown>, names: string[]): boolean | undefined {
  for (const name of names) {
    const value = booleanValue(source[name]);
    if (value !== undefined) return value;
  }
  return undefined;
}

/** 只解析一层已知 JSON 字符串（browser stdout）；失败返回 undefined，由 UI 原样展示。 */
function embeddedJson(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const trimmed = value.trim();
  if (!trimmed.startsWith('{')) return undefined;
  try {
    return record(JSON.parse(trimmed));
  } catch {
    return undefined;
  }
}

function arrayValue(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function stringList(value: unknown): string[] {
  return arrayValue(value).flatMap((item) => {
    if (typeof item === 'string' && item.trim()) return [item];
    const object = record(item);
    const path = object ? firstText(object, ['path', 'name', 'file', 'fileName']) : undefined;
    return path ? [path] : [];
  });
}

function parseToolResult(raw: string | undefined): { kind: ToolDetailModel['parseKind']; value?: unknown; jsonShell: boolean } {
  if (!raw || !raw.trim()) return { kind: 'none', jsonShell: false };
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return { kind: 'text', value: raw, jsonShell: false };
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    const object = record(parsed);
    const keys = object ? Object.keys(object) : [];
    const shell = Boolean(object && keys.length === 1 && keys[0] === 'text' && typeof object.text === 'string');
    return { kind: shell ? 'shell' : 'json', value: parsed, jsonShell: shell };
  } catch {
    return { kind: 'invalid-json', value: raw, jsonShell: false };
  }
}

function compactRecord(value: unknown): Record<string, unknown> | undefined {
  const object = record(value);
  if (!object) return undefined;
  const file = record(object.file) ?? record(object.artifact) ?? record(object.result);
  return file ? { ...file, ...object } : object;
}

function buildRead(source: Record<string, unknown>): ToolDetailModel['read'] {
  const content = firstText(source, ['content', 'text', 'preview', 'body']);
  const startLine = firstNumber(source, ['startLine', 'start', 'start_line', 'from']);
  const endLine = firstNumber(source, ['endLine', 'end', 'to']);
  const explicitCount = firstNumber(source, ['lineCount', 'lines', 'totalLines']);
  const nextLine = firstNumber(source, ['nextLine', 'next_line']);
  const contentLines = content
    ? (() => {
      const lines = content.split(/\r?\n/u);
      if (lines.at(-1) === '') lines.pop();
      return lines.length;
    })()
    : undefined;
  const lineCount = explicitCount ?? (startLine !== undefined && endLine !== undefined ? Math.max(0, endLine - startLine + 1) : contentLines);
  const message = firstText(source, ['message']);
  return {
    path: firstText(source, ['path', 'file', 'fileName', 'name']),
    startLine, endLine, lineCount,
    content: content ? humanPathText(content) : undefined,
    unchanged: firstBoolean(source, ['unchanged']),
    message: message ? humanPathText(message) : undefined,
    nextLine,
    truncated: firstBoolean(source, ['truncated']),
  };
}

function buildEdit(source: Record<string, unknown>): ToolDetailModel['edit'] {
  const files = arrayValue(source.files ?? source.changes).flatMap<ToolDetailFileDiff>((item) => {
    const object = record(item);
    if (!object) return [];
    return [{
      path: firstText(object, ['path', 'file', 'fileName', 'name']),
      diff: firstText(object, ['diff', 'patch', 'content']),
      status: firstText(object, ['status', 'changeType']),
    }];
  });
  const diff = firstText(source, ['diff', 'patch']);
  if (files.length === 0 && diff) files.push({ path: firstText(source, ['path', 'file', 'fileName']), diff, status: undefined });
  const summary = record(source.contentSummary);
  const summaryLines = summary ? firstNumber(summary, ['lines', 'lineCount']) : undefined;
  const summaryBytes = summary ? firstNumber(summary, ['bytes']) : undefined;
  const summaryChars = summary ? firstNumber(summary, ['chars']) : undefined;
  return {
    path: firstText(source, ['path', 'file', 'fileName', 'relativePath']),
    files, diff,
    replacements: firstNumber(source, ['replacements', 'replacementCount']),
    charsBefore: firstNumber(source, ['charsBefore', 'charactersBefore']),
    charsAfter: firstNumber(source, ['charsAfter', 'charactersAfter']),
    registered: firstBoolean(source, ['registered']),
    diffTruncated: firstBoolean(source, ['diffTruncated']),
    changeType: firstText(source, ['changeType', 'change_type', 'status']),
    diffUnavailable: firstBoolean(source, ['diffUnavailable', 'diff_unavailable']),
    addedLines: firstNumber(source, ['addedLines', 'added']),
    removedLines: firstNumber(source, ['removedLines', 'removed']),
    bytes: firstNumber(source, ['bytes', 'size']) ?? summaryBytes,
    ...(summary ? { contentSummary: { lines: summaryLines, bytes: summaryBytes, chars: summaryChars } } : {}),
  };
}

function buildSearch(source: Record<string, unknown>, toolName: string): ToolDetailModel['search'] {
  const globFiles = toolName === 'workspace_glob'
    ? stringList(source.files)
    : undefined;
  const hits = arrayValue(source.matches ?? source.hits ?? source.results ?? source.items).flatMap<ToolDetailHit>((item) => {
    const object = record(item);
    if (!object) {
      const snippet = text(item);
      return snippet ? [{ snippet }] : [];
    }
    return [{
      path: firstText(object, ['path', 'file', 'fileName']),
      title: firstText(object, ['title', 'name']),
      line: firstNumber(object, ['line', 'lineNumber', 'startLine']),
      snippet: firstText(object, ['snippet', 'text', 'match', 'content', 'description']),
      url: firstText(object, ['url', 'href', 'link']),
    }];
  });
  const count = firstNumber(source, ['count', 'total', 'matchCount', 'resultCount']);
  const summary = firstText(source, ['summary', 'finalSummary', 'answer']);
  const sourceCount = firstNumber(source, ['sourceCount', 'sources', 'sourceTotal']);
  const evidenceCount = firstNumber(source, ['evidenceCount', 'evidences']);
  const deepArtifacts = stringList(source.artifacts);
  const deepSearch = toolName === 'deep_search_tool' || summary || sourceCount !== undefined || evidenceCount !== undefined || deepArtifacts.length > 0
    ? { summary, sourceCount, evidenceCount, artifacts: deepArtifacts }
    : undefined;
  return {
    count, hits, globFiles, deepSearch,
    pattern: firstText(source, ['pattern', 'query']),
    searchPath: firstText(source, ['path', 'root']),
    truncated: firstBoolean(source, ['truncated']),
    skippedFiles: firstNumber(source, ['skippedFiles', 'skipped', 'skipped_files']),
  };
}

function buildCode(source: Record<string, unknown>, goal?: string): ToolDetailModel['code'] {
  const stdout = text(source.stdout) ?? text(source.output);
  const stderr = text(source.stderr);
  const command = firstText(source, ['command', 'cmd', 'script', 'source']) ?? goal;
  return {
    command: command ? humanPathText(command) : undefined,
    stdout: stdout ? humanPathText(stdout) : undefined,
    stderr: stderr ? humanPathText(stderr) : undefined,
    exitCode: firstText(source, ['exitCode', 'exit_code', 'code']),
    generatedFiles: stringList(source.generatedFiles ?? source.files ?? source.outputs),
  };
}

function buildArtifact(source: Record<string, unknown>): ToolDetailModel['artifact'] {
  const compact = compactRecord(source) ?? source;
  const next = firstText(compact, ['next', 'nextStep']);
  const reason = firstText(compact, ['reason']);
  return {
    name: firstText(compact, ['name', 'fileName', 'title']),
    path: firstText(compact, ['path', 'relativePath']),
    size: firstNumber(compact, ['size', 'bytes', 'sizeBytes']),
    type: firstText(compact, ['artifactType', 'type', 'kind']),
    mimeType: firstText(compact, ['mimeType', 'mime']),
    bytes: firstNumber(compact, ['bytes', 'sizeBytes', 'size']),
    registered: firstBoolean(compact, ['registered']),
    next: next ? humanPathText(next) : undefined,
    created: firstBoolean(compact, ['created']),
    updated: firstBoolean(compact, ['updated']),
    reason: reason ? humanPathText(reason) : undefined,
    artifactId: firstText(compact, ['artifactId']),
  };
}

function buildBrowser(source: Record<string, unknown>, goal?: string): ToolDetailModel['browser'] {
  const stdout = text(source.stdout);
  const parsedStdout = embeddedJson(stdout);
  const screenshot = parsedStdout ? firstText(parsedStdout, ['screenshot', 'screenshotPath', 'image']) : undefined;
  const stderr = text(source.stderr);
  const notice = firstText(source, ['notice']);
  return {
    command: goal ? humanPathText(goal) : undefined,
    url: firstText(source, ['url', 'pageUrl', 'href']) ?? (parsedStdout ? firstText(parsedStdout, ['url', 'pageUrl', 'href']) : undefined),
    title: firstText(source, ['title', 'pageTitle']) ?? (parsedStdout ? firstText(parsedStdout, ['title', 'pageTitle']) : undefined),
    screenshot: firstText(source, ['screenshot', 'screenshotPath', 'image']) ?? screenshot,
    exitCode: firstText(source, ['exitCode', 'exit_code', 'code', 'statusCode']),
    ok: firstBoolean(source, ['ok', 'success']),
    stdout: stdout ? humanPathText(stdout) : undefined,
    stderr: stderr ? humanPathText(stderr) : undefined,
    truncated: firstBoolean(source, ['truncated']),
    notice: notice ? humanPathText(notice) : undefined,
    durationMs: firstNumber(source, ['durationMs', 'duration_ms']),
    stdoutParsed: Boolean(parsedStdout),
  };
}

const parseCache = new Map<string, ToolDetailModel>();
const CACHE_LIMIT = 64;

function cacheKey(operation: RuntimeOperation): string {
  const presentation = operation.presentation
    ? `${operation.presentation.kind}\u0001${operation.presentation.schemaVersion ?? ''}\u0001${JSON.stringify(operation.presentation.data ?? null)}`
    : '';
  // argumentsSummary 也参与缓存键：ask_user 的问题结构通常只来自参数摘要。
  return `${operation.operationId}\u0000${operation.toolResultTruncated ? '1' : '0'}\u0000${operation.toolResult ?? ''}\u0000${operation.argumentsSummary ?? ''}\u0000${presentation}`;
}

function remember(key: string, model: ToolDetailModel): ToolDetailModel {
  if (parseCache.size >= CACHE_LIMIT) {
    const oldest = parseCache.keys().next().value;
    if (oldest !== undefined) parseCache.delete(oldest);
  }
  parseCache.set(key, model);
  return model;
}

/** 只在检查器打开时调用；折叠行不触发 toolResult 解析。 */
export function buildToolDetailModel(operation: RuntimeOperation): ToolDetailModel {
  const key = cacheKey(operation);
  const cached = parseCache.get(key);
  if (cached) return cached;

  const family = toolDetailFamily(operation.toolName);
  const parsed = parseToolResult(operation.toolResult ?? undefined);
  const source = record(parsed.value);
  const presentationData = record(operation.presentation?.data);
  const presentationKind = operation.presentation?.kind;
  const unknownPresentation = Boolean(presentationKind && !['canvas.publish.v1', 'genui.tree.v1', 'genui.patch.v1'].includes(presentationKind));
  // ask_user 的参数可能是数组或被截断的 `questions=[...]`；goal 必须走同一人话口径。
  const askUser = family === 'ask-user' ? askUserSnapshot(operation) : undefined;
  const rawGoal = operation.argumentsSummary?.trim();
  const rawJsonGoal = Boolean(rawGoal && (rawGoal.startsWith('{') || rawGoal.startsWith('[')));
  const goal = askUser
    ? askUserRowSummary(operation) ?? ''
    : family === 'mcp'
      ? mcpParameterSummary(operation) ?? ''
      : rawJsonGoal
        ? mcpParameterSummary(operation) ?? toolGoalCopy(operation) ?? ''
        : humanPathText(rawGoal);
  const resultSummary = humanPathText(operation.resultSummary?.trim());
  const model: ToolDetailModel = {
    family,
    title: detailTitle(operation.toolName, family),
    goal: goal || undefined,
    resultSummary: resultSummary || undefined,
    rawResult: sanitizeToolResultDisplay(operation.toolResult),

    truncated: operation.toolResultTruncated === true,
    parseKind: parsed.kind,
    parsed: parsed.value,
    jsonShell: parsed.jsonShell,
    presentationKind,
    unknownPresentation,
    hasVisibleStructured: false,
    ...(askUser ? { askUser } : {}),
  };

  if ((parsed.kind === 'json' && source) || (parsed.kind === 'none' && presentationData)) {
    const structured = source && presentationData
      ? { ...presentationData, ...source }
      : source ?? presentationData;
    if (structured) {
      if (family === 'read') model.read = buildRead(structured);
      if (family === 'edit') model.edit = buildEdit(structured);
      if (family === 'search') model.search = buildSearch(structured, operation.toolName);
      if (family === 'code') model.code = buildCode(structured, goal || undefined);
      if (family === 'artifact' || family === 'report' || family === 'image') model.artifact = buildArtifact(structured);
      if (family === 'browser') model.browser = buildBrowser(structured, goal || undefined);
    }
  }
  model.hasVisibleStructured = hasVisibleStructured(model);
  return remember(key, model);
}

function hasVisibleStructured(model: ToolDetailModel): boolean {
  // 纯文本、{text} 壳、坏 JSON 都不属于结构化展示，必须走原始结果回退。
  if (model.askUser) return model.askUser.questions.length > 0
    || Boolean(model.askUser.requestStatus) || model.askUser.answers.length > 0;
  if (model.jsonShell || model.parseKind === 'text' || model.parseKind === 'invalid-json') return false;
  const read = model.read;
  if (read) return Boolean(read.path || read.content || read.message || read.unchanged || read.lineCount !== undefined || read.startLine !== undefined);
  const edit = model.edit;
  if (edit) return Boolean(edit.path || edit.replacements !== undefined || edit.charsBefore !== undefined
    || edit.charsAfter !== undefined || edit.registered !== undefined || edit.files.some((file) => Boolean(file.diff))
    || edit.changeType || edit.diffUnavailable || edit.addedLines !== undefined || edit.removedLines !== undefined
    || edit.bytes !== undefined || edit.contentSummary?.lines !== undefined);
  const search = model.search;
  if (search) return search.globFiles !== undefined || search.count !== undefined || search.hits.length > 0
    || Boolean(search.pattern || search.searchPath || search.skippedFiles !== undefined || search.truncated)
    || Boolean(search.deepSearch && (search.deepSearch.summary || search.deepSearch.sourceCount !== undefined
      || search.deepSearch.evidenceCount !== undefined || search.deepSearch.artifacts.length > 0));
  const code = model.code;
  // command 兜底来自 argumentsSummary，只用于展示标签，不能作为“有结果”的判据。
  if (code) return Boolean(code.stdout || code.stderr || code.exitCode !== undefined || code.generatedFiles.length > 0);
  const artifact = model.artifact;
  if (artifact) return Boolean(artifact.name || artifact.path || artifact.size !== undefined || artifact.bytes !== undefined
    || artifact.registered !== undefined || artifact.next || artifact.type || artifact.reason || artifact.created !== undefined || artifact.updated !== undefined);
  const browser = model.browser;
  if (browser) return Boolean(browser.ok !== undefined || browser.exitCode !== undefined || browser.stdout || browser.stderr
    || browser.title || browser.url || browser.notice);
  // generic / MCP 由独立 section 渲染原文；其他工具族只有真正渲染的结构化 section 才算可展示。
  if (model.family === 'generic' || model.family === 'mcp') return Boolean(model.rawResult && model.rawResult.trim());
  return false;
}

/** 测试用：确认缓存不把不同内容合并。 */
export function clearToolDetailCacheForTests(): void {
  parseCache.clear();
}

/** T-20261215-236：失败原因清洗（去掉 URL/栈/内部路径），供检查器与内联详情共用。 */
export function sanitizeFailureMessage(raw?: string | null): string | undefined {
  const source = raw?.trim();
  if (!source) return undefined;
  if (/(?:^|\n)\s*(?:Traceback\b|File\s+".*",\s+line\s+\d+|at\s+[\w$.<>]+\(|Caused by:)|(?:java|javax|org|com)\.[\w.]*(?:Exception|Error)\b/i.test(source)) {
    return undefined;
  }
  const firstLine = source.split(/\r?\n/u).map((line) => line.trim()).find(Boolean);
  if (!firstLine) return undefined;
  const cleaned = humanPathText(firstLine.replace(/https?:\/\/\S+/giu, ' ').replace(/\s+/gu, ' ').trim());
  const trimmed = cleaned.trim();
  if (!trimmed) return undefined;
  return trimmed.length > 160 ? `${trimmed.slice(0, 159).trimEnd()}…` : trimmed;
}

export interface ToolFailureCopy {
  message: string;
  nextStep: string;
}

/**
 * 失败块口径（检查器与 A 内联详情共用）：原因 + 下一步。
 * 传输/服务不可用类不断言输入/权限；权限类给出授权/更换文件指引。
 */
export function buildToolFailureCopy(operation: RuntimeOperation): ToolFailureCopy {
  const code = operation.errorCode ?? '';
  const messageRaw = operation.errorMessage ?? '';
  const isTransport = /material_transport_error|transport|unavailable|timeout/i.test(code);
  if (/material_transport_error/i.test(code)) {
    return {
      message: '工具服务不可用或处理超时。',
      nextStep: '下一步：确认 Python 工具服务已启动、网络可达后重试；也可关闭详情继续处理未完成部分。',
    };
  }
  if (isTransport) {
    return {
      message: sanitizeFailureMessage(messageRaw) ?? '工具服务暂时不可用。',
      nextStep: '下一步：工具服务不可用或请求超时，请稍后重试；也可关闭详情继续处理未完成部分。',
    };
  }
  const permission = /permission|forbidden|access[_\s-]?denied|unauthorized|无权限|没有权限|禁止访问|不可访问/i
    .test(`${code} ${messageRaw}`);
  const message = sanitizeFailureMessage(messageRaw)
    ?? (operation.errorCode ? humanPathText(operation.errorCode) : undefined)
    ?? '工具没有完成。';
  if (permission) {
    return {
      message,
      nextStep: '下一步：确认当前工作区授权，或换一个可访问的文件后重试。',
    };
  }
  return {
    message,
    nextStep: '下一步：根据上面的原因修正后重试；也可关闭详情继续处理未完成部分。',
  };
}
