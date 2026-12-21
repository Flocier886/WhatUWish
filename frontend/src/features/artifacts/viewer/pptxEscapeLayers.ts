/**
 * T-20261217-314 R4：PPTX 元素选择模式的 Esc 分层标记。
 *
 * 选择模式激活时渲染器在根节点写入 `data-pptx-selection-mode="true"`；
 * 检查器 Dialog 的 onEscapeKeyDown 先查询该标记，命中时阻止关闭检查器，
 * 让事件继续冒泡到渲染器自己的 keydown 处理（1st 清选择、2nd 退出选择）。
 * 普通（非选择模式）下不命中，Esc 仍关闭检查器。
 */
export const PPTX_SELECTION_MODE_ATTR = 'data-pptx-selection-mode';

/** 当前是否有可见的 PPTX 查看器处于元素选择模式（忽略 keep-alive 隐藏面板）。 */
export function isPptxSelectionActive(root: ParentNode | Document = document): boolean {
  if (typeof document === 'undefined') return false;
  const nodes = root.querySelectorAll<HTMLElement>(
    `[data-testid="pptx-viewer"][${PPTX_SELECTION_MODE_ATTR}="true"]`,
  );
  for (const node of nodes) {
    if (node.closest('[hidden]')) continue;
    if (node.getAttribute('aria-hidden') === 'true') continue;
    return true;
  }
  return false;
}
