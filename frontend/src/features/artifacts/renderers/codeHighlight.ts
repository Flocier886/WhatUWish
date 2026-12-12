/**
 * T-134：按语言懒加载的轻量代码高亮。
 *
 * 不新增第三方依赖：本模块只会在 code renderer 首次渲染时通过动态 import 到达，
 * 因而不进入对话首屏；语言规则按受控 `params.language` 选择，未知语言退化为纯文本。
 */
export type CodeTokenType =
  | 'plain'
  | 'comment'
  | 'string'
  | 'number'
  | 'keyword'
  | 'literal'
  | 'type'
  | 'property'
  | 'punctuation';

export interface CodeToken {
  text: string;
  type: CodeTokenType;
}

type LanguageFamily = 'js' | 'py' | 'java' | 'go' | 'rust' | 'sql' | 'shell' | 'css' | 'yaml' | 'xml' | 'plain';

const COMMON_LITERALS = new Set(['true', 'false', 'null', 'undefined', 'nil', 'None', 'True', 'False']);
const KEYWORDS: Record<Exclude<LanguageFamily, 'plain'>, string[]> = {
  js: ['const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break',
    'continue', 'new', 'class', 'extends', 'super', 'this', 'import', 'from', 'export', 'default', 'async', 'await',
    'try', 'catch', 'finally', 'throw', 'typeof', 'instanceof', 'in', 'of', 'yield', 'interface', 'type', 'implements',
    'public', 'private', 'protected', 'readonly', 'static'],
  py: ['def', 'class', 'return', 'if', 'elif', 'else', 'for', 'while', 'break', 'continue', 'import', 'from', 'as',
    'try', 'except', 'finally', 'raise', 'with', 'lambda', 'yield', 'async', 'await', 'global', 'nonlocal', 'pass',
    'and', 'or', 'not', 'is', 'in'],
  java: ['class', 'interface', 'enum', 'record', 'public', 'private', 'protected', 'static', 'final', 'abstract',
    'extends', 'implements', 'return', 'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue',
    'new', 'this', 'super', 'import', 'package', 'try', 'catch', 'finally', 'throw', 'throws', 'void', 'boolean',
    'int', 'long', 'double', 'float', 'char', 'byte', 'short', 'instanceof', 'synchronized'],
  go: ['package', 'import', 'func', 'return', 'if', 'else', 'for', 'range', 'switch', 'case', 'break', 'continue',
    'var', 'const', 'type', 'struct', 'interface', 'map', 'chan', 'go', 'defer', 'select', 'nil'],
  rust: ['fn', 'let', 'mut', 'const', 'static', 'struct', 'enum', 'impl', 'trait', 'use', 'mod', 'pub', 'return',
    'if', 'else', 'match', 'for', 'while', 'loop', 'break', 'continue', 'where', 'as', 'async', 'await', 'move'],
  sql: ['select', 'from', 'where', 'and', 'or', 'not', 'insert', 'into', 'values', 'update', 'set', 'delete', 'create',
    'table', 'alter', 'drop', 'join', 'left', 'right', 'inner', 'outer', 'on', 'group', 'by', 'order', 'having',
    'limit', 'offset', 'as', 'distinct', 'union', 'case', 'when', 'then', 'else', 'end', 'primary', 'key', 'index'],
  shell: ['if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'do', 'done', 'case', 'esac', 'function', 'return',
    'export', 'local', 'in', 'echo'],
  css: ['important', 'media', 'supports', 'keyframes', 'from', 'to', 'and', 'or', 'not'],
  yaml: ['true', 'false', 'null', 'yes', 'no', 'on', 'off'],
  xml: [],
};

const TYPE_HINTS = new Set(['string', 'number', 'boolean', 'object', 'any', 'unknown', 'never', 'void', 'Promise',
  'Array', 'Map', 'Set', 'List', 'Optional', 'Integer', 'Long', 'Double', 'String', 'Object']);

function familyFor(language: string): LanguageFamily {
  const lang = language.toLowerCase();
  if (['ts', 'tsx', 'js', 'jsx', 'javascript', 'typescript', 'json'].includes(lang)) return 'js';
  if (lang === 'py' || lang === 'python') return 'py';
  if (lang === 'java' || lang === 'kt' || lang === 'kotlin' || lang === 'gradle') return 'java';
  if (lang === 'go') return 'go';
  if (lang === 'rs' || lang === 'rust') return 'rust';
  if (lang === 'sql') return 'sql';
  if (['sh', 'bash', 'shell', 'zsh'].includes(lang)) return 'shell';
  if (['css', 'scss', 'less', 'sass'].includes(lang)) return 'css';
  if (['yaml', 'yml', 'toml', 'ini', 'conf', 'properties'].includes(lang)) return 'yaml';
  if (['xml', 'html', 'svg'].includes(lang)) return 'xml';
  return 'plain';
}

function lineCommentPrefix(family: LanguageFamily): string | undefined {
  switch (family) {
    case 'js':
    case 'java':
    case 'go':
    case 'rust':
    case 'css': return '//';
    case 'sql': return '--';
    case 'shell':
    case 'py':
    case 'yaml': return '#';
    default: return undefined;
  }
}

/** 在字符串之外找到行注释起点；引号内的 `//`、`#` 不算注释。 */
function splitLineComment(line: string, family: LanguageFamily): [string, string] {
  const prefix = lineCommentPrefix(family);
  if (!prefix) return [line, ''];
  let quote: string | undefined;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quote) {
      if (char === '\\') index += 1;
      else if (char === quote) quote = undefined;
      continue;
    }
    if (char === '"' || char === '\'' || char === '`') { quote = char; continue; }
    if (line.startsWith(prefix, index)) return [line.slice(0, index), line.slice(index)];
  }
  return [line, ''];
}

function tokenizeLine(line: string, family: LanguageFamily): CodeToken[] {
  if (family === 'plain') return [{ text: line, type: 'plain' }];
  const keywords = new Set(KEYWORDS[family] ?? []);
  const [codePart, commentPart] = splitLineComment(line, family);
  const tokens: CodeToken[] = [];
  const pattern = /(\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|[A-Za-z_$][\w$]*|\s+|.)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(codePart)) !== null) {
    const text = match[1] ?? '';
    if (!text) continue;
    if (/^\s+$/.test(text)) { tokens.push({ text, type: 'plain' }); continue; }
    if (text.startsWith('/*')) { tokens.push({ text, type: 'comment' }); continue; }
    if (text.length > 1 && /^['"`]/.test(text)) { tokens.push({ text, type: 'string' }); continue; }
    if (/^\d/.test(text)) { tokens.push({ text, type: 'number' }); continue; }
    if (/^[A-Za-z_$]/.test(text)) {
      if (COMMON_LITERALS.has(text)) tokens.push({ text, type: 'literal' });
      else if (keywords.has(text.toLowerCase())) tokens.push({ text, type: 'keyword' });
      else if (TYPE_HINTS.has(text)) tokens.push({ text, type: 'type' });
      else tokens.push({ text, type: 'plain' });
      continue;
    }
    if (/^[{}()[\];,.:=+\-*/%<>!&|?@#~^]+$/.test(text)) tokens.push({ text, type: 'punctuation' });
    else tokens.push({ text, type: 'plain' });
  }
  if (commentPart) tokens.push({ text: commentPart, type: 'comment' });
  return tokens;
}

/** 按行返回 token；renderer 负责行号与复制。 */
export function highlightLines(code: string, language: string): CodeToken[][] {
  const family = familyFor(language);
  return code.split('\n').map((line) => tokenizeLine(line, family));
}
