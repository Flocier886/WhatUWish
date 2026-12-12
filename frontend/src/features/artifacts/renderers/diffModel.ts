/**
 * T-20261212-140：受控 unified diff 解析。
 *
 * 只处理文本事实：多文件、hunk、新旧行号、add/del/context、文件头与截断标记。
 * 不执行、不猜测文件系统，也不把解析失败的内容伪装成完整 diff。
 */

export type DiffLineKind = 'add' | 'del' | 'context' | 'meta';

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface DiffHunk {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export interface DiffFile {
  path: string;
  oldPath?: string;
  newPath?: string;
  headerLines: string[];
  hunks: DiffHunk[];
  added: number;
  removed: number;
  binary: boolean;
}

export interface DiffParseResult {
  files: DiffFile[];
  valid: boolean;
  truncated: boolean;
  added: number;
  removed: number;
  totalBodyLines: number;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/u;
const DIFF_GIT = /^diff --git (?:"a\/(.+?)"|a\/(.+?)) (?:"b\/(.+?)"|b\/(.+?))$/u;
/** T-144 与常见 patch 工具的截断说明行。 */
const TRUNCATION_MARKER = /^(?:\s*\.\.\.(?:\s*\(\d+ more hunks omitted\))?|\s*\[[^\]]*(?:truncated|omitted)[^\]]*\])\s*$/iu;

function stripPrefix(value?: string): string | undefined {
  if (!value || value === '/dev/null') return undefined;
  return value.replace(/^[ab]\//u, '');
}

function newFile(oldPath?: string, newPath?: string): DiffFile {
  return {
    path: stripPrefix(newPath) ?? stripPrefix(oldPath) ?? '未命名文件',
    oldPath: stripPrefix(oldPath),
    newPath: stripPrefix(newPath),
    headerLines: [],
    hunks: [],
    added: 0,
    removed: 0,
    binary: false,
  };
}

function trimHeaderLine(line: string): string {
  return line.length > 0 ? line : ' ';
}

/**
 * 解析 unified diff。结构不成立时 `valid=false`，调用方必须降级为纯文本。
 * hunk 行数计数不闭合、出现 `... (N more hunks omitted)` 或 `[truncated]` 时 `truncated=true`。
 */
export function parseUnifiedDiff(source: string): DiffParseResult {
  const text = source.replace(/\r\n?/gu, '\n');
  if (!text.trim()) {
    return { files: [], valid: false, truncated: false, added: 0, removed: 0, totalBodyLines: 0 };
  }

  const files: DiffFile[] = [];
  let current: DiffFile | undefined;
  let hunk: DiffHunk | undefined;
  let oldRemaining = 0;
  let newRemaining = 0;
  let oldCursor = 0;
  let newCursor = 0;
  let truncated = false;
  let sawHunkHeader = false;

  const ensureFile = (): DiffFile => {
    if (!current) {
      current = newFile();
      files.push(current);
    }
    return current;
  };

  const closeHunk = () => {
    if (hunk && (oldRemaining > 0 || newRemaining > 0)) truncated = true;
    hunk = undefined;
    oldRemaining = 0;
    newRemaining = 0;
  };

  const pushLine = (line: DiffLine) => {
    if (!hunk) return;
    hunk.lines.push(line);
    const file = ensureFile();
    if (line.kind === 'add') file.added += 1;
    else if (line.kind === 'del') file.removed += 1;
  };

  const startHunk = (header: RegExpExecArray): void => {
    sawHunkHeader = true;
    const file = ensureFile();
    oldCursor = Number(header[1]);
    newCursor = Number(header[3]);
    oldRemaining = header[2] === undefined ? 1 : Number(header[2]);
    newRemaining = header[4] === undefined ? 1 : Number(header[4]);
    hunk = {
      header: header[0],
      oldStart: oldCursor,
      oldLines: oldRemaining,
      newStart: newCursor,
      newLines: newRemaining,
      lines: [],
    };
    file.hunks.push(hunk);
  };

  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];

    if (hunk && oldRemaining === 0 && newRemaining === 0) closeHunk();

    if (TRUNCATION_MARKER.test(line)) {
      truncated = true;
      const file = ensureFile();
      if (hunk) pushLine({ kind: 'meta', text: line.trim() });
      else file.headerLines.push(line.trim());
      continue;
    }

    // hunk 预算未耗尽时正文优先：`--- note` 是删除行、`+++ x` 是新增行，不是文件头。
    if (hunk && (oldRemaining > 0 || newRemaining > 0)) {
      if (line.startsWith('diff --git ')) {
        // 结构头提前出现：当前 hunk 视为截断，再走下方新文件识别。
        closeHunk();
      } else {
        const nextHunk = HUNK_HEADER.exec(line);
        if (nextHunk) {
          closeHunk();
          startHunk(nextHunk);
          continue;
        }
        if (line.startsWith('\\')) {
          pushLine({ kind: 'meta', text: line });
          continue;
        }
        if (line.startsWith('+')) {
          pushLine({ kind: 'add', text: line.slice(1), newLine: newCursor });
          newCursor += 1;
          newRemaining = Math.max(0, newRemaining - 1);
          continue;
        }
        if (line.startsWith('-')) {
          pushLine({ kind: 'del', text: line.slice(1), oldLine: oldCursor });
          oldCursor += 1;
          oldRemaining = Math.max(0, oldRemaining - 1);
          continue;
        }
        // 空行是部分工具省略尾部空格后的 context；仅在 hunk 仍期待行时消费。
        if (line === ' ' || line === '' || line.startsWith(' ')) {
          pushLine({ kind: 'context', text: trimHeaderLine(line.slice(1)), oldLine: oldCursor, newLine: newCursor });
          oldCursor += 1;
          newCursor += 1;
          oldRemaining = Math.max(0, oldRemaining - 1);
          newRemaining = Math.max(0, newRemaining - 1);
          continue;
        }
        // 无法归类的行：保留为 meta，不伪造行号。
        pushLine({ kind: 'meta', text: line });
        continue;
      }
    }

    // hunk 已闭合或尚未开始：识别文件头与下一 hunk。
    const gitMatch = DIFF_GIT.exec(line);
    if (gitMatch) {
      closeHunk();
      current = newFile(gitMatch[2] ?? gitMatch[1], gitMatch[4] ?? gitMatch[3]);
      files.push(current);
      continue;
    }
    if (line.startsWith('--- ')) {
      closeHunk();
      if (!current || current.hunks.length > 0) {
        current = newFile();
        files.push(current);
      }
      current.oldPath = stripPrefix(line.slice(4).trim());
      continue;
    }
    if (line.startsWith('+++ ')) {
      const file = ensureFile();
      file.newPath = stripPrefix(line.slice(4).trim());
      file.path = file.newPath ?? file.oldPath ?? file.path;
      continue;
    }
    const header = HUNK_HEADER.exec(line);
    if (header) {
      closeHunk();
      startHunk(header);
      continue;
    }

    if (current) {
      if (/^Binary files .* differ$/u.test(line)) {
        current.binary = true;
        current.headerLines.push(line);
        continue;
      }
      if (line.trim()) current.headerLines.push(line);
    }
  }

  if (hunk && (oldRemaining > 0 || newRemaining > 0)) truncated = true;

  const valid = files.length > 0 && (sawHunkHeader || files.some((file) => file.binary))
    && files.some((file) => file.hunks.length > 0 || file.binary);
  let added = 0;
  let removed = 0;
  let totalBodyLines = 0;
  files.forEach((file) => {
    added += file.added;
    removed += file.removed;
    file.hunks.forEach((item) => { totalBodyLines += item.lines.length; });
  });
  return { files, valid, truncated, added, removed, totalBodyLines };
}

/** 仅按受控元数据判断是否交给 diff renderer；不读取文件正文。 */
export function looksLikeDiffFileName(fileName?: string | null): boolean {
  const name = (fileName ?? '').trim().toLowerCase();
  return name.endsWith('.diff') || name.endsWith('.patch');
}
