import { requestComposerFocus } from '@/features/conversation/user-input';

export interface HomeReturnState {
  scrollTop: number;
}

/**
 * 首页 → 会话 → 返回首页的一次性状态。
 * 只用模块内存：不写 URL、不写 localStorage，也不持久化焦点意图。
 */
let pendingHomeReturn: HomeReturnState | null = null;

export function rememberHomeReturn(scrollTop: number): void {
  pendingHomeReturn = { scrollTop: Number.isFinite(scrollTop) ? scrollTop : 0 };
}

export function peekHomeReturn(): HomeReturnState | null {
  return pendingHomeReturn;
}

export function clearHomeReturn(): void {
  pendingHomeReturn = null;
}

/**
 * T-280：删除当前活动会话成功后旧侧栏/WorkbenchLayout 随路由卸载，不能把焦点留在 body。
 * 一次性内存意图交给首页在挂载后把焦点还给输入框（下一可操作目标）；不写 URL/存储。
 */
let pendingHomeFocusAfterDelete = false;

export function requestHomeFocusAfterDelete(): void {
  pendingHomeFocusAfterDelete = true;
}

export function consumeHomeFocusAfterDelete(): boolean {
  const pending = pendingHomeFocusAfterDelete;
  pendingHomeFocusAfterDelete = false;
  return pending;
}

export function clearHomeFocusAfterDelete(): void {
  pendingHomeFocusAfterDelete = false;
}

export type ContinuationFocusIntent = 'terminal' | 'running' | 'waiting';

export interface ContinuationEntry {
  intent: ContinuationFocusIntent;
  /** 运行中/等待回答动作对应的 Run；终态没有。 */
  runId?: string;
}

/**
 * T-20261214-203：首页 → 会话的“续接进入”意图。
 * 与一次性焦点 token 分开保存：StrictMode 的双挂载会先消耗 token 再清理定时器，
 * 导致 ChatPage 的 READY 聚焦丢失；ChatPage 用 peek 读取、挂载后再 clear，
 * 因此二次挂载仍能看到同一意图（不依赖固定延时）。
 * 同一时刻只保存最近一次进入；不写 URL/存储。
 */
let pendingContinuationEntry: ContinuationEntry | null = null;

export function peekContinuationEntry(): ContinuationEntry | null {
  return pendingContinuationEntry;
}

export function clearContinuationEntry(): void {
  pendingContinuationEntry = null;
}

/** 与 TaskComposer 的自动聚焦重试上限同量级；只用于跨路由后等最新轮渲染。 */
const RUN_FOCUS_ATTEMPT_LIMIT = 300;

function focusCandidate(runId: string): HTMLElement | null {
  const articles = document.querySelectorAll<HTMLElement>('[data-run-id]');
  let article: HTMLElement | null = null;
  articles.forEach((item) => {
    if (item.dataset.runId === runId) article = item;
  });
  if (!article) return null;
  return (article as HTMLElement).querySelector<HTMLElement>('[data-run-summary]')
    ?? (article as HTMLElement).querySelector<HTMLElement>('[role="status"]')
    ?? (article as HTMLElement);
}

/**
 * 运行中会话进入后把焦点送到最新轮状态，而不是输入框。
 * ChatPage 不提供跨页焦点事件，因此在 READY 渲染后做有界 rAF 查找：
 * - 只认 `data-run-id`，不会把焦点送到其它页面；
 * - 用户已把焦点移到别处则停止；
 * - 运行状态不是原生可聚焦元素时只补 `tabindex=-1`，不改变它的语义。
 */
function focusRunningStatus(runId: string): void {
  let attempts = 0;
  let frame: number | undefined;

  const tick = () => {
    const target = focusCandidate(runId);
    if (target) {
      const active = document.activeElement;
      if (active instanceof HTMLElement && active !== document.body && active !== target && !target.contains(active)) {
        return;
      }
      if (!target.matches('button, a, input, select, textarea, [tabindex]')) {
        target.setAttribute('tabindex', '-1');
      }
      target.focus({ preventScroll: true });
      if (document.activeElement === target) return;
    }
    attempts += 1;
    if (attempts > RUN_FOCUS_ATTEMPT_LIMIT) {
      // 运行轮一直没渲染时不要把焦点留在 body；只有会话输入框存在才回退。
      if (document.getElementById('task-input')
        && (document.activeElement === document.body || document.activeElement === null)) {
        requestComposerFocus();
      }
      return;
    }
    frame = window.requestAnimationFrame(tick);
  };

  frame = window.requestAnimationFrame(tick);
  // 页面卸载时无需清理；有界尝试会自然结束。保留引用便于将来扩展取消能力。
  void frame;
}

/**
 * 进入会话的焦点意图：
 * - terminal：READY 后焦点输入框（复用现有一次性焦点事件）；
 * - running：焦点到该运行的最新轮状态；
 * - waiting：沿用现有 HITL Dock 自动聚焦，首页不抢焦。
 */
export function requestContinuationFocus(intent: ContinuationFocusIntent, runId?: string): void {
  // 进入意图供 ChatPage READY 后交付终态焦点，并让运行中入口不自动打开检查器。
  pendingContinuationEntry = { intent, ...(runId ? { runId } : {}) };
  if (intent === 'waiting') return;
  if (intent === 'running' && runId) {
    focusRunningStatus(runId);
    return;
  }
  requestComposerFocus();
}
