/**
 * T-20261214-197：A · 就地听写。
 * 纯函数层：能力探测、错误映射、插入位置、本次会话撤销记录。
 * 这里不触碰网络/后端/DTO；Web Speech 只在浏览器内产生文本。
 */

export type VoicePhase = 'idle' | 'requesting' | 'listening' | 'completed' | 'error';

export type VoicePermissionState = 'granted' | 'denied' | 'prompt' | 'unknown';

export interface VoiceEnvironment {
  /** HTTPS 或 localhost。 */
  secureContext: boolean;
  /** window.SpeechRecognition / webkitSpeechRecognition 是否可用。 */
  speechApi: boolean;
  /** navigator.onLine !== false。 */
  online: boolean;
}

export interface VoiceErrorView {
  code: string;
  title: string;
  body: string;
  actionLabel: string;
  /** error 用 alert，warning 用 status；两者都带可读下一步。 */
  tone: 'error' | 'warning';
}

/** 本次听写插入的一条 final result；撤销时按区间移除并恢复 replacedText。 */
export interface VoiceEdit {
  start: number;
  end: number;
  insertedText: string;
  replacedText: string;
}

export interface VoiceInsertion {
  ok: true;
  value: string;
  caret: number;
  edit: VoiceEdit;
}

export interface VoiceInsertionLimit {
  ok: false;
  reason: 'limit';
}

export type VoiceInsertionResult = VoiceInsertion | VoiceInsertionLimit;

export interface VoiceRevertResult {
  value: string;
  /** 成功移除的片段数。 */
  removed: number;
  /** 至少一个片段因手动编辑无法定位；调用方必须保留内容并提示手动处理。 */
  unlocated: boolean;
  /** 第一个可定位片段的起点，用于归还光标；无片段时为 null。 */
  caret: number | null;
}

const LATIN_ALNUM = /[A-Za-z0-9]/;

function isLatinAlnum(value: string | undefined): boolean {
  return typeof value === 'string' && value.length > 0 && LATIN_ALNUM.test(value);
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

/**
 * 能力探测按 spec §2.1 的顺序：
 * 安全上下文 → Web Speech API → 输入框可用（由调用方在挂载后判断）→ 在线。
 * 权限预检是异步的，由 hook 单独处理；这里不做权限请求。
 */
export function detectVoiceEnvironment(
  win: Window | undefined = typeof window === 'undefined' ? undefined : window,
  nav: Navigator | undefined = typeof navigator === 'undefined' ? undefined : navigator,
): VoiceEnvironment {
  const candidate = win as (Window & {
    isSecureContext?: boolean;
    SpeechRecognition?: unknown;
    webkitSpeechRecognition?: unknown;
  }) | undefined;
  const speechApi = Boolean(candidate?.SpeechRecognition ?? candidate?.webkitSpeechRecognition);
  return {
    // 老浏览器缺失 isSecureContext 时按不安全处理，避免渲染点了无反应的假按钮。
    secureContext: candidate?.isSecureContext === true,
    speechApi,
    online: nav?.onLine !== false,
  };
}

/** 页面语言优先；缺失时回退 navigator.language，再回退 zh-CN。不新增语言选择器。 */
export function resolveVoiceLanguage(
  doc: Document | undefined = typeof document === 'undefined' ? undefined : document,
  nav: Navigator | undefined = typeof navigator === 'undefined' ? undefined : navigator,
): string {
  const pageLang = doc?.documentElement?.lang?.trim();
  if (pageLang) return pageLang;
  const browserLang = nav?.language?.trim();
  if (browserLang) return browserLang;
  return 'zh-CN';
}

/** 错误码映射；文案不含 transcript、音频、草稿或原始 event。 */
export function mapVoiceError(code: string | undefined): VoiceErrorView {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return {
        code: 'permission_denied', tone: 'error', title: '麦克风权限被拒绝', actionLabel: '重试',
        body: '浏览器没有允许使用麦克风。请在地址栏的网站设置中允许麦克风，然后重试；也可以继续用键盘输入。',
      };
    case 'audio-capture':
      return {
        code: 'device_error', tone: 'error', title: '没有找到可用的麦克风', actionLabel: '重试',
        body: '浏览器没有检测到麦克风设备。请连接或启用麦克风后重试；文字没有写入输入框。',
      };
    case 'network':
      return {
        code: 'service_error', tone: 'error', title: '语音识别服务不可用', actionLabel: '重试',
        body: '浏览器无法连接语音识别服务。请检查网络后重试；文字没有写入输入框。',
      };
    case 'no-speech':
      return {
        code: 'no_speech', tone: 'warning', title: '没有检测到语音', actionLabel: '重新开始',
        body: '请靠近麦克风，确认设备可用后再试；也可以继续用键盘输入。',
      };
    case 'language-not-supported':
    case 'language-unavailable':
      return {
        code: 'language_not_supported', tone: 'error', title: '不支持当前语言的语音识别', actionLabel: '关闭',
        body: '浏览器没有提供当前语言的识别能力。请改用键盘输入，或在支持的浏览器中重试。',
      };
    case 'aborted':
      return {
        code: 'interrupted', tone: 'warning', title: '听写已中断', actionLabel: '重新开始',
        body: '浏览器中断了本次听写。已经插入的文字仍保留在输入框里。',
      };
    case 'start-timeout':
      return {
        code: 'start_timeout', tone: 'error', title: '麦克风没有响应', actionLabel: '重试',
        body: '浏览器没有在 4 秒内开始识别。请检查麦克风和权限后重试。',
      };
    case 'limit':
      return {
        code: 'limit', tone: 'warning', title: '听写结果会让输入超过 8,000 字', actionLabel: '关闭',
        body: '请先删减草稿，再重新听写。',
      };
    case 'interrupted':
      return {
        code: 'interrupted', tone: 'warning', title: '听写已中断', actionLabel: '重新开始',
        body: '浏览器中断了本次听写。已经插入的文字仍保留在输入框里。',
      };
    default:
      return {
        code: 'unknown', tone: 'error', title: '语音识别失败', actionLabel: '重试',
        body: '本次听写没有写入文字。请重试，或继续用键盘输入。',
      };
  }
}

/**
 * 在光标处/选区写入 final transcript。
 * - 有选区时替换；空选区插入光标处；调用方负责无选区时传入草稿末尾。
 * - 不自动发送；拉丁字母/数字相邻时补 1 个空格，中文与标点不补。
 * - 超过上限返回 limit，不静默截断。
 */
export function computeVoiceInsertion(
  value: string,
  start: number,
  end: number,
  transcript: string,
  maxLength: number,
): VoiceInsertionResult {
  const safeStart = clamp(start, 0, value.length);
  const safeEnd = clamp(end, safeStart, value.length);
  const prefixSpace = isLatinAlnum(value[safeStart - 1]) && isLatinAlnum(transcript[0]);
  const suffixSpace = isLatinAlnum(value[safeEnd]) && isLatinAlnum(transcript[transcript.length - 1]);
  const insertedText = `${prefixSpace ? ' ' : ''}${transcript}${suffixSpace ? ' ' : ''}`;
  const nextValue = value.slice(0, safeStart) + insertedText + value.slice(safeEnd);
  if (nextValue.length > maxLength) return { ok: false, reason: 'limit' };
  return {
    ok: true,
    value: nextValue,
    caret: safeStart + insertedText.length,
    edit: {
      start: safeStart,
      end: safeStart + insertedText.length,
      insertedText,
      replacedText: value.slice(safeStart, safeEnd),
    },
  };
}

/** 从当前草稿中定位一条片段：先精确命中记录区间，再找最近的同文片段。 */
function locateInserted(value: string, edit: VoiceEdit): number {
  if (!edit.insertedText) return -1;
  if (value.slice(edit.start, edit.start + edit.insertedText.length) === edit.insertedText) return edit.start;
  let best = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  let index = value.indexOf(edit.insertedText);
  while (index !== -1) {
    const distance = Math.abs(index - edit.start);
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
    index = value.indexOf(edit.insertedText, index + 1);
  }
  return best;
}

/**
 * 撤销本次会话的插入：按起点倒序移除并恢复 replacedText。
 * 手动编辑造成的偏移用“最近同文片段”校正；若片段正文已被改掉，跳过该片段并标记 unlocated。
 * 永不整体清空草稿。
 */
export function revertVoiceEdits(value: string, edits: readonly VoiceEdit[]): VoiceRevertResult {
  let next = value;
  let removed = 0;
  let unlocated = false;
  let caret: number | null = null;
  const ordered = [...edits].sort((left, right) => right.start - left.start);
  for (const edit of ordered) {
    const index = locateInserted(next, edit);
    if (index === -1) {
      unlocated = true;
      continue;
    }
    next = next.slice(0, index) + edit.replacedText + next.slice(index + edit.insertedText.length);
    removed += 1;
    caret = caret === null ? index : Math.min(caret, index);
  }
  return { value: next, removed, unlocated, caret };
}

/** 供 aria/live 与完成提示复用的计数。 */
export function countInsertedCharacters(edits: readonly VoiceEdit[]): number {
  return edits.reduce((total, edit) => total + edit.insertedText.length, 0);
}
