import type { RuntimeOperation } from '@/domain/runtime/runtime-operation';

export type ToolDetailFamily =
  | 'read' | 'edit' | 'search' | 'code' | 'artifact' | 'browser'
  | 'report' | 'image' | 'mcp' | 'generic';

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
}

function detailTitle(toolName: string, family: ToolDetailFamily): string {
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
  generic: '调用工具',
};

const READ_TOOLS = new Set(['workspace_read', 'skill_read_tool']);
const EDIT_TOOLS = new Set(['workspace_edit']);
const SEARCH_TOOLS = new Set(['workspace_grep', 'workspace_search', 'workspace_glob', 'skill_grep_tool', 'web_search', 'deep_search_tool']);
const CODE_TOOLS = new Set(['code_execution', 'code_interpreter', 'bash', 'host_cli', 'skill_script_runner_tool']);
const ARTIFACT_TOOLS = new Set(['artifact_save', 'artifact_read', 'artifact_list', 'workspace_write', 'workspace_register']);
const BROWSER_TOOLS = new Set(['browser', 'agent_browser']);
const REPORT_TOOLS = new Set(['report_tool', 'document_generation_tool', 'docgen', 'docgen_tool']);
const IMAGE_TOOLS = new Set(['image_generation_tool', 'image_tool']);

export function toolDetailFamily(toolName: string): ToolDetailFamily {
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
  const lineCount = explicitCount ?? (startLine !== undefined && endLine !== undefined ? Math.max(0, endLine - startLine + 1) : content ? content.split(/\r?\n/u).length : undefined);
  return {
    path: firstText(source, ['path', 'file', 'fileName', 'name']),
    startLine, endLine, lineCount, content,
    unchanged: firstBoolean(source, ['unchanged']),
    message: firstText(source, ['message']),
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
  return {
    path: firstText(source, ['path', 'file', 'fileName']),
    files, diff,
    replacements: firstNumber(source, ['replacements', 'replacementCount']),
    charsBefore: firstNumber(source, ['charsBefore', 'charactersBefore']),
    charsAfter: firstNumber(source, ['charsAfter', 'charactersAfter']),
    registered: firstBoolean(source, ['registered']),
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
  return {
    command: firstText(source, ['command', 'cmd', 'script', 'source']) ?? goal,
    stdout, stderr,
    exitCode: firstText(source, ['exitCode', 'exit_code', 'code']),
    generatedFiles: stringList(source.generatedFiles ?? source.files ?? source.outputs),
  };
}

function buildArtifact(source: Record<string, unknown>): ToolDetailModel['artifact'] {
  const compact = compactRecord(source) ?? source;
  return {
    name: firstText(compact, ['name', 'fileName', 'title']),
    path: firstText(compact, ['path', 'relativePath']),
    size: firstNumber(compact, ['size', 'bytes', 'sizeBytes']),
    type: firstText(compact, ['artifactType', 'type', 'kind']),
    mimeType: firstText(compact, ['mimeType', 'mime']),
    bytes: firstNumber(compact, ['bytes', 'sizeBytes', 'size']),
    registered: firstBoolean(compact, ['registered']),
    next: firstText(compact, ['next', 'nextStep']),
    created: firstBoolean(compact, ['created']),
    updated: firstBoolean(compact, ['updated']),
    reason: firstText(compact, ['reason']),
    artifactId: firstText(compact, ['artifactId']),
  };
}

function buildBrowser(source: Record<string, unknown>, goal?: string): ToolDetailModel['browser'] {
  const stdout = text(source.stdout);
  const parsedStdout = embeddedJson(stdout);
  const screenshot = parsedStdout ? firstText(parsedStdout, ['screenshot', 'screenshotPath', 'image']) : undefined;
  return {
    command: goal,
    url: firstText(source, ['url', 'pageUrl', 'href']) ?? (parsedStdout ? firstText(parsedStdout, ['url', 'pageUrl', 'href']) : undefined),
    title: firstText(source, ['title', 'pageTitle']) ?? (parsedStdout ? firstText(parsedStdout, ['title', 'pageTitle']) : undefined),
    screenshot: firstText(source, ['screenshot', 'screenshotPath', 'image']) ?? screenshot,
    exitCode: firstText(source, ['exitCode', 'exit_code', 'code', 'statusCode']),
    ok: firstBoolean(source, ['ok', 'success']),
    stdout,
    stderr: text(source.stderr),
    truncated: firstBoolean(source, ['truncated']),
    notice: firstText(source, ['notice']),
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
  return `${operation.operationId}\u0000${operation.toolResultTruncated ? '1' : '0'}\u0000${operation.toolResult ?? ''}\u0000${presentation}`;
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
  const presentationKind = operation.presentation?.kind;
  const unknownPresentation = Boolean(presentationKind && !['canvas.publish.v1', 'genui.tree.v1', 'genui.patch.v1'].includes(presentationKind));
  const model: ToolDetailModel = {
    family,
    title: detailTitle(operation.toolName, family),
    goal: operation.argumentsSummary?.trim() || undefined,
    resultSummary: operation.resultSummary?.trim() || undefined,
    rawResult: operation.toolResult ?? undefined,
    truncated: operation.toolResultTruncated === true,
    parseKind: parsed.kind,
    parsed: parsed.value,
    jsonShell: parsed.jsonShell,
    presentationKind,
    unknownPresentation,
    hasVisibleStructured: false,
  };

  if (parsed.kind === 'json' && source) {
    if (family === 'read') model.read = buildRead(source);
    if (family === 'edit') model.edit = buildEdit(source);
    if (family === 'search') model.search = buildSearch(source, operation.toolName);
    if (family === 'code') model.code = buildCode(source, operation.argumentsSummary?.trim() || undefined);
    if (family === 'artifact' || family === 'report' || family === 'image') model.artifact = buildArtifact(source);
    if (family === 'browser') model.browser = buildBrowser(source, operation.argumentsSummary?.trim() || undefined);
  }
  model.hasVisibleStructured = hasVisibleStructured(model);
  return remember(key, model);
}

function hasVisibleStructured(model: ToolDetailModel): boolean {
  // 纯文本、{text} 壳、坏 JSON 都不属于结构化展示，必须走原始结果回退。
  if (model.jsonShell || model.parseKind === 'text' || model.parseKind === 'invalid-json' || model.parseKind === 'none') return false;
  const read = model.read;
  if (read) return Boolean(read.path || read.content || read.message || read.unchanged || read.lineCount !== undefined || read.startLine !== undefined);
  const edit = model.edit;
  if (edit) return Boolean(edit.path || edit.replacements !== undefined || edit.charsBefore !== undefined
    || edit.charsAfter !== undefined || edit.registered !== undefined || edit.files.some((file) => Boolean(file.diff)));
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
