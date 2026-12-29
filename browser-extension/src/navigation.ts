/**
 * Pure navigation helpers shared by background.ts and the extension tests.
 *
 * Keeping URL redaction, URL comparison, initial-tab decisions and the
 * navigate/update/wait orchestration here lets tests inject fake tab APIs
 * without loading the whole service worker (which touches `chrome.*` at
 * module load time).
 */

export type TabLike = {
  id?: number;
  url?: string;
  pendingUrl?: string;
  status?: string;
  title?: string;
};

export const NAVIGATION_REJECTED_CODE = 'navigation_rejected';
export const NAVIGATION_REJECTED_HINT =
  'The browser rejected the navigation (often because the tab was already navigating to the same URL). Retry the command or open a fresh tab.';

export class NavigationRejectedError extends Error {
  readonly errorCode = NAVIGATION_REJECTED_CODE;
  readonly errorHint = NAVIGATION_REJECTED_HINT;

  constructor(message = 'Navigation rejected') {
    super(message);
    this.name = 'NavigationRejectedError';
  }
}

/** Minimal URL normalization for same-page comparison: root slash + default port only. */
export function normalizeUrlForComparison(url?: string): string {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    if ((parsed.protocol === 'https:' && parsed.port === '443') || (parsed.protocol === 'http:' && parsed.port === '80')) {
      parsed.port = '';
    }
    const pathname = parsed.pathname === '/' ? '' : parsed.pathname;
    return `${parsed.protocol}//${parsed.host}${pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return url;
  }
}

export function isTargetUrl(currentUrl: string | undefined, targetUrl: string): boolean {
  return normalizeUrlForComparison(currentUrl) === normalizeUrlForComparison(targetUrl);
}

/** True when a tab is already loading the same target (url or pendingUrl). */
export function isLoadingSameTarget(tab: TabLike | null | undefined, targetUrl: string): boolean {
  if (!tab || tab.status !== 'loading') return false;
  return isTargetUrl(tab.url, targetUrl) || isTargetUrl(tab.pendingUrl, targetUrl);
}

/**
 * Decide what an owned tab lease / container setup should do for the initial
 * URL so we never issue a duplicate `tabs.update` while the tab is already
 * loading (or already at) the same target.
 */
export type InitialTabNavigationDecision = 'complete_no_update' | 'wait_loading_same_target' | 'update';

export function decideInitialTabNavigation(tab: TabLike, targetUrl: string): InitialTabNavigationDecision {
  if (isTargetUrl(tab.url, targetUrl)) {
    return tab.status === 'complete' ? 'complete_no_update' : 'wait_loading_same_target';
  }
  if (isLoadingSameTarget(tab, targetUrl)) return 'wait_loading_same_target';
  return 'update';
}

/**
 * Redact a URL for logs: only origin + pathname for network URLs (drops query,
 * hash and userinfo). Non-network schemes are reduced to the scheme/known blank
 * page so embedded credentials/payloads can never leak.
 */
export function redactUrlForLog(raw: string | null | undefined): string {
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (['http:', 'https:', 'ws:', 'wss:'].includes(parsed.protocol)) {
      return `${parsed.origin}${parsed.pathname}`;
    }
    if (parsed.protocol === 'about:' && parsed.pathname === 'blank') return 'about:blank';
    if (parsed.protocol === 'data:') return 'data:(redacted)';
    return `${parsed.protocol}(redacted)`;
  } catch {
    return '[invalid-url]';
  }
}

const NETWORK_URL_PATTERN = /\b(?:https?|wss?):\/\/[^\s"'<>]+/gi;
const TRAILING_PUNCTUATION = /[),.;:\]]+$/;

/**
 * Redact sensitive text before it reaches logs or error hints: strip URL
 * query/hash/userinfo, token/cookie/authorization values and Bearer headers,
 * then bound the length.
 */
export function redactTextForLog(input: unknown, maxLength = 500): string {
  let text = typeof input === 'string' ? input : String(input ?? '');
  text = text.replace(NETWORK_URL_PATTERN, (candidate) => {
    const trailing = candidate.match(TRAILING_PUNCTUATION)?.[0] ?? '';
    const core = trailing ? candidate.slice(0, -trailing.length) : candidate;
    return `${redactUrlForLog(core)}${trailing}`;
  });
  text = text.replace(/\b(authorization|cookie|set-cookie)\b\s*[:=]\s*[^\r\n]+/gi, '$1=[redacted]');
  text = text.replace(
    /("?(?:token|access_token|refresh_token|pairing_token|id_token)"?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&}]+)/gi,
    '$1[redacted]',
  );
  text = text.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/-]+=*/gi, '$1 [redacted]');
  if (text.length > maxLength) text = `${text.slice(0, maxLength)}...[truncated ${text.length} chars]`;
  return text;
}

export function describeErrorForLog(err: unknown): { name: string; message: string; stackFirstLine: string } {
  let name = 'Error';
  let message = '';
  let stackFirstLine = '';
  if (err instanceof Error) {
    name = err.name || 'Error';
    message = err.message ?? '';
    if (typeof err.stack === 'string') stackFirstLine = err.stack.split('\n')[0] ?? '';
  } else if (err && typeof err === 'object') {
    const record = err as { name?: unknown; message?: unknown };
    if (typeof record.name === 'string' && record.name) name = record.name;
    if (typeof record.message === 'string') message = record.message;
  } else {
    message = String(err ?? '');
  }
  return {
    name: redactTextForLog(name, 120),
    message: redactTextForLog(message, 300),
    stackFirstLine: redactTextForLog(stackFirstLine, 300),
  };
}

export function isNavigationRejectedError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err ?? '');
  return /navigation[ _-]?rejected/i.test(message);
}

/** Stable errorCode/errorHint for navigate failures; null when unclassified. */
export function navigationFailureDetails(err: unknown): { errorCode: string; errorHint: string } | null {
  if (isNavigationRejectedError(err)) {
    return { errorCode: NAVIGATION_REJECTED_CODE, errorHint: NAVIGATION_REJECTED_HINT };
  }
  return null;
}

export type TabUpdatedInfo = { status?: string; url?: string };
export type TabUpdatedListener = (tabId: number, info: TabUpdatedInfo, tab: TabLike) => void;

export interface TabWaitDeps {
  getTab(tabId: number): Promise<TabLike>;
  addOnUpdatedListener(listener: TabUpdatedListener): void;
  removeOnUpdatedListener(listener: TabUpdatedListener): void;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now?(): number;
}

export interface WaitForTabOptions {
  targetUrl?: string;
  beforeNormalized?: string;
  timeoutMs?: number;
  pollIntervalMs?: number;
  initialTab?: TabLike;
}

export interface TabWaitResult {
  timedOut: boolean;
  tab?: TabLike;
}

/**
 * Wait until a tab reports `status === 'complete'` (and, when a target URL is
 * given, matches the target or moved away from the pre-navigation URL).
 * Always removes its listener and clears timers on both completion and timeout.
 */
export function waitForTabNavigation(
  deps: TabWaitDeps,
  tabId: number,
  options: WaitForTabOptions = {},
): Promise<TabWaitResult> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const pollIntervalMs = options.pollIntervalMs ?? 100;
  const targetUrl = options.targetUrl;
  const beforeNormalized = options.beforeNormalized ?? '';

  const isDone = (tab: TabLike): boolean => {
    if (tab.status !== 'complete') return false;
    if (!targetUrl) return true;
    if (isTargetUrl(tab.url, targetUrl)) return true;
    return normalizeUrlForComparison(tab.url) !== beforeNormalized;
  };

  if (options.initialTab && isDone(options.initialTab)) {
    return Promise.resolve({ timedOut: false, tab: options.initialTab });
  }

  return new Promise<TabWaitResult>((resolve) => {
    let settled = false;
    let checkTimer: unknown = null;
    let timeoutTimer: unknown = null;

    const finish = (timedOut: boolean, tab?: TabLike) => {
      if (settled) return;
      settled = true;
      deps.removeOnUpdatedListener(listener);
      if (checkTimer !== null) deps.clearTimeout(checkTimer);
      if (timeoutTimer !== null) deps.clearTimeout(timeoutTimer);
      resolve({ timedOut, tab });
    };

    const listener: TabUpdatedListener = (id, info, tab) => {
      if (id !== tabId) return;
      const merged: TabLike = { ...tab, status: tab.status ?? info.status, url: tab.url ?? info.url };
      if (info.status === 'complete' && isDone(merged)) finish(false, merged);
    };
    deps.addOnUpdatedListener(listener);

    checkTimer = deps.setTimeout(async () => {
      checkTimer = null;
      try {
        const currentTab = await deps.getTab(tabId);
        if (isDone(currentTab)) finish(false, currentTab);
      } catch {
        // Tab closed while waiting; let the timeout bound settle the promise.
      }
    }, pollIntervalMs);

    timeoutTimer = deps.setTimeout(() => {
      timeoutTimer = null;
      finish(true);
    }, timeoutMs);
  });
}

export function waitForTabComplete(
  deps: TabWaitDeps,
  tabId: number,
  timeoutMs: number,
  options: { initialTab?: TabLike; pollIntervalMs?: number } = {},
): Promise<TabWaitResult> {
  return waitForTabNavigation(deps, tabId, {
    timeoutMs,
    pollIntervalMs: options.pollIntervalMs,
    initialTab: options.initialTab,
  });
}

export interface NavigationDeps extends TabWaitDeps {
  updateTab(tabId: number, props: { url: string }): Promise<unknown>;
  log?(message: string): void;
  warn?(message: string): void;
  error?(message: string): void;
}

export interface NavigateTabOptions {
  tabId: number;
  tab: TabLike;
  targetUrl: string;
  waitTimeoutMs?: number;
  pollIntervalMs?: number;
  beforeDetach?: () => Promise<void>;
}

export interface NavigateTabOutcome {
  tab: TabLike;
  timedOut: boolean;
  fastPath: boolean;
  duplicateSkipped: boolean;
  updated: boolean;
  rejectedRecovered: boolean;
}

/**
 * Navigate an existing tab to `targetUrl` without issuing a duplicate
 * `chrome.tabs.update` when it is already loading the same target. Logs are
 * already redacted before they reach console/relay.
 */
export async function navigateTabToTarget(
  deps: NavigationDeps,
  options: NavigateTabOptions,
): Promise<NavigateTabOutcome> {
  const { tabId, tab, targetUrl } = options;
  const now = deps.now ?? (() => Date.now());
  const startedAt = now();
  const targetLog = redactUrlForLog(targetUrl);
  const beforeNormalized = normalizeUrlForComparison(tab.url);

  deps.log?.(
    `[opencli] nav stage=navigate_start tabId=${tabId} status=${tab.status ?? 'unknown'} ` +
    `url=${redactUrlForLog(tab.url)} pending=${redactUrlForLog(tab.pendingUrl)} target=${targetLog}`,
  );

  if (tab.status === 'complete' && isTargetUrl(tab.url, targetUrl)) {
    deps.log?.(
      `[opencli] nav stage=navigate_fast_path tabId=${tabId} target=${targetLog} durationMs=${now() - startedAt}`,
    );
    return { tab, timedOut: false, fastPath: true, duplicateSkipped: false, updated: false, rejectedRecovered: false };
  }

  if (options.beforeDetach) await options.beforeDetach();

  let duplicateSkipped = false;
  let updated = false;
  let rejectedRecovered = false;
  let rejectedMessage = '';
  let needsWait = false;

  if (isLoadingSameTarget(tab, targetUrl)) {
    duplicateSkipped = true;
    needsWait = true;
    deps.log?.(
      `[opencli] nav stage=tabs_update_skipped_loading_same_target tabId=${tabId} status=${tab.status} ` +
      `url=${redactUrlForLog(tab.url)} pending=${redactUrlForLog(tab.pendingUrl)} target=${targetLog}`,
    );
  } else {
    const updateStartedAt = now();
    deps.log?.(`[opencli] nav stage=tabs_update_start tabId=${tabId} target=${targetLog} prevUrl=${redactUrlForLog(tab.url)}`);
    try {
      await deps.updateTab(tabId, { url: targetUrl });
      updated = true;
      needsWait = true;
      deps.log?.(
        `[opencli] nav stage=tabs_update_done tabId=${tabId} target=${targetLog} durationMs=${now() - updateStartedAt}`,
      );
    } catch (err) {
      const details = describeErrorForLog(err);
      deps.error?.(
        `[opencli] nav stage=tabs_update_failed tabId=${tabId} target=${targetLog} ` +
        `error=${details.name}: ${details.message} stack=${details.stackFirstLine} durationMs=${now() - updateStartedAt}`,
      );
      if (isNavigationRejectedError(err)) {
        let current: TabLike | null = null;
        try {
          current = await deps.getTab(tabId);
        } catch {
          current = null;
        }
        if (current && isLoadingSameTarget(current, targetUrl)) {
          rejectedRecovered = true;
          rejectedMessage = err instanceof Error ? err.message : String(err ?? '');
          needsWait = true;
          deps.warn?.(
            `[opencli] nav stage=tabs_update_rejected_but_loading_same_target tabId=${tabId} status=${current.status} ` +
            `url=${redactUrlForLog(current.url)} pending=${redactUrlForLog(current.pendingUrl)} target=${targetLog}`,
          );
        } else {
          throw new NavigationRejectedError(rejectedMessage || 'Navigation rejected');
        }
      } else {
        throw err;
      }
    }
  }

  let timedOut = false;
  if (needsWait) {
    const waitStartedAt = now();
    deps.log?.(
      `[opencli] nav stage=navigate_wait_start tabId=${tabId} target=${targetLog} ` +
      `duplicateSkipped=${duplicateSkipped} rejectedRecovered=${rejectedRecovered} timeoutMs=${options.waitTimeoutMs ?? 15_000}`,
    );
    const wait = await waitForTabNavigation(deps, tabId, {
      targetUrl,
      beforeNormalized,
      timeoutMs: options.waitTimeoutMs,
      pollIntervalMs: options.pollIntervalMs,
    });
    timedOut = wait.timedOut;
    const result = timedOut ? 'timeout' : 'complete';
    if (timedOut) {
      deps.warn?.(
        `[opencli] nav stage=navigate_wait_done tabId=${tabId} result=${result} target=${targetLog} durationMs=${now() - waitStartedAt}`,
      );
    } else {
      deps.log?.(
        `[opencli] nav stage=navigate_wait_done tabId=${tabId} result=${result} target=${targetLog} durationMs=${now() - waitStartedAt}`,
      );
    }
    if (rejectedRecovered && timedOut) {
      // The update was rejected and the in-flight load did not finish within
      // the bounded wait: surface the rejection instead of swallowing it.
      throw new NavigationRejectedError(rejectedMessage || 'Navigation rejected');
    }
  }

  const finalTab = await deps.getTab(tabId);
  return {
    tab: finalTab,
    timedOut,
    fastPath: false,
    duplicateSkipped,
    updated,
    rejectedRecovered,
  };
}
