/**
 * 侧栏会话标题的长度收敛工具。
 *
 * 纯函数：文本宽度由调用方注入，jsdom 单测可用固定字宽，真实浏览器用 canvas 按实际字体测量；
 * 这样“放不放得下”与“头尾各保留多少”是可测试的，不依赖具体 DOM 布局。
 */

export const MIDDLE_ELLIPSIS = '…';

export interface MiddleEllipsisResult {
  /** 实际渲染文本；未截断时等于原标题。 */
  text: string;
  /** 是否发生了中间省略。 */
  truncated: boolean;
}

/** 头尾各占一半，保证首尾都可辨认；不足一个字符时至少保留一个字符。 */
function composeMiddle(chars: string[], kept: number): string {
  if (kept <= 0) return MIDDLE_ELLIPSIS;
  const headCount = Math.ceil(kept / 2);
  const tailCount = kept - headCount;
  const head = chars.slice(0, headCount).join('');
  const tail = tailCount > 0 ? chars.slice(chars.length - tailCount).join('') : '';
  return `${head}${MIDDLE_ELLIPSIS}${tail}`;
}

/**
 * 将完整标题压缩为单行“头…尾”文本。
 *
 * @param title 完整标题
 * @param maxWidth 可用宽度（px）。<= 0 或非有限值时不做截断，交给浏览器布局，
 *                 避免组件挂载前/容器尚未测量时误删中间内容。
 * @param measure 文本宽度测量函数，返回值需与实际渲染宽度同口径。
 */
export function middleEllipsis(
  title: string,
  maxWidth: number,
  measure: (text: string) => number,
): MiddleEllipsisResult {
  if (!title) return { text: '', truncated: false };
  if (!Number.isFinite(maxWidth) || maxWidth <= 0) return { text: title, truncated: false };
  if (measure(title) <= maxWidth) return { text: title, truncated: false };

  // 用码点切分，避免把 emoji 等代理对截成半个字符。
  const chars = Array.from(title);
  let low = 0;
  let high = chars.length - 1;
  let best = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (measure(composeMiddle(chars, mid)) <= maxWidth) {
      best = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  // 连一个字符都放不下时仍返回省略号，由容器的 overflow: hidden 兜底。
  if (best < 0) return { text: MIDDLE_ELLIPSIS, truncated: true };
  return { text: composeMiddle(chars, best), truncated: true };
}
