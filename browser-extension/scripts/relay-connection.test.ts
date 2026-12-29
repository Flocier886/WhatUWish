import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_RECONNECT_FAILURES,
  RelayConnection,
  SOCKET_CONNECTING,
  SOCKET_CLOSED,
  SOCKET_OPEN,
  isAllowedRelayUrl,
  relaySocketUrl,
  type RelayConnectionDeps,
  type RelaySocket,
  type RelayTimers,
} from '../src/relay-connection.ts';

const pairingA = { token: 'tok-a', relayUrl: 'wss://relay-a.example/api/v1/browser/relay' };
const pairingB = { token: 'tok-b', relayUrl: 'wss://relay-b.example/api/v1/browser/relay' };

class FakeSocket implements RelaySocket {
  readyState = SOCKET_CONNECTING;
  sent: string[] = [];
  closed = false;
  onopen: ((event?: unknown) => void) | null = null;
  onclose: ((event?: unknown) => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  send(data: string): void {
    if (this.readyState !== SOCKET_OPEN) throw new Error('socket is not open');
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
    this.readyState = SOCKET_CLOSED;
  }

  triggerOpen(): void {
    this.readyState = SOCKET_OPEN;
    this.onopen?.();
  }

  triggerClose(): void {
    this.readyState = SOCKET_CLOSED;
    this.onclose?.();
  }

  triggerError(): void {
    this.onerror?.();
  }

  triggerMessage(data: string): void {
    void this.onmessage?.({ data });
  }
}

class FakeTimers implements RelayTimers {
  private current = 0;
  private nextId = 1;
  private timeouts = new Map<number, { at: number; fn: () => void }>();
  private intervals = new Map<number, { every: number; fn: () => void; next: number }>();

  now(): number {
    return this.current;
  }

  setTimeout = (fn: () => void, ms: number): unknown => {
    const id = this.nextId++;
    this.timeouts.set(id, { at: this.current + ms, fn });
    return id;
  };

  clearTimeout = (handle: unknown): void => {
    this.timeouts.delete(handle as number);
  };

  setInterval = (fn: () => void, ms: number): unknown => {
    const id = this.nextId++;
    this.intervals.set(id, { every: ms, fn, next: this.current + ms });
    return id;
  };

  clearInterval = (handle: unknown): void => {
    this.intervals.delete(handle as number);
  };

  advance(ms: number): void {
    const target = this.current + ms;
    let guard = 0;
    while (guard++ < 10_000) {
      let nextTimeout: [number, { at: number; fn: () => void }] | null = null;
      for (const entry of this.timeouts.entries()) {
        if (entry[1].at > target) continue;
        if (!nextTimeout || entry[1].at < nextTimeout[1].at) nextTimeout = entry;
      }
      if (nextTimeout) {
        const [id, timeout] = nextTimeout;
        this.timeouts.delete(id);
        this.current = timeout.at;
        timeout.fn();
        continue;
      }
      let nextInterval: [number, { every: number; fn: () => void; next: number }] | null = null;
      for (const entry of this.intervals.entries()) {
        if (entry[1].next > target) continue;
        if (!nextInterval || entry[1].next < nextInterval[1].next) nextInterval = entry;
      }
      if (nextInterval) {
        const interval = nextInterval[1];
        this.current = interval.next;
        interval.next += interval.every;
        interval.fn();
        continue;
      }
      break;
    }
    this.current = target;
  }

  pendingTimeouts(): Array<{ at: number }> {
    return [...this.timeouts.values()].sort((a, b) => a.at - b.at);
  }

  pendingTimeoutDelays(): number[] {
    return this.pendingTimeouts().map((entry) => entry.at - this.current);
  }

  pendingIntervals(): Array<{ every: number }> {
    return [...this.intervals.values()];
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flush(rounds = 12): Promise<void> {
  for (let i = 0; i < rounds; i++) await Promise.resolve();
}

interface HarnessOptions {
  pairing?: { token: string; relayUrl: string } | null;
  maxReconnectFailures?: number;
  readPairing?: () => Promise<{ token: string; relayUrl: string } | null>;
  getContextId?: () => Promise<string>;
  onMessage?: (data: string) => Promise<unknown>;
  reconnectBaseDelayMs?: number;
  reconnectMaxDelayMs?: number;
  random?: () => number;
  keepaliveIntervalMs?: number;
  livenessTimeoutMs?: number;
}

function createHarness(options: HarnessOptions = {}) {
  const timers = new FakeTimers();
  const sockets: FakeSocket[] = [];
  const logs: string[] = [];
  const onMessageCalls: string[] = [];
  let pairing = options.pairing === undefined ? pairingA : options.pairing;

  const deps: RelayConnectionDeps = {
    readPairing: options.readPairing ?? (async () => pairing),
    getContextId: options.getContextId ?? (async () => 'ctx-test'),
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    buildHello: (contextId) => ({ type: 'hello', contextId, version: 'test', compatRange: '>=0' }),
    onMessage: async (data) => {
      onMessageCalls.push(data);
      if (options.onMessage) return options.onMessage(data);
      return { id: 'cmd-1', ok: true };
    },
    log: (message) => { logs.push(message); },
    warn: (message) => { logs.push(message); },
    error: (message) => { logs.push(message); },
    timers,
    random: options.random ?? (() => 0),
    maxReconnectFailures: options.maxReconnectFailures,
    reconnectBaseDelayMs: options.reconnectBaseDelayMs,
    reconnectMaxDelayMs: options.reconnectMaxDelayMs,
    keepaliveIntervalMs: options.keepaliveIntervalMs,
    livenessTimeoutMs: options.livenessTimeoutMs,
  };

  return {
    connection: new RelayConnection(deps),
    timers,
    sockets,
    logs,
    onMessageCalls,
    setPairing(next: { token: string; relayUrl: string } | null) {
      pairing = next;
    },
  };
}

test('normal connection sends hello, keepalive ping, logs, and command results', async () => {
  const h = createHarness({
    onMessage: async (data) => {
      const parsed = JSON.parse(data) as { id: string };
      return { id: parsed.id, ok: true };
    },
  });

  await h.connection.connect();
  await flush();
  assert.equal(h.sockets.length, 1);
  const socket = h.sockets[0];
  socket.triggerOpen();
  await flush();

  let status = h.connection.getStatus();
  assert.equal(status.connected, true);
  assert.equal(status.reconnectAttempts, 0);
  assert.equal(status.needsRepair, false);

  const hello = JSON.parse(socket.sent[0]) as { type: string; contextId: string };
  assert.equal(hello.type, 'hello');
  assert.equal(hello.contextId, 'ctx-test');

  assert.equal(h.connection.send({ type: 'log', level: 'info', msg: 'hello-log' }), true);
  h.timers.advance(20_000);
  const ping = JSON.parse(socket.sent[socket.sent.length - 1]) as { type: string };
  assert.equal(ping.type, 'ping');

  const payload = JSON.stringify({ id: 'cmd-1' });
  socket.triggerMessage(payload);
  await flush();
  assert.deepEqual(h.onMessageCalls, [payload]);
  const result = JSON.parse(socket.sent[socket.sent.length - 1]) as { id: string; ok: boolean };
  assert.equal(result.id, 'cmd-1');
  assert.equal(result.ok, true);

  socket.triggerClose();
  await flush();
  status = h.connection.getStatus();
  assert.equal(status.connected, false);
  assert.equal(status.reconnectAttempts, 1);
  assert.equal(h.timers.pendingIntervals().length, 0);
  h.connection.disconnect();
});

test('concurrent connect calls coalesce into a single socket', async () => {
  const h = createHarness();
  const first = h.connection.connect();
  const second = h.connection.connect();
  await Promise.all([first, second]);
  await flush();
  assert.equal(h.sockets.length, 1);
  h.sockets[0].triggerOpen();
  await flush();
  assert.equal(h.connection.getStatus().connected, true);
});

test('pair rebuild closes CONNECTING old socket and connects new address; late old events ignored', async () => {
  const h = createHarness();
  await h.connection.connect();
  await flush();
  assert.equal(h.sockets.length, 1);
  const oldSocket = h.sockets[0];
  assert.equal(oldSocket.readyState, SOCKET_CONNECTING);

  h.setPairing(pairingB);
  const generation = h.connection.rebuild();
  let openSettled = false;
  const openPromise = h.connection.waitForOpen(generation, 5000);
  openPromise.then(() => { openSettled = true; });
  await flush();

  assert.equal(h.sockets.length, 2);
  assert.equal(oldSocket.closed, true);
  const newSocket = h.sockets[1];
  assert.equal(newSocket.url, relaySocketUrl(pairingB.relayUrl, pairingB.token));
  assert.equal(newSocket.readyState, SOCKET_CONNECTING);
  await flush();
  assert.equal(openSettled, false);

  // Late close from the discarded socket before the new one opens must not count or reconnect.
  oldSocket.triggerClose();
  await flush();
  assert.equal(h.connection.getStatus().reconnectAttempts, 0);
  assert.equal(h.connection.getStatus().reconnecting, false);

  newSocket.triggerOpen();
  assert.equal(await openPromise, true);
  const status = h.connection.getStatus();
  assert.equal(status.connected, true);
  assert.equal(status.reconnectAttempts, 0);
  assert.equal(status.needsRepair, false);

  // Late open/error/message from the discarded socket must be ignored entirely.
  const sentBefore = newSocket.sent.length;
  oldSocket.triggerOpen();
  oldSocket.triggerError();
  oldSocket.triggerMessage('{"id":"late"}');
  await flush();
  assert.equal(h.onMessageCalls.length, 0);
  assert.equal(newSocket.sent.length, sentBefore);
  assert.equal(h.sockets.length, 2);
  assert.equal(h.connection.getStatus().connected, true);
  assert.equal(h.connection.getStatus().reconnectAttempts, 0);
  assert.equal(h.timers.pendingTimeouts().length, 0);
});

test('pair rebuild clears pending old reconnect timer', async () => {
  const h = createHarness();
  await h.connection.connect();
  await flush();
  h.sockets[0].triggerOpen();
  h.sockets[0].triggerClose();
  await flush();
  assert.equal(h.connection.getStatus().reconnectAttempts, 1);
  assert.equal(h.connection.getStatus().reconnecting, true);
  assert.equal(h.timers.pendingTimeouts().length, 1);

  h.setPairing(pairingB);
  const generation = h.connection.rebuild();
  await flush();
  assert.equal(h.timers.pendingTimeouts().length, 0);
  assert.equal(h.connection.getStatus().reconnecting, false);
  assert.equal(h.sockets.length, 2);

  const openPromise = h.connection.waitForOpen(generation, 5000);
  h.sockets[1].triggerOpen();
  assert.equal(await openPromise, true);
  const status = h.connection.getStatus();
  assert.equal(status.reconnectAttempts, 0);
  assert.equal(status.needsRepair, false);
  assert.equal(status.connected, true);
});

test('pair during in-flight readPairing uses new pairing and aborts old attempt', async () => {
  const oldRead = deferred<{ token: string; relayUrl: string } | null>();
  let reads = 0;
  let current = pairingA;
  const h = createHarness({
    readPairing: () => {
      reads += 1;
      if (reads === 1) return oldRead.promise;
      return Promise.resolve(current);
    },
  });

  const oldConnect = h.connection.connect();
  await flush();
  assert.equal(h.sockets.length, 0);

  current = pairingB;
  const generation = h.connection.rebuild();
  const openPromise = h.connection.waitForOpen(generation, 5000);
  await flush();
  assert.equal(h.sockets.length, 1);
  const newSocket = h.sockets[0];
  assert.equal(newSocket.url, relaySocketUrl(pairingB.relayUrl, pairingB.token));

  oldRead.resolve(pairingA);
  await oldConnect;
  await flush();
  assert.equal(h.sockets.length, 1);
  assert.equal(h.sockets[0], newSocket);
  assert.equal(newSocket.closed, false);

  newSocket.triggerOpen();
  assert.equal(await openPromise, true);
  assert.equal(h.connection.getStatus().connected, true);
  assert.equal(h.connection.getStatus().reconnectAttempts, 0);
});

test('pair during in-flight getContextId aborts old attempt and uses new context', async () => {
  const oldContext = deferred<string>();
  let contextCalls = 0;
  let current = pairingA;
  const h = createHarness({
    readPairing: () => Promise.resolve(current),
    getContextId: () => {
      contextCalls += 1;
      if (contextCalls === 1) return oldContext.promise;
      return Promise.resolve('ctx-new');
    },
  });

  const oldConnect = h.connection.connect();
  await flush();
  assert.equal(h.sockets.length, 0);

  current = pairingB;
  const generation = h.connection.rebuild();
  const openPromise = h.connection.waitForOpen(generation, 5000);
  await flush();
  assert.equal(h.sockets.length, 1);
  const newSocket = h.sockets[0];
  assert.equal(newSocket.url, relaySocketUrl(pairingB.relayUrl, pairingB.token));

  oldContext.resolve('ctx-old');
  await oldConnect;
  await flush();
  assert.equal(h.sockets.length, 1);
  assert.equal(h.sockets[0], newSocket);

  newSocket.triggerOpen();
  assert.equal(await openPromise, true);
  const hello = JSON.parse(newSocket.sent[0]) as { type: string; contextId: string };
  assert.equal(hello.type, 'hello');
  assert.equal(hello.contextId, 'ctx-new');
});

test('repeated failures back off then stop at threshold; pair resets', async () => {
  assert.equal(MAX_RECONNECT_FAILURES, 5);
  const h = createHarness();
  await h.connection.connect();
  await flush();
  const expectedDelays = [1000, 2000, 4000, 8000];

  for (let i = 1; i <= 4; i++) {
    h.sockets[i - 1].triggerClose();
    await flush();
    const status = h.connection.getStatus();
    assert.equal(status.reconnectAttempts, i);
    assert.equal(status.needsRepair, false);
    assert.equal(status.reconnecting, true);
    assert.deepEqual(h.timers.pendingTimeoutDelays(), [expectedDelays[i - 1]]);
    h.timers.advance(expectedDelays[i - 1]);
    await flush();
    assert.equal(h.sockets.length, i + 1);
    assert.equal(h.timers.pendingTimeouts().length, 0);
  }

  h.sockets[4].triggerClose();
  await flush();
  let status = h.connection.getStatus();
  assert.equal(status.reconnectAttempts, 5);
  assert.equal(status.needsRepair, true);
  assert.equal(status.reconnecting, false);
  assert.equal(h.timers.pendingTimeouts().length, 0);
  assert.equal(typeof status.lastError, 'string');
  assert.ok(status.lastError && status.lastError.length > 0);
  assert.equal(status.lastError.includes('tok-a'), false);
  assert.equal(status.lastError.includes('relay-a.example'), false);
  assert.equal(status.lastError.includes('://'), false);

  // Keepalive connect must not retry a repaired-required address.
  await h.connection.connect();
  await flush();
  assert.equal(h.sockets.length, 5);

  // Re-pair resets counters and immediately connects to the new address.
  h.setPairing(pairingB);
  const generation = h.connection.rebuild();
  const openPromise = h.connection.waitForOpen(generation, 5000);
  await flush();
  status = h.connection.getStatus();
  assert.equal(status.reconnectAttempts, 0);
  assert.equal(status.needsRepair, false);
  assert.equal(status.lastError, undefined);
  assert.equal(h.sockets.length, 6);
  assert.equal(h.sockets[5].url, relaySocketUrl(pairingB.relayUrl, pairingB.token));
  h.sockets[5].triggerOpen();
  assert.equal(await openPromise, true);
  assert.equal(h.connection.getStatus().connected, true);
});

test('maxReconnectFailures is configurable', async () => {
  const h = createHarness({ maxReconnectFailures: 2 });
  await h.connection.connect();
  await flush();
  h.sockets[0].triggerClose();
  await flush();
  let status = h.connection.getStatus();
  assert.equal(status.reconnectAttempts, 1);
  assert.equal(status.needsRepair, false);
  assert.equal(status.reconnecting, true);
  h.timers.advance(1000);
  await flush();
  assert.equal(h.sockets.length, 2);

  h.sockets[1].triggerClose();
  await flush();
  status = h.connection.getStatus();
  assert.equal(status.reconnectAttempts, 2);
  assert.equal(status.needsRepair, true);
  assert.equal(status.reconnecting, false);
  assert.equal(h.timers.pendingTimeouts().length, 0);
});

test('disconnect clears socket, timers, attempts, needsRepair and ignores late events', async () => {
  const h = createHarness({ maxReconnectFailures: 2 });
  await h.connection.connect();
  await flush();
  h.sockets[0].triggerOpen();
  h.sockets[0].triggerClose();
  await flush();
  assert.equal(h.connection.getStatus().reconnecting, true);
  assert.equal(h.timers.pendingTimeouts().length, 1);
  const lateSocket = h.sockets[0];

  h.connection.disconnect();
  let status = h.connection.getStatus();
  assert.equal(status.connected, false);
  assert.equal(status.reconnecting, false);
  assert.equal(status.reconnectAttempts, 0);
  assert.equal(status.needsRepair, false);
  assert.equal(status.lastError, undefined);
  assert.equal(h.timers.pendingTimeouts().length, 0);
  assert.equal(h.timers.pendingIntervals().length, 0);

  h.timers.advance(60_000);
  await flush();
  assert.equal(h.sockets.length, 1);

  lateSocket.triggerOpen();
  lateSocket.triggerClose();
  await flush();
  status = h.connection.getStatus();
  assert.equal(status.connected, false);
  assert.equal(status.reconnectAttempts, 0);
  assert.equal(status.reconnecting, false);
  assert.equal(h.timers.pendingTimeouts().length, 0);

  await h.connection.connect();
  await flush();
  assert.equal(h.sockets.length, 2);
  h.sockets[1].triggerClose();
  await flush();
  h.timers.advance(1000);
  await flush();
  assert.equal(h.sockets.length, 3);
  h.sockets[2].triggerClose();
  await flush();
  assert.equal(h.connection.getStatus().needsRepair, true);

  h.connection.disconnect();
  status = h.connection.getStatus();
  assert.equal(status.needsRepair, false);
  assert.equal(status.reconnectAttempts, 0);
});

test('waitForOpen times out without treating CONNECTING as success', async () => {
  const h = createHarness();
  const generation = h.connection.rebuild();
  const openPromise = h.connection.waitForOpen(generation, 5000);
  await flush();
  assert.equal(h.sockets.length, 1);
  assert.equal(h.sockets[0].readyState, SOCKET_CONNECTING);

  h.timers.advance(4999);
  await flush();
  let settled = false;
  openPromise.then(() => { settled = true; });
  await flush();
  assert.equal(settled, false);

  h.timers.advance(1);
  assert.equal(await openPromise, false);
});

test('pong control frame updates liveness internally without dispatching or replying', async () => {
  const h = createHarness();
  await h.connection.connect();
  await flush();
  const socket = h.sockets[0];
  socket.triggerOpen();
  await flush();

  const sentBefore = socket.sent.length;
  socket.triggerMessage(JSON.stringify({ type: 'pong', ts: h.timers.now() }));
  await flush();
  assert.equal(h.onMessageCalls.length, 0);
  assert.equal(socket.sent.length, sentBefore);
  assert.equal(h.connection.getStatus().connected, true);
  assert.equal(h.connection.getStatus().reconnectAttempts, 0);

  // A normal command on the same socket still goes through onMessage.
  socket.triggerMessage(JSON.stringify({ id: 'cmd-2' }));
  await flush();
  assert.equal(h.onMessageCalls.length, 1);
  assert.equal(h.connection.getStatus().connected, true);
});

test('liveness timeout closes dead socket after 2 keepalive periods and reconnects once', async () => {
  const h = createHarness();
  await h.connection.connect();
  await flush();
  const first = h.sockets[0];
  first.triggerOpen();
  await flush();

  // One keepalive period without pong: ping sent, socket kept (no false positive).
  h.timers.advance(20_000);
  await flush();
  assert.equal(first.closed, false);
  assert.equal(h.connection.getStatus().connected, true);
  assert.equal(h.connection.getStatus().reconnectAttempts, 0);
  const lastSent = JSON.parse(first.sent[first.sent.length - 1]) as { type: string };
  assert.equal(lastSent.type, 'ping');

  // Second consecutive period without pong: socket closed, failure state machine runs.
  h.timers.advance(20_000);
  await flush();
  assert.equal(first.closed, true);
  let status = h.connection.getStatus();
  assert.equal(status.connected, false);
  assert.equal(status.reconnectAttempts, 1);
  assert.equal(status.reconnecting, true);
  assert.equal(status.needsRepair, false);
  assert.equal(h.timers.pendingIntervals().length, 0);
  assert.ok(h.logs.some((line) => line.includes('liveness timeout')));

  // Existing backoff reconnects and rebuilds; no duplicate concurrent sockets.
  h.timers.advance(1000);
  await flush();
  assert.equal(h.sockets.length, 2);
  h.sockets[1].triggerOpen();
  await flush();
  status = h.connection.getStatus();
  assert.equal(status.connected, true);
  // OPEN alone does not reset the failure streak until inbound activity proves liveness.
  assert.equal(status.reconnectAttempts, 1);
  h.sockets[1].triggerMessage(JSON.stringify({ type: 'pong', ts: h.timers.now() }));
  await flush();
  status = h.connection.getStatus();
  assert.equal(status.reconnectAttempts, 0);
  await h.connection.connect();
  await flush();
  assert.equal(h.sockets.length, 2);

  // Late onclose from the discarded socket must not count as a new failure.
  first.triggerClose();
  await flush();
  assert.equal(h.connection.getStatus().reconnectAttempts, 0);
  assert.equal(h.connection.getStatus().connected, true);
  h.connection.disconnect();
});

test('pong resets the liveness window; closing occurs after two full silent periods since last pong', async () => {
  const h = createHarness();
  await h.connection.connect();
  await flush();
  const socket = h.sockets[0];
  socket.triggerOpen();
  await flush();

  h.timers.advance(20_000); // t=20s, ping
  socket.triggerMessage(JSON.stringify({ type: 'pong', ts: h.timers.now() }));
  await flush();
  h.timers.advance(20_000); // t=40s, 20s since pong -> ping, still alive
  await flush();
  assert.equal(socket.closed, false);
  assert.equal(h.connection.getStatus().connected, true);
  assert.equal(h.onMessageCalls.length, 0);

  // No pong at t=40s or t=60s: at t=60s that is 40s since last pong -> close.
  h.timers.advance(20_000); // t=60s
  await flush();
  assert.equal(socket.closed, true);
  assert.equal(h.connection.getStatus().connected, false);
  assert.equal(h.connection.getStatus().reconnectAttempts, 1);
  assert.equal(h.onMessageCalls.length, 0);
});

test('livenessTimeoutMs is configurable and defaults to two keepalive periods', async () => {
  const custom = createHarness({ keepaliveIntervalMs: 10_000, livenessTimeoutMs: 30_000 });
  await custom.connection.connect();
  await flush();
  const customSocket = custom.sockets[0];
  customSocket.triggerOpen();
  await flush();
  custom.timers.advance(10_000);
  custom.timers.advance(10_000);
  await flush();
  assert.equal(customSocket.closed, false);
  custom.timers.advance(10_000);
  await flush();
  assert.equal(customSocket.closed, true);
  assert.equal(custom.connection.getStatus().reconnectAttempts, 1);

  const scaled = createHarness({ keepaliveIntervalMs: 1_000 });
  await scaled.connection.connect();
  await flush();
  const scaledSocket = scaled.sockets[0];
  scaledSocket.triggerOpen();
  await flush();
  scaled.timers.advance(1_000);
  await flush();
  assert.equal(scaledSocket.closed, false);
  scaled.timers.advance(1_000);
  await flush();
  assert.equal(scaledSocket.closed, true);
  assert.equal(scaled.connection.getStatus().reconnectAttempts, 1);
});

test('late pong from a discarded socket/generation is ignored and does not refresh the new connection', async () => {
  const h = createHarness();
  await h.connection.connect();
  await flush();
  const oldSocket = h.sockets[0];
  oldSocket.triggerOpen();
  await flush();

  h.timers.advance(20_000); // old connection ping
  h.setPairing(pairingB);
  const generation = h.connection.rebuild();
  const openPromise = h.connection.waitForOpen(generation, 5000);
  await flush();
  assert.equal(h.sockets.length, 2);
  const newSocket = h.sockets[1];
  newSocket.triggerOpen();
  assert.equal(await openPromise, true);

  h.timers.advance(20_000); // new connection tick at t=40s, 20s since open -> ping
  await flush();
  assert.equal(newSocket.closed, false);
  // Late pong arrives on the discarded old socket at t=40s.
  oldSocket.triggerMessage(JSON.stringify({ type: 'pong', ts: h.timers.now() }));
  await flush();
  assert.equal(h.onMessageCalls.length, 0);

  // If the late pong had refreshed the new connection, it would survive t=60s.
  h.timers.advance(20_000); // t=60s, 40s since new connection open -> close
  await flush();
  assert.equal(newSocket.closed, true);
  assert.equal(h.connection.getStatus().connected, false);
  assert.equal(h.connection.getStatus().reconnectAttempts, 1);
});

test('old backend without pong: tolerates 2 periods, reconnects, and stops at failure threshold', async () => {
  const h = createHarness({ maxReconnectFailures: 5, random: () => 0 });
  const expectedDelays = [1000, 2000, 4000, 8000];

  for (let i = 0; i < 5; i++) {
    if (i === 0) {
      await h.connection.connect();
    } else {
      h.timers.advance(expectedDelays[i - 1]);
    }
    await flush();
    assert.equal(h.sockets.length, i + 1);
    const socket = h.sockets[i];
    socket.triggerOpen();
    await flush();

    // No pong ever arrives (old backend). First period must not close the socket.
    h.timers.advance(20_000);
    await flush();
    assert.equal(socket.closed, false, `socket ${i} should survive one period without pong`);
    assert.equal(h.connection.getStatus().connected, true);

    // Second consecutive silent period closes and counts one failure.
    h.timers.advance(20_000);
    await flush();
    assert.equal(socket.closed, true, `socket ${i} should close after two silent periods`);
    const status = h.connection.getStatus();
    assert.equal(status.reconnectAttempts, i + 1);
    assert.equal(status.connected, false);
    if (i < 4) {
      assert.equal(status.needsRepair, false);
      assert.equal(status.reconnecting, true);
      assert.deepEqual(h.timers.pendingTimeoutDelays(), [expectedDelays[i]]);
    } else {
      assert.equal(status.needsRepair, true);
      assert.equal(status.reconnecting, false);
      assert.equal(h.timers.pendingTimeouts().length, 0);
      assert.equal(h.timers.pendingIntervals().length, 0);
    }
  }
  assert.equal(h.sockets.length, 5);
  assert.equal(h.onMessageCalls.length, 0);
  assert.equal(h.connection.getStatus().lastError, 'keepalive_timeout');

  // needsRepair blocks further automatic retries.
  await h.connection.connect();
  await flush();
  assert.equal(h.sockets.length, 5);
});

test('disconnect clears liveness timers and ignores late pong', async () => {
  const h = createHarness();
  await h.connection.connect();
  await flush();
  const socket = h.sockets[0];
  socket.triggerOpen();
  await flush();
  h.connection.disconnect();
  assert.equal(h.timers.pendingIntervals().length, 0);

  const sentBefore = socket.sent.length;
  socket.triggerMessage(JSON.stringify({ type: 'pong', ts: h.timers.now() }));
  await flush();
  assert.equal(h.onMessageCalls.length, 0);
  assert.equal(socket.sent.length, sentBefore);
  const status = h.connection.getStatus();
  assert.equal(status.connected, false);
  assert.equal(status.reconnectAttempts, 0);
  assert.equal(status.reconnecting, false);
});

test('explicit connect after liveness close does not create concurrent sockets with the reconnect timer', async () => {
  const h = createHarness();
  await h.connection.connect();
  await flush();
  const first = h.sockets[0];
  first.triggerOpen();
  await flush();
  h.timers.advance(40_000);
  await flush();
  assert.equal(first.closed, true);
  assert.equal(h.connection.getStatus().reconnectAttempts, 1);
  assert.equal(h.timers.pendingTimeouts().length, 1);

  // Simulate a keepalive alarm firing before the scheduled backoff reconnect.
  await h.connection.connect();
  await flush();
  assert.equal(h.sockets.length, 2);

  // The scheduled reconnect fires while the new socket is active: no third socket.
  h.timers.advance(1_000);
  await flush();
  assert.equal(h.sockets.length, 2);
  h.sockets[1].triggerOpen();
  h.sockets[1].triggerMessage(JSON.stringify({ type: 'pong', ts: h.timers.now() }));
  await flush();
  assert.equal(h.connection.getStatus().connected, true);
  assert.equal(h.connection.getStatus().reconnectAttempts, 0);
});

test('relay URL validation and token URL construction', () => {
  assert.equal(isAllowedRelayUrl('wss://relay.example/api/v1/browser/relay'), true);
  assert.equal(isAllowedRelayUrl('ws://localhost:19825/ext'), false);
  assert.equal(isAllowedRelayUrl('ws://localhost:19825/ext/'), false);
  assert.equal(isAllowedRelayUrl('http://relay.example'), false);
  assert.equal(isAllowedRelayUrl('not a url'), false);
  const built = new URL(relaySocketUrl('wss://relay.example/api/v1/browser/relay?x=1', 'tok-z'));
  assert.equal(built.searchParams.get('token'), 'tok-z');
  assert.equal(built.searchParams.get('x'), '1');
});
