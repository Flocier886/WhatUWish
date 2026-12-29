import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NAVIGATION_REJECTED_CODE,
  NAVIGATION_REJECTED_HINT,
  NavigationRejectedError,
  decideInitialTabNavigation,
  isLoadingSameTarget,
  navigationFailureDetails,
  navigateTabToTarget,
  redactTextForLog,
  redactUrlForLog,
  waitForTabNavigation,
  type NavigationDeps,
  type TabLike,
  type TabUpdatedListener,
  type TabWaitDeps,
} from '../src/navigation.ts';

const SECRET_TOKEN = 'tok-secret-xyz';
const TARGET_WITH_QUERY = `https://www.bilibili.com/search?keyword=secret&token=${SECRET_TOKEN}#frag`;

class FakeTimers {
  private current = 0;
  private nextId = 1;
  private timeouts = new Map<number, { at: number; fn: () => void }>();

  now = (): number => this.current;

  setTimeout = (fn: () => void, ms: number): unknown => {
    const id = this.nextId++;
    this.timeouts.set(id, { at: this.current + ms, fn });
    return id;
  };

  clearTimeout = (handle: unknown): void => {
    this.timeouts.delete(handle as number);
  };

  advance(ms: number): void {
    const target = this.current + ms;
    let guard = 0;
    while (guard++ < 1000) {
      let next: [number, { at: number; fn: () => void }] | null = null;
      for (const entry of this.timeouts.entries()) {
        if (entry[1].at > target) continue;
        if (!next || entry[1].at < next[1].at) next = entry;
      }
      if (!next) break;
      const [id, timeout] = next;
      this.timeouts.delete(id);
      this.current = timeout.at;
      timeout.fn();
    }
    this.current = target;
  }

  pendingTimeouts(): number {
    return this.timeouts.size;
  }
}

async function flush(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) await Promise.resolve();
}

function createFakeChrome(initialTab: TabLike) {
  const timers = new FakeTimers();
  const listeners = new Set<TabUpdatedListener>();
  let tab: TabLike = { ...initialTab };
  const logs: string[] = [];
  const updates: Array<{ tabId: number; url: string }> = [];
  let updateError: unknown = null;
  let updateHook: ((tabId: number, url: string) => void) | null = null;

  const waitDeps: TabWaitDeps = {
    getTab: async () => ({ ...tab }),
    addOnUpdatedListener: (listener) => { listeners.add(listener); },
    removeOnUpdatedListener: (listener) => { listeners.delete(listener); },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    now: timers.now,
  };

  const navDeps: NavigationDeps = {
    ...waitDeps,
    updateTab: async (tabId, props) => {
      updates.push({ tabId, url: props.url });
      if (updateHook) updateHook(tabId, props.url);
      if (updateError) throw updateError;
      tab = { ...tab, url: props.url, pendingUrl: props.url, status: 'loading' };
      return { ...tab };
    },
    log: (message) => { logs.push(message); },
    warn: (message) => { logs.push(message); },
    error: (message) => { logs.push(message); },
  };

  return {
    timers,
    listeners,
    logs,
    updates,
    waitDeps,
    navDeps,
    getTab: () => ({ ...tab }),
    setTab(next: TabLike) { tab = { ...next }; },
    failUpdate(err: unknown) { updateError = err; },
    onUpdate(fn: ((tabId: number, url: string) => void) | null) { updateHook = fn; },
    emitUpdated(tabId: number, info: { status?: string; url?: string }, nextTab: TabLike) {
      tab = { ...nextTab };
      for (const listener of [...listeners]) listener(tabId, info, { ...nextTab });
    },
  };
}

test('log redaction strips query, hash, userinfo, token, cookie and authorization values', () => {
  assert.equal(
    redactUrlForLog(`https://user:pass@example.com:8443/a/b?token=${SECRET_TOKEN}&x=1#frag`),
    'https://example.com:8443/a/b',
  );
  assert.equal(redactUrlForLog(`wss://relay.example/ws?token=${SECRET_TOKEN}`), 'wss://relay.example/ws');
  assert.equal(redactUrlForLog('about:blank'), 'about:blank');
  assert.equal(redactUrlForLog('data:text/html,secret'), 'data:(redacted)');
  assert.equal(redactUrlForLog(undefined), '');

  const text = redactTextForLog(
    `navigate https://site.test/p?token=${SECRET_TOKEN}#h\n` +
    `cookie=session=abc\nAuthorization: Bearer ${SECRET_TOKEN}\n` +
    `{"token":"${SECRET_TOKEN}"} done`,
  );
  assert.ok(text.includes('https://site.test/p'));
  assert.equal(text.includes(SECRET_TOKEN), false);
  assert.equal(text.includes('?token'), false);
  assert.equal(text.includes('#h'), false);
  assert.equal(text.includes('session=abc'), false);
  assert.equal(text.includes('Bearer'), false);
  assert.equal(redactTextForLog(`Bearer ${SECRET_TOKEN}`), 'Bearer [redacted]');
  assert.ok(text.length < 500);
  assert.ok(redactTextForLog('x'.repeat(1000), 50).length < 120);
});

test('initial tab decision avoids duplicate update for complete or loading same target', () => {
  const target = 'https://www.bilibili.com/';
  assert.equal(decideInitialTabNavigation({ status: 'complete', url: target }, target), 'complete_no_update');
  assert.equal(decideInitialTabNavigation({ status: 'loading', url: target }, target), 'wait_loading_same_target');
  assert.equal(
    decideInitialTabNavigation({ status: 'loading', url: 'about:blank', pendingUrl: target }, target),
    'wait_loading_same_target',
  );
  assert.equal(
    decideInitialTabNavigation({ status: 'loading', url: 'https://other.example/', pendingUrl: 'https://other.example/' }, target),
    'update',
  );
  assert.equal(decideInitialTabNavigation({ status: 'complete', url: 'https://other.example/' }, target), 'update');
  assert.equal(isLoadingSameTarget({ status: 'loading', pendingUrl: target }, target), true);
  assert.equal(isLoadingSameTarget({ status: 'complete', url: target }, target), false);
});

test('new owned container first navigation to startUrl does not duplicate tabs.update and succeeds', async () => {
  // windows.create(url=target) already started loading the target; the lease
  // decides to wait instead of issuing another tabs.update.
  const target = 'https://www.bilibili.com/';
  const h = createFakeChrome({ id: 7, status: 'loading', url: target, pendingUrl: target, windowId: 3 });
  const initial = h.getTab();
  assert.equal(decideInitialTabNavigation(initial, target), 'wait_loading_same_target');

  const navPromise = navigateTabToTarget(h.navDeps, {
    tabId: 7,
    tab: initial,
    targetUrl: target,
    waitTimeoutMs: 15_000,
  });
  await flush();
  assert.equal(h.updates.length, 0);

  h.emitUpdated(7, { status: 'complete' }, { id: 7, status: 'complete', url: target, title: 'Bilibili', windowId: 3 });
  const outcome = await navPromise;
  assert.equal(h.updates.length, 0);
  assert.equal(outcome.duplicateSkipped, true);
  assert.equal(outcome.timedOut, false);
  assert.equal(outcome.fastPath, false);
  assert.equal(outcome.tab.url, target);
  assert.ok(h.logs.some((line) => line.includes('stage=tabs_update_skipped_loading_same_target')));
  assert.ok(h.logs.some((line) => line.includes('stage=navigate_wait_done') && line.includes('result=complete')));
  assert.equal(h.timers.pendingTimeouts(), 0);
});

test('handleNavigate on a tab loading the same target waits instead of a second tabs.update; logs are redacted', async () => {
  const h = createFakeChrome({
    id: 11,
    status: 'loading',
    url: TARGET_WITH_QUERY,
    pendingUrl: TARGET_WITH_QUERY,
    windowId: 4,
  });
  const navPromise = navigateTabToTarget(h.navDeps, {
    tabId: 11,
    tab: h.getTab(),
    targetUrl: TARGET_WITH_QUERY,
    waitTimeoutMs: 15_000,
  });
  await flush();
  assert.equal(h.updates.length, 0);

  h.emitUpdated(
    11,
    { status: 'complete' },
    { id: 11, status: 'complete', url: TARGET_WITH_QUERY, title: 'Search', windowId: 4 },
  );
  const outcome = await navPromise;
  assert.equal(outcome.duplicateSkipped, true);
  assert.equal(outcome.timedOut, false);
  assert.equal(h.updates.length, 0);

  const joined = h.logs.join('\n');
  assert.ok(joined.includes('https://www.bilibili.com/search'));
  assert.equal(joined.includes(SECRET_TOKEN), false);
  assert.equal(joined.includes('keyword=secret'), false);
  assert.equal(joined.includes('?'), false);
  assert.equal(joined.includes('#frag'), false);
});

test('loading same target that never completes returns timedOut after bounded wait without updating', async () => {
  const target = 'https://www.bilibili.com/';
  const h = createFakeChrome({ id: 12, status: 'loading', url: target, pendingUrl: target });
  const navPromise = navigateTabToTarget(h.navDeps, {
    tabId: 12,
    tab: h.getTab(),
    targetUrl: target,
    waitTimeoutMs: 15_000,
  });
  await flush();
  h.timers.advance(15_000);
  await flush();
  const outcome = await navPromise;
  assert.equal(outcome.timedOut, true);
  assert.equal(h.updates.length, 0);
  assert.equal(h.listeners.size, 0);
  assert.ok(h.logs.some((line) => line.includes('stage=navigate_wait_done') && line.includes('result=timeout')));
});

test('tabs.update throwing Navigation rejected returns structured failure with readable message and redacted log', async () => {
  const h = createFakeChrome({ id: 21, status: 'complete', url: 'https://old.example/', windowId: 2 });
  const rejectedMessage = `Navigation rejected at https://old.example/x?token=${SECRET_TOKEN}`;
  h.failUpdate(new Error(rejectedMessage));

  await assert.rejects(
    navigateTabToTarget(h.navDeps, {
      tabId: 21,
      tab: h.getTab(),
      targetUrl: TARGET_WITH_QUERY,
      waitTimeoutMs: 15_000,
    }),
    (err: unknown) => {
      assert.ok(err instanceof NavigationRejectedError);
      assert.ok(err.message.includes('Navigation rejected'));
      const details = navigationFailureDetails(err);
      assert.deepEqual(details, {
        errorCode: NAVIGATION_REJECTED_CODE,
        errorHint: NAVIGATION_REJECTED_HINT,
      });
      return true;
    },
  );

  assert.equal(h.updates.length, 1);
  assert.equal(h.updates[0].url, TARGET_WITH_QUERY);
  const joined = h.logs.join('\n');
  assert.ok(joined.includes('stage=tabs_update_failed'));
  assert.ok(joined.includes('Error: Navigation rejected'));
  assert.ok(joined.includes('stack='));
  assert.ok(joined.includes('target=https://www.bilibili.com/search'));
  assert.equal(joined.includes(SECRET_TOKEN), false);
  assert.equal(joined.includes('keyword=secret'), false);
});

test('Navigation rejected while the tab is still loading the same target waits and recovers', async () => {
  const target = 'https://www.bilibili.com/';
  const h = createFakeChrome({ id: 22, status: 'complete', url: 'https://old.example/', windowId: 2 });
  h.failUpdate(new Error('Navigation rejected'));
  // Simulate the browser already navigating the tab to the target despite rejecting update.
  h.onUpdate(() => {
    h.setTab({ id: 22, status: 'loading', url: target, pendingUrl: target, windowId: 2 });
  });

  const navPromise = navigateTabToTarget(h.navDeps, {
    tabId: 22,
    tab: h.getTab(),
    targetUrl: target,
    waitTimeoutMs: 5_000,
  });
  await flush();
  assert.equal(h.updates.length, 1);
  assert.ok(h.logs.some((line) => line.includes('stage=tabs_update_rejected_but_loading_same_target')));

  h.emitUpdated(22, { status: 'complete' }, { id: 22, status: 'complete', url: target, title: 'Bilibili', windowId: 2 });
  const outcome = await navPromise;
  assert.equal(outcome.rejectedRecovered, true);
  assert.equal(outcome.timedOut, false);
  assert.equal(outcome.tab.url, target);
});

test('Navigation rejected while loading same target that never completes is not swallowed', async () => {
  const target = 'https://www.bilibili.com/';
  const h = createFakeChrome({ id: 23, status: 'complete', url: 'https://old.example/' });
  h.failUpdate(new Error('Navigation rejected'));
  h.onUpdate(() => {
    h.setTab({ id: 23, status: 'loading', url: target, pendingUrl: target });
  });

  const navPromise = navigateTabToTarget(h.navDeps, {
    tabId: 23,
    tab: h.getTab(),
    targetUrl: target,
    waitTimeoutMs: 5_000,
  });
  await flush();
  h.timers.advance(5_000);
  await flush();
  await assert.rejects(navPromise, (err: unknown) => {
    assert.ok(err instanceof NavigationRejectedError);
    assert.equal(navigationFailureDetails(err)?.errorCode, NAVIGATION_REJECTED_CODE);
    return true;
  });
});

test('normal navigation to a different URL updates once, waits for complete and logs redacted URLs', async () => {
  const h = createFakeChrome({ id: 31, status: 'complete', url: 'https://old.example/?token=old-secret#old', windowId: 1 });
  const navPromise = navigateTabToTarget(h.navDeps, {
    tabId: 31,
    tab: h.getTab(),
    targetUrl: TARGET_WITH_QUERY,
    waitTimeoutMs: 15_000,
  });
  await flush();
  assert.equal(h.updates.length, 1);
  assert.equal(h.updates[0].url, TARGET_WITH_QUERY);
  h.emitUpdated(
    31,
    { status: 'complete' },
    { id: 31, status: 'complete', url: TARGET_WITH_QUERY, title: 'Search', windowId: 1 },
  );
  const outcome = await navPromise;
  assert.equal(outcome.updated, true);
  assert.equal(outcome.timedOut, false);
  assert.equal(outcome.duplicateSkipped, false);
  const joined = h.logs.join('\n');
  assert.ok(joined.includes('stage=tabs_update_start'));
  assert.ok(joined.includes('stage=tabs_update_done'));
  assert.equal(joined.includes('old-secret'), false);
  assert.equal(joined.includes(SECRET_TOKEN), false);
  assert.equal(joined.includes('?token'), false);
});

test('waitForTabNavigation removes its listener and clears timers on timeout', async () => {
  const timers = new FakeTimers();
  const listeners = new Set<TabUpdatedListener>();
  const deps: TabWaitDeps = {
    getTab: async () => ({ id: 1, status: 'loading', url: 'https://slow.example/' }),
    addOnUpdatedListener: (listener) => { listeners.add(listener); },
    removeOnUpdatedListener: (listener) => { listeners.delete(listener); },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    now: timers.now,
  };
  const promise = waitForTabNavigation(deps, 1, { targetUrl: 'https://slow.example/', timeoutMs: 1_000 });
  await flush();
  assert.equal(listeners.size, 1);
  timers.advance(1_000);
  const result = await promise;
  assert.equal(result.timedOut, true);
  assert.equal(listeners.size, 0);
  assert.equal(timers.pendingTimeouts(), 0);
});
