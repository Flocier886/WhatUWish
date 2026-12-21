import {
  projectRuntimeOperations,
  type RuntimeOperation,
} from './runtime-operation';
import { isKnownRichPresentation } from './rich-presentation-adapter';
import type {
  ArtifactReference,
  DesktopControlPayload,
  InputFilePayload,
  LlmResponsePayload,
  ReportContentDeltaPayload,
  RunCancelledPayload,
  RunCompletedPayload,
  RunFailedPayload,
  RunSummary,
  RunWaitingUserInputPayload,
  RuntimeEvent,
  ToolProgressPayload,
} from './types';
import { isInternalPlaceholder, userFacingText } from './user-facing-text';

export interface RunTimelineAssistantItem {
  kind: 'assistant';
  sequence: number;
  text: string;
  phase: 'step';
  /** T-11：同一 invocation 的 live 草稿与终态共用 React key，避免移除重建。 */
  llmInvocationId?: string;
}

export interface RunTimelineToolItem {
  kind: 'tool';
  sequence: number;
  operation: RuntimeOperation;
  /** 主对话可显示的人话动作；不包含工具名。 */
  actionLabel: string;
  /** 仅来自 ARTIFACT_CREATED（Replay 回填除外）的交付物。 */
  artifacts: ArtifactReference[];
  durationMs: number | null;
}

export interface RunTimelineArtifactItem {
  kind: 'artifact';
  sequence: number;
  artifact: ArtifactReference;
  sourceLabel: '来源未记录';
}

export interface RunTimelineReportDraftItem {
  kind: 'report-draft';
  sequence: number;
  text: string;
  status: string;
}

export interface RunTimelineDesktopControlItem {
  kind: 'desktop-control';
  sequence: number;
  control: DesktopControlPayload;
}

export interface RunTimelineUserInputItem {
  kind: 'user-input';
  sequence: number;
  request: RunWaitingUserInputPayload;
}

export interface RunTimelineInputFileItem {
  kind: 'input-file';
  sequence: number;
  file: InputFilePayload;
}

export interface RunTimelineUnknownPresentationItem {
  kind: 'unknown-presentation';
  sequence: number;
  slotKey: string;
  reason: string;
  toolInvocationId?: string;
}

export type RunTimelineItem =
  | RunTimelineAssistantItem
  | RunTimelineToolItem
  | RunTimelineArtifactItem
  | RunTimelineReportDraftItem
  | RunTimelineDesktopControlItem
  | RunTimelineUserInputItem
  | RunTimelineInputFileItem
  | RunTimelineUnknownPresentationItem;

/** T-20261210-77：连续工具项聚合状态，只由已有 operation 状态推导，不用百分比。 */
export type ToolGroupState = 'running' | 'completed' | 'partial' | 'partial-failure' | 'failed';

export interface ToolGroupSummary {
  count: number;
  runningCount: number;
  failedCount: number;
  /** 仅完整成功；PARTIAL_SUCCESS 单独计数，不能冒充“已完成”。 */
  completedCount: number;
  partialCount: number;
  state: ToolGroupState;
  /** 组头人话状态：执行中 / 已完成 / 部分完成 / 部分失败 / 未完成。 */
  stateLabel: string;
}

export interface RunTimelineToolGroupItem {
  kind: 'tool-group';
  sequence: number;
  /** 仅作 React key，不渲染到界面。 */
  groupKey: string;
  items: RunTimelineToolItem[];
  summary: ToolGroupSummary;
}

/** 阅读流分组后的块：单条过程项，或两个及以上连续工具项组成的组。 */
export interface RunProcessSingleBlock<T> {
  kind: 'single';
  entry: T;
}

export interface RunProcessToolGroupBlock<T> {
  kind: 'group';
  groupKey: string;
  sequence: number;
  entries: T[];
  items: RunTimelineToolItem[];
  summary: ToolGroupSummary;
}

export type RunProcessBlock<T> = RunProcessSingleBlock<T> | RunProcessToolGroupBlock<T>;

const TOOL_GROUP_STATE_LABELS: Record<ToolGroupState, string> = {
  running: '执行中',
  completed: '已完成',
  partial: '部分完成',
  'partial-failure': '部分失败',
  failed: '未完成',
};

/** 组头只聚合已有 operation 状态；不伪造进度、步数或百分比。 */
export function summarizeToolGroup(items: RunTimelineToolItem[]): ToolGroupSummary {
  const runningCount = items.filter((item) => item.operation.state === 'RUNNING').length;
  const failedCount = items.filter((item) => item.operation.state === 'FAILED').length;
  const completedCount = items.filter((item) => item.operation.state === 'SUCCEEDED').length;
  const partialCount = items.filter((item) => item.operation.state === 'PARTIAL_SUCCESS').length;
  const hasUsableResult = completedCount > 0 || partialCount > 0;
  const state: ToolGroupState = runningCount > 0
    ? 'running'
    : failedCount > 0 && hasUsableResult
      ? 'partial-failure'
      : failedCount > 0
        ? 'failed'
        : partialCount > 0 ? 'partial' : 'completed';
  return {
    count: items.length,
    runningCount,
    failedCount,
    completedCount,
    partialCount,
    state,
    stateLabel: TOOL_GROUP_STATE_LABELS[state],
  };
}

/** 组头文案：“N 个操作 · 执行中/已完成/部分完成/部分失败/未完成”；失败时追加失败计数。 */
export function toolGroupTitle(summary: ToolGroupSummary): string {
  if (summary.state === 'partial-failure') return `${summary.count} 个操作，${summary.failedCount} 个失败`;
  const parts = [`${summary.count} 个操作`, summary.stateLabel];
  if (summary.failedCount > 0) parts.push(`${summary.failedCount} 个失败`);
  return parts.join(' · ');
}

/**
 * 连续工具项（两个及以上）收进一个组；任何非工具项都会打断分组。
 * 单个工具保持原工具行，不套组。输入顺序即渲染顺序。
 */
export function groupConsecutiveToolEntries<T>(
  entries: T[],
  toolItemOf: (entry: T) => RunTimelineToolItem | undefined,
): Array<RunProcessBlock<T>> {
  const blocks: Array<RunProcessBlock<T>> = [];
  let pending: Array<{ entry: T; tool: RunTimelineToolItem }> = [];
  const flush = () => {
    if (pending.length === 0) return;
    if (pending.length === 1) {
      blocks.push({ kind: 'single', entry: pending[0].entry });
    } else {
      const items = pending.map((item) => item.tool);
      blocks.push({
        kind: 'group',
        groupKey: items[0].operation.operationId,
        sequence: items[0].sequence,
        entries: pending.map((item) => item.entry),
        items,
        summary: summarizeToolGroup(items),
      });
    }
    pending = [];
  };
  entries.forEach((entry) => {
    const tool = toolItemOf(entry);
    if (tool) {
      pending.push({ entry, tool });
      return;
    }
    flush();
    blocks.push({ kind: 'single', entry });
  });
  flush();
  return blocks;
}

export interface RunTimeline {
  items: RunTimelineItem[];
  finalAnswer: { sequence: number; text: string } | null;
  terminal: {
    status: 'COMPLETED' | 'FAILED' | 'CANCELLED';
    sequence: number;
    summary?: string;
    /** RUN_FAILED 的结构化错误码；失败界面据此选择分支，不解析 errorMessage 文案。 */
    errorCode?: string;
    /** RUN_FAILED 的原始错误说明（清洗后），保留兼容与排查用。 */
    errorMessage?: string;
    artifactIds: string[];
    primaryArtifactId?: string;
    artifactSelection?: 'explicit' | 'fallback';
  } | null;
  /** ReAct 轮次（与后端 stepNo 同口径）：取事件 payload 中 stepNo 的最大值。 */
  stepCount: number;
  /** 工具调用次数（按 toolInvocationId 去重）；与 stepCount 不是同一口径，不得显示为“步”。 */
  toolCallCount: number;
  durationMs: number | null;
  dataIncomplete: boolean;
}

const summaryScenes = new Set(['summary', 'final', 'result']);

/**
 * 工具名 → 主对话人话动作的唯一映射。
 * sanitizeAssistantText 也遍历本表，防止模型在中间叙述里复述工具名。
 */
export const toolActionLabels: Record<string, string> = {
  web_search: '搜索网页',
  web_fetch: '读取网页',
  deep_search_tool: '进行深度研究',
  artifact_save: '保存产物',
  artifact_read: '读取产物',
  artifact_list: '查看产物',
  artifact_delete: '删除产物',
  skills_search: '查找技能',
  skill_view: '查看技能',
  host_cli: '执行本机命令',
  browser: '浏览网页',
  agent_browser: '浏览网页',
  workspace_read: '读取文件',
  workspace_write: '写入文件',
  workspace_edit: '编辑文件',
  workspace_register: '登记文件',
  workspace_search: '搜索文件',
  workspace_grep: '搜索内容',
  workspace_glob: '查找文件',
  workspace_list: '查看目录',
  skill_list_directory_tool: '查看目录',
  skill_read_tool: '读取技能资料',
  skill_grep_tool: '搜索技能资料',
  skill_write_tool: '写入文件',
  skill_script_runner_tool: '运行脚本',
  get_html_canvas_guide: '查看画布指南',
  report_tool: '生成报告',
  image_generation_tool: '生成图片',
  code_execution: '执行代码',
  code_interpreter: '分析代码',
  bash: '运行命令',
  canvas_publish: '发布画布',
  emit_ui_tree: '生成交互界面',
  emit_ui_patch: '更新交互界面',
  request_desktop_control: '请求桌面接管',
  ask_user: '等待你回答',
};

export const KNOWN_TOOL_NAMES = Object.keys(toolActionLabels);

function argumentBasename(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const tail = value.trim().split(/[\\/]/).filter(Boolean).at(-1);
  if (!tail || /^(?:outputs|inputs|workspace|mnt|tmp|Users|home)$/i.test(tail) || /^[A-Za-z]:$/.test(tail)) {
    return '工作区';
  }
  return tail;
}

function parseArgumentsObject(value?: string): Record<string, unknown> | undefined {
  // 后端 argumentsSummary 可能是 `questions=[...]` 这类单行投影；只对对象型参数去掉键名前缀。
  const source = value?.trim().replace(/^[A-Za-z_][\w.-]*\s*=\s*(?=[{])/, '');
  if (!source || !source.startsWith('{') || !source.endsWith('}')) return undefined;
  try {
    const parsed = JSON.parse(source) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

function summarizeKnownArguments(toolName: string, args: Record<string, unknown>): string | undefined {
  const label = toolActionLabels[toolName] ?? '调用工具';
  const path = argumentBasename(args.path ?? args.file ?? args.filename ?? args.target);
  if (toolName === 'workspace_list') return `查看目录 ${path ?? '工作区'}`;
  if (toolName === 'workspace_write' || toolName === 'workspace_edit' || toolName === 'workspace_register'
    || toolName === 'workspace_read') {
    return path ? `${label} ${path}` : label;
  }
  if (toolName === 'workspace_grep' || toolName === 'workspace_search') {
    const pattern = typeof args.pattern === 'string' ? args.pattern.trim() : typeof args.query === 'string' ? args.query.trim() : '';
    if (pattern) return `${label} ${pattern.length > 60 ? `${pattern.slice(0, 59)}…` : pattern}`;
    return label;
  }
  if (toolName === 'web_search') {
    const query = typeof args.query === 'string' ? args.query.trim() : '';
    return query ? `搜索：${query.length > 60 ? `${query.slice(0, 59)}…` : query}` : label;
  }
  if (toolName === 'web_fetch') {
    const url = typeof args.url === 'string' ? args.url.trim() : '';
    try { const host = url ? new URL(url).host : ''; if (host) return `读取网页 ${host}`; } catch { /* fallback */ }
    return label;
  }
  if (toolName === 'code_execution' || toolName === 'code_interpreter') return '运行一段 Python 代码并取回输出';
  if (toolName === 'bash') return '执行 shell 命令并取回输出';
  if (toolName === 'artifact_save' || toolName === 'artifact_read' || toolName === 'artifact_list') {
    return path && path !== '工作区' ? `${label} ${path}` : label;
  }
  // 结构化 JSON 中可能有正文/代码/内部参数；不认识的工具只显示人话动作，不回显 JSON。
  return label;
}

function humanizeArgumentsSummary(operation: RuntimeOperation): string | undefined {
  // ask_user 参数可能是数组或被截断的 `questions=[...]` 单行投影；只输出人话题目/选项。
  if (toolFamily(operation.toolName) === 'ask-user') {
    return askUserRowSummary(operation) ?? '等待你回答';
  }
  const parsed = parseArgumentsObject(operation.argumentsSummary);
  if (parsed) return summarizeKnownArguments(operation.toolName, parsed);
  const summary = sanitizeAssistantText(operation.argumentsSummary);
  // 结构化 JSON/数组（含 `questions=[...]`）不是人话摘要；不从原始串里猜内容。
  if (!summary || summary.startsWith('{') || summary.startsWith('[')
    || /^[A-Za-z_][\w.-]*\s*=\s*[{[]/.test(summary)) return undefined;
  // 实时事件的 argumentsSummary 是后端单行投影（如“执行 Python 代码”），不是 JSON；
  // 对代码执行类工具换成可读目的，避免首屏“执行 Python：执行 Python 代码”式重复。
  if (operation.toolName === 'code_execution' || operation.toolName === 'code_interpreter') {
    if (/执行\s*Python|运行\s*Python|执行代码/i.test(summary)) return '运行一段 Python 代码并取回输出';
  }
  if (operation.toolName === 'bash' && /执行|运行/i.test(summary)) return '执行 shell 命令并取回输出';
  const withoutKeys = summary
    .replace(/(^|[\s,;|])([A-Za-z_][\w.-]*)\s*=\s*/g, '$1')
    .replace(/\s*[|]\s*/g, '、')
    .replace(/\s*[,;]\s*/g, '、')
    .replace(/、{2,}/g, '、')
    .replace(/^[、\s]+|[、\s]+$/g, '')
    .trim();
  return withoutKeys || undefined;
}

/** 后端 argumentsSummary 已是受控单行摘要；这里只去参数名、内部路径与 ID，不编造。 */
export function toolGoalCopy(operation: RuntimeOperation): string | undefined {
  return humanizeArgumentsSummary(operation);
}

/**
 * T-08c：检查器“输入摘要”不能与“目的”渲染同一行。
 * 从 argumentsSummary 去掉动作前缀（如“搜索：”“查看目录：”）后仅保留输入本身；
 * 若去掉后为空或与目的相同，则明确返回 undefined，由 UI 省略输入摘要行。
 */
export function toolInputCopy(operation: RuntimeOperation): string | undefined {
  // 代码执行不直接回显源码；首屏只给可读的规模摘要，完整源码留在技术详情。
  if (operation.toolName === 'code_execution' || operation.toolName === 'code_interpreter') {
    const parsed = parseArgumentsObject(operation.argumentsSummary);
    const source = parsed?.source;
    if (typeof source === 'string' && source.trim()) {
      const lines = source.split(/\r?\n/).filter((line) => line.trim().length > 0).length;
      return `Python 源码 · ${lines} 行`;
    }
  }
  const summary = humanizeArgumentsSummary(operation);
  if (!summary) return undefined;
  const goal = toolGoalCopy(operation);
  const label = toolActionLabels[operation.toolName];
  let input = summary;
  if (label && input.startsWith(label)) input = input.slice(label.length);
  else input = input.replace(/^(?:搜索|读取|查看目录|查看|写入|编辑|登记|执行命令|调研|抓取|执行)\s*[：:]\s*/, '');
  input = input.replace(/^[：:\s]+/, '').trim();
  if (!input || input === goal || input === label) return undefined;
  return input;
}

/**
 * 结果摘要只消费后端受控 resultSummary；缺失时 UI 省略结果行（运行中也不显示死文字）。
 * 失败原因可回退 resultSummary/errorMessage；不得从 observation/stdout/stderr 截取。
 */
export function toolResultCopy(operation: RuntimeOperation): string | undefined {
  const summary = sanitizeAssistantText(operation.resultSummary);
  if (summary) return summary;
  if (operation.state === 'FAILED' || operation.state === 'PARTIAL_SUCCESS') {
    return sanitizeAssistantText(operation.errorMessage) || undefined;
  }
  return undefined;
}

/** 主对话工具行家族：只决定图标与关键对象口径，不改变事件投影语义。 */
export type ToolFamily =
  | 'web-search' | 'file-read' | 'file-write' | 'command' | 'mcp' | 'subagent' | 'ask-user' | 'other';

const TOOL_FAMILY_BY_NAME: Record<string, ToolFamily> = {
  // 网页与检索
  web_search: 'web-search',
  web_fetch: 'web-search',
  deep_search_tool: 'web-search',
  browser: 'web-search',
  agent_browser: 'web-search',
  workspace_search: 'web-search',
  workspace_grep: 'web-search',
  workspace_glob: 'web-search',
  skills_search: 'web-search',
  skill_grep_tool: 'web-search',
  // 文件读取
  workspace_read: 'file-read',
  artifact_read: 'file-read',
  skill_read_tool: 'file-read',
  workspace_list: 'file-read',
  skill_list_directory_tool: 'file-read',
  artifact_list: 'file-read',
  // 文件写入/编辑
  workspace_write: 'file-write',
  workspace_edit: 'file-write',
  workspace_register: 'file-write',
  artifact_save: 'file-write',
  artifact_delete: 'file-write',
  skill_write_tool: 'file-write',
  // 命令执行
  code_execution: 'command',
  code_interpreter: 'command',
  bash: 'command',
  host_cli: 'command',
  skill_script_runner_tool: 'command',
};

const SUBAGENT_TOOL_NAMES = new Set([
  'subagent', 'sub_agent', 'agent_dispatch', 'dispatch_agent', 'spawn_agent', 'task', 'delegate_agent', 'run_subagent',
]);
const ASK_USER_TOOL_NAMES = new Set(['ask_user', 'ask_question', 'request_user_input', 'user_input', 'elicitation']);

/** 工具名 → 主对话家族；MCP 前缀优先于名字表。 */
export function toolFamily(toolName: string): ToolFamily {
  const lower = toolName.toLowerCase();
  if (lower.startsWith('mcp') || lower.includes('mcp__')) return 'mcp';
  const known = TOOL_FAMILY_BY_NAME[toolName];
  if (known) return known;
  if (SUBAGENT_TOOL_NAMES.has(lower) || lower.includes('subagent') || lower.includes('sub_agent')) return 'subagent';
  if (ASK_USER_TOOL_NAMES.has(lower) || lower.includes('ask_user')) return 'ask-user';
  return 'other';
}

/** 家族兜底动作名；已有 toolActionLabels 时仍以人话动作为准。 */
export const toolFamilyActionLabels: Record<ToolFamily, string> = {
  'web-search': '搜索',
  'file-read': '读取文件',
  'file-write': '写入文件',
  command: '执行命令',
  mcp: '调用 MCP 工具',
  subagent: '交给子 Agent',
  'ask-user': '等待你回答',
  other: '调用工具',
};

function clipText(value: string, max = 60): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function recordValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function firstString(source: Record<string, unknown>, names: string[]): string | undefined {
  for (const name of names) {
    const value = source[name];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

export function parseMcpIdentity(toolName: string): { server?: string; tool?: string } {
  const rest = toolName.replace(/^mcp(?:__|[_.:/-])/i, '');
  const parts = rest.split(/__|[./:]/).filter(Boolean);
  if (parts.length >= 2) return { server: parts[0], tool: parts.slice(1).join('__') };
  const single = parts[0] ?? rest;
  const underscore = single.indexOf('_');
  if (underscore > 0) return { server: single.slice(0, underscore), tool: single.slice(underscore + 1) };
  return { tool: single || undefined };
}

/** T-177：ask_user 的结构化只读视图；主对话与检查器共用同一解析口径。 */
export interface AskUserQuestionOptionView {
  id?: string;
  label: string;
  description?: string;
}

export interface AskUserQuestionView {
  id?: string;
  header?: string;
  question: string;
  options: AskUserQuestionOptionView[];
  /** 参数被截断时只知数量，不伪造选项 label。 */
  optionCount?: number;
  multiSelect: boolean;
  allowOther: boolean;
}

export interface AskUserAnswerView {
  questionId?: string;
  optionIds: string[];
  text?: string;
}

export interface AskUserSnapshotView {
  questions: AskUserQuestionView[];
  answers: AskUserAnswerView[];
  requestStatus?: string;
}

/** 解析 `{...}` / `[...]`，并兼容后端 `questions=[...]` 单行投影前缀。 */
function parseJsonArgumentValue(value?: string | null): unknown {
  const source = value?.trim();
  if (!source) return undefined;
  const stripped = source.replace(/^[A-Za-z_][\w.-]*\s*=\s*(?=[{[])/, '').trim();
  if (!stripped.startsWith('{') && !stripped.startsWith('[')) return undefined;
  try {
    return JSON.parse(stripped) as unknown;
  } catch {
    return undefined;
  }
}

function booleanValue(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** 解析被截断的 JSON 字符串字段时会失败；此时保留原文，不编造。 */
function decodeJsonString(raw: string): string | undefined {
  try {
    const decoded = JSON.parse(`"${raw}"`) as unknown;
    return typeof decoded === 'string' ? decoded : raw;
  } catch {
    return raw;
  }
}

function regexStringField(source: string, field: string): string | undefined {
  const quoted = source.match(new RegExp(`"${field}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`));
  if (quoted) return decodeJsonString(quoted[1]);
  const compact = source.match(new RegExp(`(?:^|[,;\\s])${field}\\s*=\\s*([^,;]+)`));
  return compact ? compact[1].trim() : undefined;
}

function normalizeAskUserOptions(value: unknown): AskUserQuestionOptionView[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const raw = recordValue(item);
    if (!raw) {
      const label = stringValue(item);
      return label ? [{ label }] : [];
    }
    const label = firstString(raw, ['label', 'title', 'text', 'name']);
    if (!label) return [];
    const id = firstString(raw, ['id']);
    const description = firstString(raw, ['description', 'detail', 'hint']);
    return [{
      ...(id ? { id } : {}),
      label,
      ...(description ? { description } : {}),
    }];
  }).slice(0, 6);
}

function normalizeAskUserQuestion(value: unknown, index: number): AskUserQuestionView | undefined {
  const raw = recordValue(value);
  if (!raw) {
    const question = stringValue(value);
    return question
      ? { question, options: [], optionCount: 0, multiSelect: false, allowOther: true }
      : undefined;
  }
  const question = firstString(raw, ['question', 'prompt', 'message', 'text', 'header']);
  if (!question) return undefined;
  const header = firstString(raw, ['header']);
  const id = firstString(raw, ['id']) ?? `q${index + 1}`;
  const options = normalizeAskUserOptions(raw.options);
  return {
    ...(id ? { id } : {}),
    ...(header ? { header } : {}),
    question,
    options,
    optionCount: options.length,
    multiSelect: booleanValue(raw.multiSelect) === true,
    allowOther: booleanValue(raw.allowOther) !== false,
  };
}

function normalizeAskUserAnswers(value: unknown): AskUserAnswerView[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const raw = recordValue(item);
    if (!raw) return [];
    const questionId = firstString(raw, ['questionId', 'id']);
    const optionIds = Array.isArray(raw.optionIds)
      ? raw.optionIds.flatMap((optionId) => {
        const text = stringValue(optionId);
        return text ? [text] : [];
      })
      : [];
    const text = firstString(raw, ['text', 'answer', 'value']);
    if (!questionId && optionIds.length === 0 && !text) return [];
    return [{
      ...(questionId ? { questionId } : {}),
      optionIds,
      ...(text ? { text } : {}),
    }];
  }).slice(0, 4);
}

function askUserSnapshotFromValue(value: unknown): AskUserSnapshotView | undefined {
  if (Array.isArray(value)) {
    const questions = value.flatMap((item, index) => {
      const question = normalizeAskUserQuestion(item, index);
      return question ? [question] : [];
    }).slice(0, 4);
    return questions.length > 0 ? { questions, answers: [] } : undefined;
  }
  const raw = recordValue(value);
  if (!raw) return undefined;
  const requestStatus = stringValue(raw.requestStatus) ?? stringValue(raw.status);
  const answers = normalizeAskUserAnswers(raw.answers);
  if (Array.isArray(raw.questions)) {
    const questions = raw.questions.flatMap((item, index) => {
      const question = normalizeAskUserQuestion(item, index);
      return question ? [question] : [];
    }).slice(0, 4);
    if (questions.length > 0 || requestStatus || answers.length > 0) {
      return { questions, answers, ...(requestStatus ? { requestStatus } : {}) };
    }
  }
  // 旧单题 payload：顶层 question/options/allowFreeText。
  if (firstString(raw, ['question', 'prompt', 'message', 'text'])) {
    const question = normalizeAskUserQuestion(raw, 0);
    if (question) return { questions: [question], answers, ...(requestStatus ? { requestStatus } : {}) };
  }
  return requestStatus || answers.length > 0
    ? { questions: [], answers, ...(requestStatus ? { requestStatus } : {}) }
    : undefined;
}

/**
 * argumentsSummary 被后端截到 80 字符时不再是合法 JSON；
 * 只提取能确定的题目/标题与选项数量，不假装还原完整结构。
 */
function askUserSnapshotFromTruncatedSummary(value?: string): AskUserSnapshotView | undefined {
  const source = value?.trim();
  if (!source) return undefined;
  const question = regexStringField(source, 'question');
  if (!question) return undefined;
  const header = regexStringField(source, 'header');
  const optionCount = (source.match(/"label"\s*:/g) ?? []).length;
  const multiSelect = /"multiSelect"\s*:\s*true/.test(source);
  const allowOther = /"allowOther"\s*:\s*false/.test(source) ? false : true;
  return {
    questions: [{
      ...(header ? { header } : {}),
      question,
      options: [],
      optionCount,
      multiSelect,
      allowOther,
    }],
    answers: [],
  };
}

/** toolResult 优先（含完整 questions/answers/requestStatus），参数摘要只作问题快照兜底。 */
export function askUserSnapshot(operation: RuntimeOperation): AskUserSnapshotView | undefined {
  const fromResult = askUserSnapshotFromValue(parseJsonArgumentValue(operation.toolResult));
  if (fromResult && fromResult.questions.length > 0) return fromResult;
  const fromArguments = askUserSnapshotFromValue(parseJsonArgumentValue(operation.argumentsSummary))
    ?? askUserSnapshotFromTruncatedSummary(operation.argumentsSummary);
  if (fromArguments && fromArguments.questions.length > 0) {
    return fromResult
      ? { ...fromArguments, requestStatus: fromResult.requestStatus, answers: fromResult.answers }
      : fromArguments;
  }
  return fromResult;
}

/** PENDING/ANSWERED/EXPIRED/CANCELLED 的人话；未知状态不猜。 */
export function askUserStatusLabel(status?: string): string | undefined {
  const normalized = status?.trim().toUpperCase();
  if (normalized === 'ANSWERED') return '已回答';
  if (normalized === 'EXPIRED') return '已过期';
  if (normalized === 'CANCELLED') return '已停止';
  if (normalized === 'PENDING') return '等待回答';
  return undefined;
}

/**
 * 主对话 ask_user 工具行：题目（截断）+ 选项数量 + 已选项。
 * 永远不返回原始 JSON；解析不到题目时由调用方只显示动作名。
 */
export function askUserRowSummary(operation: RuntimeOperation): string | undefined {
  const snapshot = askUserSnapshot(operation);
  if (!snapshot || snapshot.questions.length === 0) return undefined;
  const first = snapshot.questions[0];
  const question = clipText(first.question, 60);
  const optionCount = first.optionCount ?? first.options.length;
  const answer = snapshot.answers.find((item) => first.id && item.questionId === first.id)
    ?? snapshot.answers[0];
  const labels = (answer?.optionIds ?? []).flatMap((optionId) => {
    const label = first.options.find((option) => option.id === optionId)?.label;
    return label ? [label] : [];
  });
  const text = answer?.text?.trim();
  const answered = labels.length > 0 || Boolean(text) || snapshot.requestStatus?.toUpperCase() === 'ANSWERED';
  const answerCopy = answered
    ? (() => {
      const value = [...labels, text].filter(Boolean).join('、');
      if (!value) return '已回答';
      return labels.length > 0 ? `已选：${value}` : `已答：${value}`;
    })()
    : undefined;
  const subject = snapshot.questions.length > 1
    ? `共 ${snapshot.questions.length} 题：${question}`
    : question;
  return [subject, optionCount > 0 ? `${optionCount} 个选项` : undefined, answerCopy]
    .filter((part): part is string => Boolean(part))
    .join(' · ');
}

/**
 * 行内关键对象：只从 argumentsSummary/toolResult/presentation 的已知字段提取。
 * 文件取 basename 口径（沿用 toolGoalCopy），命令取规模，MCP 取 server/tool，
 * 子 Agent 取名字或任务，提问取问题摘要；缺失时回退人话目标，不猜字段。
 */
export function toolKeyObject(operation: RuntimeOperation): string | undefined {
  const family = toolFamily(operation.toolName);
  if (family === 'mcp') {
    const identity = parseMcpIdentity(operation.toolName);
    return [identity.server, identity.tool].filter(Boolean).join(' · ') || undefined;
  }
  const args = parseArgumentsObject(operation.argumentsSummary);
  if (family === 'subagent') {
    const name = args ? firstString(args, ['agentName', 'agent', 'name', 'subagentType', 'subagent', 'type']) : undefined;
    const task = args ? firstString(args, ['task', 'prompt', 'description']) : undefined;
    const value = name ?? task;
    return value ? clipText(value) : toolGoalCopy(operation);
  }
  if (family === 'ask-user') {
    // 参数可能是数组或截断的 `questions=[...]`；不再回退到可能泄漏原始 JSON 的目标摘要。
    return askUserRowSummary(operation);
  }
  if (family === 'command' || family === 'web-search') {
    return toolInputCopy(operation) ?? toolGoalCopy(operation);
  }
  if (family === 'file-read' || family === 'file-write') {
    return toolGoalCopy(operation) ?? toolInputCopy(operation);
  }
  return toolGoalCopy(operation);
}

const ADDED_FIELDS = ['added', 'additions', 'linesAdded', 'addedLines', 'insertions'];
const REMOVED_FIELDS = ['removed', 'deletions', 'linesRemoved', 'removedLines', 'deletedLines'];

function numberField(source: Record<string, unknown>, names: string[]): number | undefined {
  for (const name of names) {
    const value = source[name];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  }
  return undefined;
}

function unifiedDiffStats(diff: string): { added: number; removed: number } | undefined {
  if (!diff.trim()) return undefined;
  let added = 0;
  let removed = 0;
  diff.split(/\r?\n/).forEach((line) => {
    if (line.startsWith('+++') || line.startsWith('---')) return;
    if (line.startsWith('+')) added += 1;
    else if (line.startsWith('-')) removed += 1;
  });
  return added === 0 && removed === 0 ? undefined : { added, removed };
}

function changeStatsFromRecord(source: Record<string, unknown>): string | undefined {
  const added = numberField(source, ADDED_FIELDS);
  const removed = numberField(source, REMOVED_FIELDS);
  if (added !== undefined || removed !== undefined) return `+${added ?? 0} −${removed ?? 0}`;
  const diff = firstString(source, ['diff', 'patch']);
  const stats = diff ? unifiedDiffStats(diff) : undefined;
  return stats ? `+${stats.added} −${stats.removed}` : undefined;
}

function writtenLinesFromRecord(source: Record<string, unknown>): string | undefined {
  const lines = numberField(source, ['lineCount', 'lines', 'totalLines', 'writtenLines']);
  if (lines !== undefined) return `已写入 ${lines} 行`;
  const content = firstString(source, ['content', 'text']);
  if (!content) return undefined;
  const count = content.split(/\r?\n/).filter((line) => line.length > 0).length;
  return count > 0 ? `已写入 ${count} 行` : undefined;
}

/**
 * 写入/编辑行的行数变化：优先显式 added/removed，其次 unified diff 计数，最后写入正文行数。
 * 只读 toolResult/presentation，不读 observation；解析不到时返回 undefined，由 UI 只显示文件名。
 */
export function toolChangeSummary(operation: RuntimeOperation): string | undefined {
  if (toolFamily(operation.toolName) !== 'file-write') return undefined;
  const candidates: Record<string, unknown>[] = [];
  const parsedResult = parseArgumentsObject(operation.toolResult ?? undefined);
  if (parsedResult) candidates.push(parsedResult);
  const presentationData = recordValue(operation.presentation?.data);
  if (presentationData) candidates.push(presentationData);
  for (const source of candidates) {
    const nested = [source, recordValue(source.file), recordValue(source.artifact), recordValue(source.result)]
      .filter((item): item is Record<string, unknown> => Boolean(item));
    for (const item of nested) {
      const stats = changeStatsFromRecord(item);
      if (stats) return stats;
      const files = Array.isArray(item.files) ? item.files : Array.isArray(item.changes) ? item.changes : [];
      if (files.length > 0) {
        let added = 0;
        let removed = 0;
        let found = false;
        files.forEach((file) => {
          const fileRecord = recordValue(file);
          if (!fileRecord) return;
          const fileAdded = numberField(fileRecord, ADDED_FIELDS);
          const fileRemoved = numberField(fileRecord, REMOVED_FIELDS);
          if (fileAdded !== undefined || fileRemoved !== undefined) {
            added += fileAdded ?? 0;
            removed += fileRemoved ?? 0;
            found = true;
            return;
          }
          const fileDiff = firstString(fileRecord, ['diff', 'patch']);
          const fileStats = fileDiff ? unifiedDiffStats(fileDiff) : undefined;
          if (fileStats) {
            added += fileStats.added;
            removed += fileStats.removed;
            found = true;
          }
        });
        if (found) return `+${added} −${removed}`;
      }
      const written = writtenLinesFromRecord(item);
      if (written) return written;
    }
  }
  return undefined;
}

/** T-20261215-236：主对话工具行摘要的纯投影结果（只读 toolResult/presentation/argumentsSummary/resultSummary）。 */
export interface ToolRowSummary {
  actionLabel: string;
  family: ToolFamily;
  detail?: string;
  /** 失败/部分成功时的清洗后原因；成功/运行中为 undefined。 */
  failureReason?: string;
}

const ROW_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const ROW_INTERNAL_DIRS = new Set(['outputs', 'inputs', '.whatuwish', 'observations']);

function displayBasename(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const tail = value.trim().split(/[\\/]/).filter(Boolean).at(-1);
  if (!tail || /^[A-Za-z]:$/.test(tail) || ROW_UUID.test(tail) || ROW_INTERNAL_DIRS.has(tail.toLowerCase())) return undefined;
  return tail;
}

function basenameFromSummary(summary?: string): string | undefined {
  if (!summary) return undefined;
  const tokens = summary.split(/\s+/);
  const candidate = tokens.find((token) => /[\\/]/u.test(token) || /\.[A-Za-z0-9]{1,8}$/u.test(token));
  return displayBasename(candidate?.replace(/^[("'`]+|[)"'`,，。；;]+$/gu, ''));
}

/** 依优先级展开 toolResult / presentation 的已知结构（含 file/result/artifact 包装），不读取 observation。 */
function operationSources(operation: RuntimeOperation): Record<string, unknown>[] {
  const sources: Record<string, unknown>[] = [];
  const seen = new Set<Record<string, unknown>>();
  const add = (source: Record<string, unknown> | undefined) => {
    if (!source || seen.has(source)) return;
    seen.add(source);
    sources.push(source);
    ['file', 'result', 'artifact'].forEach((key) => add(recordValue(source[key])));
    ['files', 'changes'].forEach((key) => {
      const items = Array.isArray(source[key]) ? source[key] as unknown[] : [];
      items.forEach((item) => add(recordValue(item)));
    });
  };
  add(parseArgumentsObject(operation.toolResult ?? undefined));
  add(recordValue(operation.presentation?.data));
  return sources;
}

function firstSourceString(sources: Record<string, unknown>[], names: string[]): string | undefined {
  for (const source of sources) {
    const value = firstString(source, names);
    if (value) return value;
  }
  return undefined;
}

function firstSourceNumber(sources: Record<string, unknown>[], names: string[]): number | undefined {
  for (const source of sources) {
    const value = numberField(source, names);
    if (value !== undefined) return value;
  }
  return undefined;
}

function firstSourceArray(sources: Record<string, unknown>[], names: string[]): unknown[] | undefined {
  for (const source of sources) {
    for (const name of names) {
      if (Array.isArray(source[name])) return source[name] as unknown[];
    }
  }
  return undefined;
}

const FAILED_REASON_STACK = /(?:^|\n)\s*(?:Traceback\b|File\s+".*",\s+line\s+\d+|at\s+[\w$.<>]+\(|Caused by:)|(?:java|javax|org|com)\.[\w.]*(?:Exception|Error)\b/i;
const FAILED_REASON_URL = /https?:\/\/\S+/giu;
const FAILED_REASON_WIN_PATH = /(^|[\s("'=：])([A-Za-z]:[\\/][^\s，。；;、"'）)】\]]*)/gu;
const FAILED_REASON_POSIX_PATH = /(^|[\s("'=：])(\/[^\s，。；;、"'）)】\]/]+(?:\/[^\s，。；;、"'）)】\]/]+)*)/gu;

function pathBasename(raw: string): string {
  return raw.split(/[\\/]/).filter(Boolean).at(-1) ?? '';
}

/** 失败原因只保留单行人话，去掉 URL、栈与目录，避免主对话泄漏内部路径。 */
function sanitizeFailureReason(raw?: string): string | undefined {
  const source = raw?.trim();
  if (!source || FAILED_REASON_STACK.test(source)) return undefined;
  const firstLine = source.split(/\r?\n/u).map((line) => line.trim()).find(Boolean);
  if (!firstLine || FAILED_REASON_STACK.test(firstLine)) return undefined;
  const withoutUrl = firstLine.replace(FAILED_REASON_URL, ' ').replace(/\s+/gu, ' ').trim();
  const withBasenames = withoutUrl
    .replace(FAILED_REASON_WIN_PATH, (_m, lead: string, path: string) => `${lead}${pathBasename(path)}`)
    .replace(FAILED_REASON_POSIX_PATH, (_m, lead: string, path: string) => `${lead}${pathBasename(path)}`)
    .trim();
  if (!withBasenames) return undefined;
  return clipText(withBasenames, 48);
}

/**
 * 失败/部分成功行摘要使用的清洗后原因。
 * 只读 errorMessage/errorCode；成功/运行中返回 undefined，不编造。
 */
export function toolFailureReason(operation: RuntimeOperation): string | undefined {
  if (operation.state !== 'FAILED' && operation.state !== 'PARTIAL_SUCCESS') return undefined;
  if (operation.state === 'FAILED'
    && (/RUN_CANCELLED/i.test(operation.errorCode ?? '') || /RUN_CANCELLED|cancelled|canceled|已停止|取消/iu.test(operation.errorMessage ?? ''))) {
    return '已停止';
  }
  const fromMessage = sanitizeFailureReason(operation.errorMessage);
  if (fromMessage) return fromMessage;
  if (operation.state === 'PARTIAL_SUCCESS') return '部分完成';
  return sanitizeFailureReason(operation.errorCode);
}

const MCP_SENSITIVE_PARAM_KEY = /^(?:auth|bearer|token|access[_-]?token|refresh[_-]?token|id[_-]?token|secret|client[_-]?secret|password|passwd|passphrase|authorization|cookie|cookies|api[_-]?key|apikey|credential|credentials|private[_-]?key|session[_-]?id|sessionid)$/iu;
const MCP_PARAM_FIELDS: Array<{ names: string[]; label: string; basename?: boolean }> = [
  { names: ['query', 'q', 'search', 'keyword', 'keywords', 'term'], label: '查询' },
  { names: ['pattern', 'glob'], label: '模式' },
  { names: ['scope'], label: '范围' },
  { names: ['repo', 'repository'], label: '仓库' },
  { names: ['owner'], label: '归属' },
  { names: ['path', 'file', 'filename', 'relativePath'], label: '文件', basename: true },
];

function mcpParamScalar(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return undefined;
}

function mcpParamPart(name: string, value: unknown, label: string, basename = false): string | undefined {
  if (MCP_SENSITIVE_PARAM_KEY.test(name)) return undefined;
  const scalar = mcpParamScalar(value);
  if (!scalar) return undefined;
  const cleaned = basename ? displayBasename(scalar) : scalar;
  if (!cleaned) return undefined;
  const safe = sanitizeFailureReason(cleaned);
  if (!safe) return undefined;
  return `${label}：${clipText(safe, 36)}`;
}

/**
 * MCP/未知工具的“安全参数摘要”：仅从已知安全字段（query/pattern/scope/path 等）取单行值，
 * 跳过 token/secret/password 等敏感键；无法安全解析时返回 undefined，不回显原始 JSON。
 */
export function mcpParameterSummary(operation: RuntimeOperation): string | undefined {
  const raw = operation.argumentsSummary?.trim();
  if (!raw) return undefined;
  const parsed = parseArgumentsObject(raw);
  if (parsed) {
    const parts: string[] = [];
    MCP_PARAM_FIELDS.forEach((field) => {
      const name = field.names.find((candidate) => candidate in parsed);
      if (!name) return;
      const part = mcpParamPart(name, parsed[name], field.label, field.basename);
      if (part) parts.push(part);
    });
    if (parts.length > 0) return clipText(parts.join(' · '), 60);
    return undefined;
  }
  // 后端已受控的非 JSON 单行摘要（如“查询：登录失败”）可以保留；原始 JSON/数组片段一律拒绝。
  const sanitized = sanitizeAssistantText(raw);
  if (!sanitized || sanitized.startsWith('{') || sanitized.startsWith('[')
    || /^[A-Za-z_][\w.-]*\s*=\s*[{[]/u.test(sanitized)) return undefined;
  const pairs = sanitized.split(/[,;]\s*/u).map((segment) => /^([A-Za-z_][\w.-]*)\s*=\s*(.+)$/u.exec(segment.trim()));
  if (pairs.length > 0 && pairs.every((pair) => pair !== null)) {
    const parts: string[] = [];
    for (const pair of pairs) {
      if (!pair) continue;
      const name = pair[1];
      if (MCP_SENSITIVE_PARAM_KEY.test(name)) continue;
      const field = MCP_PARAM_FIELDS.find((item) => item.names.some((candidate) => candidate.toLowerCase() === name.toLowerCase()));
      if (!field) continue;
      const part = mcpParamPart(name, pair[2], field.label, field.basename);
      if (part) parts.push(part);
    }
    return parts.length > 0 ? clipText(parts.join(' · '), 60) : undefined;
  }
  const cleaned = sanitizeFailureReason(sanitized);
  if (!cleaned) return undefined;
  return clipText(cleaned, 60);
}

function searchQueryCopy(operation: RuntimeOperation, sources: Record<string, unknown>[]): string | undefined {
  const fromResult = firstSourceString(sources, ['pattern', 'query', 'q']);
  if (fromResult) return clipText(fromResult, 36);
  const args = parseArgumentsObject(operation.argumentsSummary);
  const fromArgs = args ? firstString(args, ['pattern', 'query', 'q', 'keyword']) : undefined;
  if (fromArgs) return clipText(fromArgs, 36);
  const input = toolInputCopy(operation);
  if (input) return clipText(input, 36);
  return undefined;
}

function filePathFrom(operation: RuntimeOperation, sources: Record<string, unknown>[]): string | undefined {
  const fromResult = firstSourceString(sources, ['path', 'file', 'fileName', 'filename', 'relativePath', 'name']);
  const direct = displayBasename(fromResult);
  if (direct) return direct;
  const args = parseArgumentsObject(operation.argumentsSummary);
  const fromArgs = args ? firstString(args, ['path', 'file', 'filename', 'target', 'relativePath']) : undefined;
  const argsBase = displayBasename(fromArgs);
  if (argsBase) return argsBase;
  return basenameFromSummary(toolInputCopy(operation) ?? toolGoalCopy(operation));
}

function joinSummaryParts(parts: Array<string | undefined>): string | undefined {
  const filtered = parts.filter((part): part is string => Boolean(part && part.trim()));
  return filtered.length > 0 ? filtered.join(' · ') : undefined;
}

function fileWriteDetail(operation: RuntimeOperation, sources: Record<string, unknown>[], path?: string): string | undefined {
  const toolName = operation.toolName;
  const changeType = firstSourceString(sources, ['changeType', 'change_type', 'status']);
  const isWrite = toolName === 'workspace_write';
  let stats: string | undefined;
  const added = firstSourceNumber(sources, ADDED_FIELDS);
  const removed = firstSourceNumber(sources, REMOVED_FIELDS);
  if (added !== undefined || removed !== undefined) stats = `+${added ?? 0} −${removed ?? 0}`;
  if (!stats) {
    for (const source of sources) {
      const diff = firstString(source, ['diff', 'patch']);
      const diffStats = diff ? unifiedDiffStats(diff) : undefined;
      if (diffStats) { stats = `+${diffStats.added} −${diffStats.removed}`; break; }
    }
  }
  if (stats) return joinSummaryParts([path, stats]);
  if (changeType === 'unchanged') return joinSummaryParts([path, '内容未变化']);
  const contentSummary = sources.map((source) => recordValue(source.contentSummary)).find((value) => value !== undefined);
  const lines = contentSummary
    ? numberField(contentSummary, ['lines', 'lineCount'])
    : firstSourceNumber(sources, ['lineCount', 'lines', 'totalLines']);
  if (changeType === 'created') {
    return joinSummaryParts([path, lines !== undefined ? `新建 ${lines} 行` : '新建文件']);
  }
  if (isWrite && lines !== undefined) return joinSummaryParts([path, `已写入 ${lines} 行`]);
  const result = toolResultCopy(operation);
  return joinSummaryParts([path, result && result !== path ? result : undefined]) ?? path;
}

function readDetail(operation: RuntimeOperation, sources: Record<string, unknown>[], path?: string): string | undefined {
  if (operation.toolName === 'workspace_list') {
    const entries = firstSourceArray(sources, ['entries', 'files', 'items']);
    const count = firstSourceNumber(sources, ['count', 'total']) ?? entries?.length;
    return joinSummaryParts([path, count !== undefined ? `${count} 项` : toolResultCopy(operation)]) ?? path ?? toolResultCopy(operation);
  }
  const startLine = firstSourceNumber(sources, ['startLine', 'start_line']);
  let lineCount = firstSourceNumber(sources, ['lineCount', 'lines', 'totalLines']);
  if (lineCount === undefined) {
    const content = firstSourceString(sources, ['content', 'text', 'preview', 'body']);
    if (content) {
      const lines = content.split(/\r?\n/u);
      if (lines.at(-1) === '') lines.pop();
      lineCount = lines.length;
    }
  }
  const parts = [path];
  if (startLine !== undefined && startLine > 1) parts.push(`从第 ${startLine} 行`);
  if (lineCount !== undefined) parts.push(`${lineCount} 行`);
  const summary = joinSummaryParts(parts);
  if (summary) return summary;
  const result = toolResultCopy(operation);
  return joinSummaryParts([path, result && result !== path ? result : undefined]) ?? result;
}

function searchDetail(operation: RuntimeOperation, sources: Record<string, unknown>[], query?: string): string | undefined {
  const toolName = operation.toolName;
  const result = toolResultCopy(operation);
  if (toolName === 'workspace_glob') {
    const files = firstSourceArray(sources, ['files', 'matches', 'items']);
    const explicitCount = firstSourceNumber(sources, ['count', 'total']);
    const count = explicitCount ?? files?.length;
    if (count !== undefined) {
      return joinSummaryParts([query, count === 0 ? '未找到匹配' : `${count} 个`]);
    }
    return joinSummaryParts([query, result]);
  }
  if (toolName === 'deep_search_tool') {
    const arraySources = firstSourceArray(sources, ['sources']);
    const explicitSourceCount = firstSourceNumber(sources, ['sourceCount', 'totalSources']);
    const sourceCount = explicitSourceCount ?? arraySources?.length;
    if (sourceCount !== undefined) return joinSummaryParts([query, `${sourceCount} 个来源`]);
    return joinSummaryParts([query, result]);
  }
  const isWeb = toolName === 'web_search';
  const hits = firstSourceArray(sources, ['matches', 'hits', 'results', 'items']);
  const explicitCount = firstSourceNumber(sources, ['count', 'total', 'matchCount', 'resultCount']);
  const count = explicitCount ?? hits?.length;
  if (isWeb) {
    if (count !== undefined) return joinSummaryParts([query, count === 0 ? '未找到匹配' : `${count} 个来源`]);
    return joinSummaryParts([query, result]);
  }
  if (count !== undefined) {
    return joinSummaryParts([query, count === 0 ? '未找到匹配' : `${count} 处`]);
  }
  return joinSummaryParts([query, result]);
}

/** 失败/部分成功时的行关键对象（只保留对象本身，不夹带成功统计）。 */
function rowKeyObject(operation: RuntimeOperation, family: ToolFamily, sources: Record<string, unknown>[]): string | undefined {
  if (family === 'file-write' || family === 'file-read') return filePathFrom(operation, sources);
  if (family === 'web-search') {
    const query = searchQueryCopy(operation, sources);
    if (operation.toolName === 'web_search' || operation.toolName === 'deep_search_tool') return query;
    return query ?? toolInputCopy(operation);
  }
  if (family === 'mcp') {
    const identity = parseMcpIdentity(operation.toolName);
    const tag = [identity.server, identity.tool].filter(Boolean).join(' · ');
    return joinSummaryParts([tag || undefined, mcpParameterSummary(operation)]);
  }
  return toolKeyObject(operation);
}

/**
 * T-20261215-236 主对话工具行摘要：动作 + 关键对象 + 真实结果量/安全参数/清洗原因。
 * 只读 toolResult / presentation / argumentsSummary 人话投影 / resultSummary / errorMessage；
 * 不读 observation、不猜字段、无数据时只显示对象，不伪造 0/+−。
 */
export function toolRowSummary(operation: RuntimeOperation): ToolRowSummary {
  const family = toolFamily(operation.toolName);
  const actionLabel = toolActionLabels[operation.toolName] ?? toolFamilyActionLabels[family];
  const sources = operationSources(operation);
  if (operation.state === 'FAILED' || operation.state === 'PARTIAL_SUCCESS') {
    const failureReason = toolFailureReason(operation);
    const detailRaw = joinSummaryParts([rowKeyObject(operation, family, sources), failureReason]);
    return { actionLabel, family, detail: detailRaw ? clipText(detailRaw, 60) : undefined, failureReason };
  }
  let detail: string | undefined;
  if (family === 'ask-user') {
    detail = askUserRowSummary(operation);
  } else if (family === 'file-write') {
    detail = fileWriteDetail(operation, sources, filePathFrom(operation, sources));
  } else if (family === 'file-read') {
    detail = readDetail(operation, sources, filePathFrom(operation, sources));
  } else if (family === 'web-search') {
    detail = searchDetail(operation, sources, searchQueryCopy(operation, sources));
  } else if (family === 'mcp') {
    const identity = parseMcpIdentity(operation.toolName);
    const tag = [identity.server, identity.tool].filter(Boolean).join(' · ');
    const result = toolResultCopy(operation);
    detail = joinSummaryParts([tag || undefined, mcpParameterSummary(operation), result]);
  } else {
    // 命令 / 子 Agent / 其他：沿用受控关键对象 + resultSummary，缺失时回退人话目标。
    const key = toolKeyObject(operation);
    const result = toolResultCopy(operation);
    detail = joinSummaryParts([key, result]) ?? toolGoalCopy(operation);
  }
  return { actionLabel, family, detail: detail ? clipText(detail, 60) : undefined };
}

const knownToolNameSet = new Set(KNOWN_TOOL_NAMES.map((name) => name.toLowerCase()));

function timestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function orderEvents(events: RuntimeEvent[]): RuntimeEvent[] {
  const seen = new Set<string>();
  return events
    .map((event, index) => ({ event, index }))
    .filter(({ event }) => {
      if (!event?.eventId || seen.has(event.eventId)) return false;
      seen.add(event.eventId);
      return true;
    })
    .sort((left, right) => left.event.sequence - right.event.sequence
      || (timestamp(left.event.occurredAt) ?? 0) - (timestamp(right.event.occurredAt) ?? 0)
      || left.event.eventId.localeCompare(right.event.eventId)
      || left.index - right.index)
    .map(({ event }) => event);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 私用区字符只作代码片段占位，正常模型文本不会出现。
const CODE_SPAN_OPEN = String.fromCharCode(0xE000);
const CODE_SPAN_CLOSE = String.fromCharCode(0xE001);
const CODE_SPAN_PATTERN = new RegExp(CODE_SPAN_OPEN + '([0-9]+)' + CODE_SPAN_CLOSE, 'g');

/** 单字/易混工具名只在明确工具上下文替换，避免改写正文与文件名。 */
const ambiguousToolNames = new Set(['browser', 'bash']);
const explicitToolNames = KNOWN_TOOL_NAMES.filter((name) => !ambiguousToolNames.has(name));
const explicitToolPattern = new RegExp(
  `(^|[^A-Za-z0-9_.\\-/\\\\])((?:${explicitToolNames.map(escapeRegExp).join('|')}))`
    + '(?![A-Za-z0-9_.\\-/\\\\()])',
  'gi',
);

/**
 * D-029：明确工具标识（带下划线）在非文件名/路径/代码 token 中直接转人话；
 * browser/bash 只在反引号、toolName= 或“调用/使用/用/通过/借助”上下文转换。
 */
function replaceToolNames(text: string): string {
  const labelOf = (name: string) => toolActionLabels[name.toLowerCase()] ?? '';
  return text
    .replace(explicitToolPattern, (_match, lead: string, name: string) => `${lead}${labelOf(name)}`)
    .replace(/`(browser|bash)`/gi, (_match, name: string) => `\`${labelOf(name)}\``)
    .replace(/\btoolName\s*([:=])\s*["'`]?(browser|bash)\b/gi,
      (match: string, separator: string, name: string) => {
        const label = labelOf(name);
        return label ? `toolName${separator}${label}` : match;
      })
    .replace(/(调用|使用|通过|借助|用)([ \t]*[`"']?[ \t]*)(browser|bash)(?![A-Za-z0-9_.\-/\\()])/gi,
      (match: string, verb: string, gap: string, name: string) => {
        const label = labelOf(name);
        return label ? `${verb}${gap}${label}` : match;
      });
}

/**
 * 主对话只允许展示面向人的模型正文。
 * 这里清理模型可能复述的内部定位、长 ID、工具名与路径；清理后为空则调用方跳过。
 * 检查器仍保留原始 observation，不在本函数处理。
 */
export function sanitizeAssistantText(
  text: string | undefined | null,
  artifactsById: Record<string, ArtifactReference> = {},
): string {
  const source = userFacingText(text);
  if (!source || isInternalPlaceholder(source)) return '';
  let value = source
    // 模型收尾偶尔回显工具协议：`$$$ call_…:: $$$` 整段不是用户结论，一律剥离。
    .replace(/\$\$\$[\s\S]*?(?:\$\$\$|$)/g, ' ')
    .replace(/\bcall_[A-Za-z0-9_-]*::\s*/gi, ' ');

  // 双反引号/代码块是模型给出的原文或代码，先整体遮罩，避免工具名与 ID 清洗误改；
  // 单反引号仍按工具上下文处理（如 `workspace_read` 应转“读取文件”）。
  const codeSpans: string[] = [];
  value = value.replace(/```[\s\S]*?```|``[^`\n]+``/g, (match) => {
    codeSpans.push(match);
    return `${CODE_SPAN_OPEN}${codeSpans.length - 1}${CODE_SPAN_CLOSE}`;
  });

  // 模型协议残留：`$$ 文件名` / `$$文件名$$` 是产物引用标记，去掉包裹符号、保留文件名本体。
  // 放在代码块遮罩之后，避免误改 shell 的 `$$` 或代码围栏里的 `$$ file.md`。
  // 只匹配字母扩展名的文件名，避免误伤货币/公式（如“价格 $$ 5.00”“$$x^2$$”）。
  value = value.replace(/\$\$\s*([A-Za-z0-9_][\w.-]*\.[A-Za-z]{1,8})(?:\s*\$\$)?/g, '$1');

  // D-029：自由文本里的明确工具标识转人话；文件正文/文件名/代码 token 由边界保护。
  value = replaceToolNames(value);

  // T-08 X-1：先补语义，再删内部 token。只删 token 会留下“只有 和 两个目录”“返回 。”“产物 ID：”等空槽位。
  value = value
    // 空工作区：`inputs/` + `outputs/` 两个空目录 → 直接说没有文件。
    .replace(/(?:初始\s*)?(?:工作区(?:里|中)?\s*)?(?:只有|仅有)\s*空的?\s*`?(?:inputs|outputs)[\\/]?`?\s*(?:和|与|、|及)\s*`?(?:inputs|outputs)[\\/]?`?\s*(?:两个)?\s*(?:目录|文件夹)?\s*(?:[，,]\s*(?:且)?(?:都)?是空的)?\s*(?:[，,]\s*没有(?:其他|别的)?文件)?/gi,
      '工作区里还没有文件')
    // 只有目录：保留“输入和输出两个目录”的自然表述，不暴露内部目录名。
    .replace(/(?:只有|仅有|还剩|只剩)\s*`?(?:inputs|outputs)[\\/]?`?\s*(?:和|与|、|及)\s*`?(?:inputs|outputs)[\\/]?`?\s*(?:两个)?\s*(?:目录|文件夹)?/gi,
      '只有输入和输出两个目录')
    .replace(/(?:工作区(?:里|中)?\s*)?只有输入和输出两个目录\s*[，,]?\s*(?:且)?(?:都)?是空的/g,
      '工作区里还没有文件')
    // 内部布尔值不是用户结论：改成“写入/保存/登记已完成”，不留“返回 。”。
    .replace(/((?:写入|保存|登记))[^。；;\n]{0,8}?(?:返回|结果(?:为|是)?)\s*`?registered\s*[:：=]\s*(?:true|false)`?\s*[。；;]?/gi,
      (_match, verb: string) => `${verb}已完成。`);

  // 已知产物 ID：正文已写文件名时删掉 ID 片段；只写 ID 时换成真实名称。
  Object.values(artifactsById).forEach((artifact) => {
    if (!artifact?.artifactId || !artifact.name) return;
    const idPattern = new RegExp(escapeRegExp(artifact.artifactId), 'gi');
    if (!idPattern.test(value)) return;
    const namePattern = new RegExp(escapeRegExp(artifact.name), 'i');
    if (namePattern.test(value)) {
      value = value.replace(new RegExp(`artifact[\\s_-]?id\\s*[:：=]?\\s*\`?${escapeRegExp(artifact.artifactId)}\`?`, 'gi'), '');
    } else {
      value = value.replace(idPattern, artifact.name);
      value = value.replace(/artifact[\s_-]?id\s*[:：=]?\s*/gi, '');
    }
  });

  value = value
    // 中英文 ID 标签只在值确实是内部 ID 时整段删除；已知产物名不会被误删。
    // 必须先于下面只删标签的规则，否则会留下“： 为 ，”空槽位。
    .replace(/(?:`?artifact[\s_-]?id`?|产物\s*ID|文件\s*ID|产物\s*标识)\s*(?:为|是)?\s*[:：=]?\s*`?(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{24,}|art_[0-9a-f]+|artifact-[A-Za-z0-9_-]+)`?/gi, '')
    // 模型常写“artifact ID 为 <id>”；文件名已出现时也要连同工程短语与 ID 一起清掉。
    .replace(/[，,]\s*artifact[\s_-]?id\b[^，。；;]*/gi, '')
    .replace(/\bartifact[\s_-]?id\b\s*(?:为|是)?\s*[:：=]?\s*[`"']?[A-Za-z0-9_.:-]{4,}[`"']?/gi, '')
    .replace(/\bartifact[\s_-]?id\b\s*(?:为|是)?\s*[:：=]?/gi, '')
    .replace(/artifact_read\([^)]*\)/gi, '')
    .replace(/artifact[\s_-]?id\s*[:：=]?\s*`?[A-Za-z0-9_.:-]{4,}`?/gi, '')
    .replace(/\bstorageKey\b\s*[:：=]?\s*\S*/gi, '')
    .replace(/\bobservation\b/gi, '');

  // 其余内部定位清理。工具名已在上一步按上下文转人话；结构化步骤标签由事件 toolName 映射。
  value = value
    // 未知 artifact/file 标识是内部定位，删除；已知工具名若仍在代码 token 中则保留。
    .replace(/\b(?:artifact|file)[-_][A-Za-z0-9_-]+\b/gi,
      (match: string) => (knownToolNameSet.has(match.toLowerCase()) ? match : ''))
    .replace(/\bart_[0-9a-f]+\b/gi, '')
    .replace(/\bfile_[0-9a-f]+\b/gi, '')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '')
    // 模型会写省略号截断的裸 ID / 哈希文件名：259b…、ab246fb1…、
    // 47c6f3b6ab65-...-2--1-0-...md、361f90809662-...-v2-0...md。
    // 至少 4 位十六进制起头，可带 -/_ 分段，遇到 .../… 后连同扩展名一起替换为“工作区文件”，
    // 保留句子槽位，避免留下“与 ...”空档。代码围栏已在前面遮罩。
    .replace(/\b[0-9a-f]{4,}(?:[-_][\w.-]*)*(?:\.{2,}|…)[\w.-]*/gi, '工作区文件')
    .replace(/[0-9a-f]{24,}/gi, '')
    // 工作区路径只保留文件名，正文不出现 outputs/、inputs/、workspace/ 等内部目录。
    // 前置字符包含反引号/中英文引号，避免 `inputs/x`、"outputs/x" 漏网；尾段遇到闭合引号即停。
    .replace(/(^|[\s(（/：:`"'“”‘’「」『』=])(?:[A-Za-z]:[\\/]|[\\/])?(?:outputs|inputs|workspace|mnt|tmp|Users|home)[\\/]([^\s，。；)）`"'“”‘’「」『』]*)/gi,
      (_match, lead: string, tail: string) => {
        // 内部 UUID/ID 被删后可能留下前导 `-`（inputs/<uuid>-file.txt），文件名本身不应带分隔符。
        const file = tail.split(/[\\/]/).filter(Boolean).at(-1) ?? '';
        return `${lead}${file.replace(/^[._-]+/, '')}`;
      })
    // 目录被口语化描述时也不暴露内部工作区目录名。
    .replace(/在\s*(?:inputs|outputs)\s*(?:目录|文件夹)?\s*[下中里]?\s*/gi, '')
    // 模型偶尔把 artifact 当占位词写进正文；主对话不保留这个工程词。
    .replace(/\bartifact\b/gi, '')
    // 去掉目录后留下的“位于/存放于 目录 / 位于 并…”残句，保持中文可读。
    .replace(/(?:均)?(?:位于|存放于|保存在)\s*目录[下中]?/g, '已保存')
    .replace(/(?:均)?(?:位于|存放于|保存在)\s+(?=[，。；;、并])/g, '')
    .replace(/（\s*[，,；;]?\s*）/g, '')
    // 只清理由删除 ID 留下的空括号（内含分隔符/空白）；保留代码里的 `fn()`。
    .replace(/\(\s*[,;]\s*\)/g, '')
    .replace(/\(\s+\)/g, '')
    .replace(/[，,]\s*。/g, '。')
    .replace(/。\s*[，,]\s*/g, '。')
    .replace(/[：:]\s*[，,]/g, '，')
    .replace(/[：:]\s*[。；;]/g, '。')
    .replace(/[，,]\s*\)/g, ')')
    .replace(/[，,]\s*）/g, '）')
    // 删除 ID/工具名后可能留下“：``”的空代码片段；合法双反引号代码已遮罩，
    // 这里只清剩余的悬空反引号，保留冒号等正常标点。
    .replace(/[：:][ \t]*`{2,}/g, '：')
    .replace(/`{2,}/g, '')
    // “artifact ID 为 <id>”删除后可能留下悬空“， 为”，整段残句清掉。
    .replace(/[，,][ \t]*为[ \t]*(?=\n|$)/g, '')
    .replace(/[，,][ \t]*为[ \t]*(?=[。；;])/g, '')
    // P2-1：ID 被删后可能留下“登记产物：，registered = true”这类空标签与内部布尔值。
    .replace(/\bregistered\s*[=:]\s*(?:true|false)\b/gi, '')
    .replace(/(?:登记产物|保存产物|读取产物|查看产物|删除产物)[：:]\s*(?=[，,。；;\n]|$)/g, '')
    // 空标签/空项目：ID 或布尔值被删后不得留下“产物 ID：”或空列表项。
    .replace(/(?:产物|文件|附件|路径|位置|目录|名称)\s*(?:ID|Id|id)?\s*[:：]\s*(?=[，,。；;\n]|$)/g, '')
    .replace(/(^|\n)[ \t]*[，,。；;、][ \t]*/g, '$1')
    .replace(/^[ \t]*[-•·]\s*$/gm, '')
    .replace(/[ \t]*[，,][ \t]*(?=\n|$)/g, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // 还原双反引号/代码块原文，保证代码内容逐字不变。
  value = value.replace(CODE_SPAN_PATTERN, (_match, index: string) => codeSpans[Number(index)] ?? '');

  return value;
}

/**
 * T-08b §12.2：草稿末尾可能是已知工具名的前缀（如 `web_sear`）。
 * 只在明确边界后出现前缀时截断，等完整名字到达后由终答清洗转成人话；
 * 不含下划线的短工具名（browser/bash）不参与前缀抑制，避免误伤普通单词。
 */
function trimPartialKnownToolName(text: string): string {
  const lower = text.toLowerCase();
  for (const name of KNOWN_TOOL_NAMES) {
    const lowerName = name.toLowerCase();
    if (!lowerName.includes('_')) continue;
    // 至少 6 个字符且含下划线，避免把普通英文词（work、search）当成半截工具名。
    for (let length = lowerName.length - 1; length >= 6; length -= 1) {
      const prefix = lowerName.slice(0, length);
      if (!prefix.includes('_') || !lower.endsWith(prefix)) continue;
      const start = text.length - length;
      const before = start === 0 ? '' : text[start - 1];
      if (start === 0 || /[\s`"'(（【[:：]/.test(before)) {
        return text.slice(0, start).replace(/[ \t]+$/g, '');
      }
    }
  }
  return text;
}

/**
 * D-041：流式草稿是 wire 原始增量，渲染前复用终答清洗；额外抑制分片末尾的半截协议标记，
 * 避免 `$$$`/`call_`/`art_`/`web_sear` 在下一帧到达前闪出。最终事件仍走 sanitizeAssistantText。
 */
export function sanitizeLiveAssistantText(
  text: string | undefined | null,
  artifactsById: Record<string, ArtifactReference> = {},
): string {
  const sanitized = sanitizeAssistantText(text, artifactsById);
  if (!sanitized) return '';
  return trimPartialKnownToolName(sanitized
    .replace(/\$+$/g, '')
    .replace(/\bcall_[A-Za-z0-9_-]*$/g, '')
    // 只抑制半截的十六进制 artifact/file ID，避免误删正常 `file_name` 之类的词。
    .replace(/\b(?:art|file)_[0-9a-f]*$/gi, ''))
    .replace(/[ \t]+$/g, '');
}

function isSummaryEvent(event: RuntimeEvent): boolean {
  if (event.eventType !== 'LLM_RESPONSE') return false;
  const scene = String((event.payload as LlmResponsePayload).scene ?? '').trim().toLowerCase();
  return summaryScenes.has(scene);
}

function toolEventsFor(events: RuntimeEvent[], toolInvocationId: string): RuntimeEvent[] {
  return events.filter((event) => {
    if (event.eventType !== 'TOOL_STARTED' && event.eventType !== 'TOOL_PROGRESS' && event.eventType !== 'TOOL_RESULT') return false;
    return (event.payload as { toolInvocationId?: string }).toolInvocationId === toolInvocationId;
  });
}

function operationDuration(events: RuntimeEvent[]): number | null {
  const times = events.map((event) => timestamp(event.occurredAt)).filter((value): value is number => value !== null);
  if (times.length < 2) return null;
  const duration = Math.max(...times) - Math.min(...times);
  return duration >= 0 ? duration : null;
}

export function isModelAuthError(code?: string | null): boolean {
  return code?.trim().toUpperCase() === 'LLM_AUTH_FAILED';
}

const USER_FACING_RUN_ERRORS: Record<string, string> = {
  react_workflow_execute_failed: '上游模型服务连接中断，已完成的内容已保留，可稍后重试。',
};

/**
 * 用户界面不暴露内部错误码：已知错误码映射为可读原因；未知码交给调用方决定省略或通用文案。
 * LlmFailedStep / 检查器模型步骤 / 重试提示共用这一口径。
 */
const USER_FACING_ERROR_CODE_LABELS: Record<string, string> = {
  LLM_AUTH_FAILED: '模型服务暂不可用',
  LLM_CANCELLED: '已停止',
  RUN_CANCELLED: '已停止',
  UPSTREAM_TIMEOUT: '上游服务超时',
  RATE_LIMITED: '请求过于频繁',
  FALLBACK: '已切换备用模型',
  LLM_ERROR: '模型调用失败',
  LLM_SERVER_ERROR: '模型服务异常',
  MAX_STEPS_REACHED: '达到步数上限',
  TOOL_QUEUE_TIMEOUT: '工具等待超时',
  CODE_EXECUTION_ERROR: '代码执行失败',
  USER_INPUT_NOT_ANSWERABLE: '问题已不可回答',
  REACT_WORKFLOW_EXECUTE_FAILED: '模型服务连接中断',
  TOOL_TIMEOUT: '工具请求超时',
  INVALID_INPUT: '输入内容不完整',
};

export function userFacingErrorCodeLabel(errorCode?: string | null, unknownLabel?: string): string | undefined {
  const code = typeof errorCode === 'string' ? errorCode.trim() : '';
  if (!code) return undefined;
  return USER_FACING_ERROR_CODE_LABELS[code.toUpperCase()] ?? unknownLabel;
}

/** 原始异常/内部地址/堆栈不适合直接进主对话；命中时整段替换为可读通用文案。 */
const RAW_ERROR_PATTERN = /https?:\/\/|\bjava\.|chunked|(?:^|[\s(])POST\s|\bException\b|Traceback \(most recent call last\)|\bat [\w.$]+\(/i;

/**
 * T-08 P1-1：失败摘要优先按 errorCode 映射；未知错误命中原始异常特征时整段替换。
 * 原始 errorMessage 仍保留在 Runtime Event / run.error 中供检查器排查。
 */
export function userFacingRunError(errorCode?: string, errorMessage?: string): string | undefined {
  if (isModelAuthError(errorCode)) return '请联系工作台管理员恢复模型服务，恢复后重新发送原问题。';
  const mapped = errorCode ? USER_FACING_RUN_ERRORS[errorCode] : undefined;
  if (mapped) return mapped;
  const source = userFacingText(errorMessage);
  if (!source) return undefined;
  if (RAW_ERROR_PATTERN.test(source)) return '运行没有完成，已完成的内容已保留，可稍后重试。';
  return sanitizeAssistantText(source) || undefined;
}

function createdArtifactIds(ordered: RuntimeEvent[]): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  ordered.forEach((event) => {
    if (event.eventType !== 'ARTIFACT_CREATED') return;
    const artifactId = (event.payload as { artifactId?: unknown }).artifactId;
    if (typeof artifactId !== 'string' || !artifactId || seen.has(artifactId)) return;
    seen.add(artifactId);
    ids.push(artifactId);
  });
  return ids;
}

/**
 * D189：取消回放没有 RUN_COMPLETED，但取消前已创建的产物仍是本轮交付。
 * 无显式主交付时按创建顺序取首个产物作为 fallback（与后端无显式选择时的兜底一致）。
 */
export function runPrimaryArtifactId(events: RuntimeEvent[]): string | undefined {
  const ordered = orderEvents(events);
  const completed = [...ordered].reverse().find((item) => item.eventType === 'RUN_COMPLETED');
  const explicit = completed
    ? (completed.payload as { primaryArtifactId?: unknown }).primaryArtifactId
    : undefined;
  if (typeof explicit === 'string' && explicit) return explicit;
  if (ordered.some((item) => item.eventType === 'RUN_CANCELLED')) return createdArtifactIds(ordered)[0];
  return undefined;
}

function terminalOf(
  ordered: RuntimeEvent[],
  artifactsById: Record<string, ArtifactReference>,
): RunTimeline['terminal'] {
  const event = [...ordered].reverse().find((item) => item.eventType === 'RUN_COMPLETED'
    || item.eventType === 'RUN_FAILED' || item.eventType === 'RUN_CANCELLED');
  if (!event) return null;
  if (event.eventType === 'RUN_COMPLETED') {
    const payload = event.payload as RunCompletedPayload;
    return {
      status: 'COMPLETED',
      sequence: event.sequence,
      // 只取终态 payload；run.summary 由 finalAnswer 回退链单独处理，避免这里提前覆盖。
      summary: sanitizeAssistantText(payload.summary, artifactsById) || undefined,
      artifactIds: Array.isArray(payload.artifactIds)
        ? payload.artifactIds.filter((artifactId): artifactId is string => typeof artifactId === 'string' && artifactId.length > 0)
        : [],
      primaryArtifactId: typeof payload.primaryArtifactId === 'string' && payload.primaryArtifactId
        ? payload.primaryArtifactId : undefined,
      artifactSelection: payload.artifactSelection,
    };
  }
  if (event.eventType === 'RUN_FAILED') {
    const payload = event.payload as RunFailedPayload;
    const errorCode = payload.errorCode || undefined;
    // 主对话只显示可读文案；原始异常仍留在 eventsByRunId 供检查器查看。
    const errorMessage = userFacingRunError(errorCode, payload.errorMessage);
    return {
      status: 'FAILED',
      sequence: event.sequence,
      summary: errorMessage,
      errorCode,
      errorMessage,
      artifactIds: [],
    };
  }
  const payload = event.payload as RunCancelledPayload;
  const artifactIds = createdArtifactIds(ordered);
  const primaryArtifactId = artifactIds[0];
  return {
    status: 'CANCELLED',
    sequence: event.sequence,
    summary: sanitizeAssistantText(payload.message, artifactsById) || undefined,
    artifactIds,
    ...(primaryArtifactId ? { primaryArtifactId, artifactSelection: 'fallback' as const } : {}),
  };
}

function artifactEvents(
  ordered: RuntimeEvent[],
  artifactsById: Record<string, ArtifactReference>,
  run: RunSummary,
): Array<{ sequence: number; artifact: ArtifactReference; sourceToolInvocationId?: string }> {
  const seen = new Set<string>();
  return ordered.flatMap((event) => {
    if (event.eventType !== 'ARTIFACT_CREATED') return [];
    const payload = event.payload as ArtifactReference;
    const artifact = artifactsById[payload.artifactId] ?? payload;
    if (!artifact?.artifactId || seen.has(artifact.artifactId)) return [];
    seen.add(artifact.artifactId);
    return [{
      sequence: event.sequence,
      artifact: { ...artifact, runId: artifact.runId ?? run.runId },
      sourceToolInvocationId: payload.sourceToolInvocationId ?? artifact.sourceToolInvocationId,
    }];
  });
}

/**
 * 把 Live / Replay 的真实 Runtime Event 投影成阅读流时间线。
 * 纯函数：不读 observation 生成可见文案，不改事件契约，不重新执行。
 */
export function deriveRunTimeline(
  events: RuntimeEvent[],
  run: RunSummary,
  artifactsById: Record<string, ArtifactReference> = {},
): RunTimeline {
  const ordered = orderEvents(events);
  const terminal = terminalOf(ordered, artifactsById);
  const effectiveStatus = terminal?.status ?? run.status;
  const operations = projectRuntimeOperations(ordered, artifactsById);
  const createdArtifacts = artifactEvents(ordered, artifactsById, run);
  const operationIds = new Set(operations.map((operation) => operation.operationId));
  let assistantItems: RunTimelineAssistantItem[] = [];
  const toolItems: RunTimelineToolItem[] = [];
  const artifactItems: RunTimelineArtifactItem[] = [];
  const unknownItems: RunTimelineUnknownPresentationItem[] = [];
  const unknownKeys = new Set<string>();
  const specialItems: RunTimelineItem[] = [];
  const toolInvocationIds = new Set<string>();
  let maxStepNo = 0;

  ordered.forEach((event) => {
    // T-11：live delta 只用于草稿，永远不成为独立 assistant/tool 终态条目。
    if (event.eventType === 'LLM_STREAM_DELTA') return;
    // “步”只表示 ReAct 轮次：以事件 payload.stepNo 为准，不用工具调用次数冒充。
    const payloadStepNo = (event.payload as { stepNo?: number }).stepNo;
    if (typeof payloadStepNo === 'number' && payloadStepNo > maxStepNo) maxStepNo = payloadStepNo;
    if (event.eventType === 'LLM_RESPONSE') {
      if (isSummaryEvent(event)) return;
      const payload = event.payload as LlmResponsePayload;
      // T-08b §12.1.10：toolCallCount=0 的是轮次终答，只能作为最后一条普通 assistant 消息，
      // 不得再进入过程项；旧 replay 没有该字段时靠下方文本去重兜底。
      if (payload.toolCallCount === 0) return;
      const text = sanitizeAssistantText(payload.text, artifactsById);
      if (!text) return;
      assistantItems.push({
        kind: 'assistant',
        sequence: event.sequence,
        text,
        phase: 'step',
        ...(payload.llmInvocationId ? { llmInvocationId: payload.llmInvocationId } : {}),
      });
    }
    if (event.eventType === 'TOOL_STARTED' || event.eventType === 'TOOL_RESULT') {
      const toolInvocationId = (event.payload as { toolInvocationId?: string }).toolInvocationId;
      if (toolInvocationId) toolInvocationIds.add(toolInvocationId);
    }
    if (event.eventType === 'TOOL_PROGRESS') {
      const payload = event.payload as ToolProgressPayload;
      if (!isKnownRichPresentation(payload.presentationKind, payload.presentationSchemaVersion)) {
        const slotKey = `${payload.presentationKind}@${payload.presentationSchemaVersion}`;
        const dedupeKey = `${payload.toolInvocationId}:${slotKey}`;
        // 同一工具操作的同一未知协议只降级一次；完整阶段仍保留在 operation.stages。
        if (!unknownKeys.has(dedupeKey)) {
          unknownKeys.add(dedupeKey);
          unknownItems.push({
            kind: 'unknown-presentation',
            sequence: event.sequence,
            slotKey,
            reason: 'unknown-presentation',
            toolInvocationId: payload.toolInvocationId,
          });
        }
      }
    }
    if (event.eventType === 'DESKTOP_CONTROL') {
      specialItems.push({ kind: 'desktop-control', sequence: event.sequence, control: event.payload as DesktopControlPayload });
    }
    if (event.eventType === 'RUN_WAITING_USER_INPUT') {
      specialItems.push({ kind: 'user-input', sequence: event.sequence, request: event.payload as RunWaitingUserInputPayload });
    }
    if (event.eventType === 'INPUT_FILE') {
      specialItems.push({ kind: 'input-file', sequence: event.sequence, file: event.payload as InputFilePayload });
    }
  });

  operations.forEach((operation) => {
    const ownEvents = toolEventsFor(ordered, operation.operationId);
    const sequence = Math.min(...ownEvents.map((event) => event.sequence));
    const associated = createdArtifacts
      .filter((item) => item.sourceToolInvocationId === operation.operationId)
      .map((item) => item.artifact);
    // Replay 才允许用 ToolResult.artifactIds 回填；Live 一律只认 ARTIFACT_CREATED。
    const replayBackfill = run.isHistorical && associated.length === 0
      ? operation.artifactIds
        .map((artifactId) => artifactsById[artifactId])
        .filter((artifact): artifact is ArtifactReference => Boolean(artifact))
      : [];
    toolItems.push({
      kind: 'tool',
      sequence,
      operation,
      actionLabel: toolActionLabels[operation.toolName] ?? '调用工具',
      artifacts: associated.length > 0 ? associated : replayBackfill,
      durationMs: operationDuration(ownEvents),
    });
  });

  createdArtifacts.forEach((item) => {
    if (item.sourceToolInvocationId && operationIds.has(item.sourceToolInvocationId)) return;
    artifactItems.push({
      kind: 'artifact',
      sequence: item.sequence,
      artifact: item.artifact,
      sourceLabel: '来源未记录',
    });
  });

  // REPORT_CONTENT_DELTA 按 run 合并为一个草稿，位置取首个 delta。
  const reportDeltas = ordered.filter((event) => event.eventType === 'REPORT_CONTENT_DELTA');
  if (reportDeltas.length > 0) {
    const text = sanitizeAssistantText(reportDeltas
      .map((event) => (event.payload as ReportContentDeltaPayload).content)
      .join(''), artifactsById);
    if (text) {
      specialItems.push({
        kind: 'report-draft',
        sequence: reportDeltas[0].sequence,
        text,
        status: terminal ? terminal.status : run.status,
      });
    }
  }

  let finalAnswer: RunTimeline['finalAnswer'] = null;
  if (effectiveStatus === 'COMPLETED') {
    const summaryEvents = ordered.filter((event) => isSummaryEvent(event))
      .map((event) => ({ event, text: sanitizeAssistantText((event.payload as LlmResponsePayload).text, artifactsById) }))
      .filter((item) => item.text !== '');
    const lastSummary = summaryEvents[summaryEvents.length - 1];
    // 契约回退链：summary scene → 终态 payload.summary → run.summary → null。
    // 三个来源都必须经过同一清洗；已清洗文本再跑一次保持幂等，避免协议段/裸 ID 从任一分支漏出。
    const finalText = sanitizeAssistantText(
      lastSummary?.text || terminal?.summary || run.summary,
      artifactsById,
    );
    if (finalText) {
      finalAnswer = {
        sequence: lastSummary?.event.sequence ?? terminal?.sequence ?? ordered.at(-1)?.sequence ?? 0,
        text: finalText,
      };
      // 旧数据没有 toolCallCount：同一段文本不得同时出现在过程区与终答区。
      assistantItems = assistantItems.filter((item) => item.text !== finalAnswer?.text);
    }
  }

  const items = [...assistantItems, ...toolItems, ...artifactItems, ...specialItems, ...unknownItems]
    .sort((left, right) => left.sequence - right.sequence);

  // T-08c：纯 LLM Run 的持久化事件可能只在终态附近；运行耗时以 Run 快照 startedAt 为准，
  // 缺失时才回退到首个事件时间。终态时间优先取终态事件，其次取 run.finishedAt。
  const runStartedAt = timestamp(run.startedAt);
  const eventStartedAt = ordered.map((event) => timestamp(event.occurredAt))
    .find((value): value is number => value !== null);
  const startedAt = runStartedAt ?? eventStartedAt;
  const terminalEventAt = terminal
    ? timestamp(ordered.find((event) => event.sequence === terminal.sequence)?.occurredAt)
    : null;
  const finishedAt = terminalEventAt ?? timestamp(run.finishedAt);
  const durationMs = startedAt !== undefined && finishedAt !== null && finishedAt >= startedAt
    ? finishedAt - startedAt
    : null;

  return {
    items,
    finalAnswer,
    terminal,
    stepCount: maxStepNo,
    toolCallCount: toolInvocationIds.size,
    durationMs,
    dataIncomplete: Boolean(run.dataIncomplete),
  };
}
