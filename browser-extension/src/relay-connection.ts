/**
 * Relay connection state machine.
 *
 * Owns the WebSocket to the WhatUWish relay: pairing reads, connection
 * generation/cancellation, exponential reconnect backoff, keepalive, and the
 * "needs repair" state after repeated failures.
 *
 * Every connect attempt and every socket callback is bound to a generation.
 * Forcing a rebuild (pairing/address change) bumps the generation first, which
 * invalidates in-flight attempts and late open/close/error/message events from
 * discarded sockets, then immediately opens a fresh socket with the latest
 * stored pairing.
 */

export const MAX_RECONNECT_FAILURES = 5;
export const RECONNECT_BASE_DELAY_MS = 1000;
export const RECONNECT_MAX_DELAY_MS = 15000;
export const DEFAULT_KEEPALIVE_INTERVAL_MS = 20_000;

export const SOCKET_CONNECTING = 0;
export const SOCKET_OPEN = 1;
export const SOCKET_CLOSING = 2;
export const SOCKET_CLOSED = 3;

export interface RelaySocket {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen: ((event?: unknown) => void) | null;
  onclose: ((event?: unknown) => void) | null;
  onerror: ((event?: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
}

export interface RelayTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
  now(): number;
}

export interface RelayConnectionDeps {
  readPairing(): Promise<{ token: string; relayUrl: string } | null>;
  getContextId(): Promise<string>;
  createSocket(url: string): RelaySocket;
  buildHello(contextId: string): unknown;
  onMessage(data: string): Promise<unknown>;
  log?(message: string): void;
  warn?(message: string): void;
  error?(message: string, err?: unknown): void;
  timers?: RelayTimers;
  random?: () => number;
  maxReconnectFailures?: number;
  reconnectBaseDelayMs?: number;
  reconnectMaxDelayMs?: number;
  keepaliveIntervalMs?: number;
  /**
   * Maximum time without inbound activity (any frame, including `pong`) on the
   * current OPEN socket before it is treated as half-open/dead and closed.
   * Defaults to 2 * keepaliveIntervalMs (40s at the default 20s ping).
   */
  livenessTimeoutMs?: number;
}

export interface RelayConnectionStatus {
  connected: boolean;
  reconnecting: boolean;
  reconnectAttempts: number;
  needsRepair: boolean;
  lastError?: string;
}

const defaultTimers: RelayTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
  now: () => Date.now(),
};

export function relaySocketUrl(relayUrl: string, token: string): string {
  const url = new URL(relayUrl);
  url.searchParams.set('token', token);
  return url.toString();
}

export function isAllowedRelayUrl(relayUrl: string): boolean {
  try {
    const url = new URL(relayUrl);
    if (url.protocol !== 'ws:' && url.protocol !== 'wss:') return false;
    return !(url.port === '19825' && (url.pathname === '/ext' || url.pathname === '/ext/'));
  } catch {
    return false;
  }
}

type OpenWaiter = {
  generation: number;
  finish: (ok: boolean) => void;
};

export class RelayConnection {
  private socket: RelaySocket | null = null;
  private generation = 0;
  private reconnectTimer: unknown = null;
  private reconnectAttempts = 0;
  private needsRepair = false;
  private lastError: string | undefined;
  private connectInFlight: Promise<void> | null = null;
  private keepaliveTimer: unknown = null;
  private keepaliveSocket: RelaySocket | null = null;
  /** Last inbound frame (pong or any command/result) on the current socket. */
  private lastInboundAt: number | null = null;
  /** Last pong control frame on the current socket. */
  private lastPongAt: number | null = null;
  /**
   * True after a liveness timeout until the next socket proves it is alive
   * with an inbound frame. Prevents a half-open/old-backend reconnect from
   * resetting the failure counter on mere WebSocket OPEN, so repeated liveness
   * failures still escalate through the backoff/needsRepair state machine.
   */
  private pendingLivenessFailure = false;
  private openWaiters: OpenWaiter[] = [];
  private readonly deps: RelayConnectionDeps;
  private readonly timers: RelayTimers;
  private readonly random: () => number;
  private readonly maxReconnectFailures: number;
  private readonly reconnectBaseDelayMs: number;
  private readonly reconnectMaxDelayMs: number;
  private readonly keepaliveIntervalMs: number;
  private readonly livenessTimeoutMs: number;

  constructor(deps: RelayConnectionDeps) {
    this.deps = deps;
    this.timers = deps.timers ?? defaultTimers;
    this.random = deps.random ?? Math.random;
    this.maxReconnectFailures = deps.maxReconnectFailures ?? MAX_RECONNECT_FAILURES;
    this.reconnectBaseDelayMs = deps.reconnectBaseDelayMs ?? RECONNECT_BASE_DELAY_MS;
    this.reconnectMaxDelayMs = deps.reconnectMaxDelayMs ?? RECONNECT_MAX_DELAY_MS;
    this.keepaliveIntervalMs = deps.keepaliveIntervalMs ?? DEFAULT_KEEPALIVE_INTERVAL_MS;
    this.livenessTimeoutMs = deps.livenessTimeoutMs ?? this.keepaliveIntervalMs * 2;
  }

  private isSocketActive(socket: RelaySocket | null = this.socket): boolean {
    return socket?.readyState === SOCKET_OPEN || socket?.readyState === SOCKET_CONNECTING;
  }

  /**
   * Normal connection path. Coalesces concurrent callers and does nothing when
   * a socket is already OPEN/CONNECTING or the address needs repair (so the
   * keepalive alarm cannot restart an infinite retry loop).
   */
  connect(): Promise<void> {
    if (this.needsRepair) return Promise.resolve();
    if (this.isSocketActive()) return Promise.resolve();
    if (this.connectInFlight) return this.connectInFlight;
    return this.startConnect(this.generation);
  }

  private startConnect(generation: number): Promise<void> {
    if (this.connectInFlight) return this.connectInFlight;
    const attempt = this.connectAttempt(generation);
    let tracked: Promise<void>;
    tracked = attempt.finally(() => {
      if (this.connectInFlight === tracked) this.connectInFlight = null;
    });
    this.connectInFlight = tracked;
    return tracked;
  }

  /**
   * Force a fresh connection for the latest stored pairing. Bumps generation
   * before closing the old socket so its callbacks and any in-flight attempt
   * become stale, clears timers/counters, and starts a new socket immediately.
   * Returns the new generation for `waitForOpen`.
   */
  rebuild(): number {
    this.generation += 1;
    const generation = this.generation;
    this.clearReconnectTimer();
    this.connectInFlight = null;
    this.discardSocket();
    this.resetCounters();
    this.rejectAllOpenWaiters();
    void this.startConnect(generation);
    return generation;
  }

  private async connectAttempt(generation: number): Promise<void> {
    if (generation !== this.generation) return;
    if (this.needsRepair) return;
    if (this.isSocketActive()) return;

    let pairing: { token: string; relayUrl: string } | null;
    try {
      pairing = await this.deps.readPairing();
    } catch {
      if (generation !== this.generation) return;
      this.recordFailure('pairing_read_failed');
      return;
    }
    if (generation !== this.generation) return;
    if (this.needsRepair) return;
    if (!pairing) return;
    if (this.isSocketActive()) return;

    let contextId: string;
    try {
      contextId = await this.deps.getContextId();
    } catch {
      if (generation !== this.generation) return;
      this.recordFailure('connection_failed');
      return;
    }
    if (generation !== this.generation) return;
    if (this.needsRepair) return;
    if (this.isSocketActive()) return;

    let thisWs: RelaySocket;
    try {
      thisWs = this.deps.createSocket(relaySocketUrl(pairing.relayUrl, pairing.token));
    } catch {
      if (generation !== this.generation) return;
      this.recordFailure('connection_failed');
      return;
    }
    this.socket = thisWs;

    thisWs.onopen = () => {
      if (generation !== this.generation || this.socket !== thisWs) return;
      this.deps.log?.('[opencli] Connected to WhatUWish relay');
      if (!this.pendingLivenessFailure) {
        // Fresh connection path keeps the historical reset-on-open behavior.
        this.resetCounters();
      }
      this.clearReconnectTimer();
      // Liveness baseline: an OPEN socket is considered live until the timeout
      // elapses without any inbound frame (pong or command/result).
      this.lastInboundAt = this.timers.now();
      this.lastPongAt = null;
      // Send version + compatibility range so the daemon can report mismatches to the CLI.
      this.safeSend(thisWs, this.deps.buildHello(contextId));
      // Application-level keepalive. Chrome (116+) extends the service worker's
      // lifetime on WebSocket ACTIVITY — an idle OPEN socket does not count, so
      // without this the worker lives on a knife-edge between the 30s idle kill
      // and the 30s keepalive alarm. The daemon ignores `ping` messages and
      // replies with `{type:'pong'}` (consumed below as a control frame).
      this.startKeepalive(thisWs);
      this.resolveOpenWaiters(generation, true);
    };

    thisWs.onmessage = async (event) => {
      if (generation !== this.generation || this.socket !== thisWs) return;
      const raw = String(event.data);
      // Any inbound frame on the current socket proves liveness.
      this.lastInboundAt = this.timers.now();
      this.markAlive();
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(raw);
      } catch {
        // Non-JSON payloads still fall through to the command handler.
      }
      if (parsed && typeof parsed === 'object' && (parsed as { type?: unknown }).type === 'pong') {
        // Control frame: consumed internally, never dispatched as a command
        // and never answered with a result.
        this.lastPongAt = this.timers.now();
        return;
      }
      try {
        const result = await this.deps.onMessage(raw);
        // The socket may have been replaced while a long command ran. Deliver
        // the result on the freshest open socket — the daemon correlates by id,
        // and the journal replays it if this delivery is lost too.
        const target = this.socket && this.socket.readyState === SOCKET_OPEN ? this.socket : thisWs;
        this.safeSend(target, result);
      } catch (err) {
        this.deps.error?.('[opencli] Message handling error:', err);
      }
    };

    thisWs.onclose = () => {
      this.handleSocketClosed(generation, thisWs, 'socket_closed');
    };

    thisWs.onerror = () => {
      if (generation !== this.generation || this.socket !== thisWs) return;
      try { thisWs.close(); } catch { /* ignore */ }
    };
  }

  /**
   * Wait until this generation's socket reaches OPEN. Resolves false when the
   * socket closes/fails first, the generation is superseded, or the timeout
   * elapses; CONNECTING is never treated as success.
   */
  waitForOpen(generation: number, timeoutMs = 5000): Promise<boolean> {
    if (generation !== this.generation) return Promise.resolve(false);
    if (this.socket && this.socket.readyState === SOCKET_OPEN) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      let settled = false;
      let timer: unknown = null;
      const waiter: OpenWaiter = {
        generation,
        finish: (ok: boolean) => {
          if (settled) return;
          settled = true;
          if (timer !== null) this.timers.clearTimeout(timer);
          this.openWaiters = this.openWaiters.filter((entry) => entry !== waiter);
          resolve(ok);
        },
      };
      timer = this.timers.setTimeout(() => waiter.finish(false), timeoutMs);
      this.openWaiters.push(waiter);
    });
  }

  private resolveOpenWaiters(generation: number, ok: boolean): void {
    for (const waiter of [...this.openWaiters]) {
      if (waiter.generation === generation) waiter.finish(ok);
    }
  }

  private rejectAllOpenWaiters(): void {
    for (const waiter of [...this.openWaiters]) waiter.finish(false);
  }

  /**
   * Disconnect intentionally: clear pairing timers, close the socket, reset
   * failure/needsRepair state, and invalidate late callbacks.
   */
  disconnect(): void {
    this.generation += 1;
    this.clearReconnectTimer();
    this.connectInFlight = null;
    this.discardSocket();
    this.resetCounters();
    this.rejectAllOpenWaiters();
  }

  private discardSocket(): void {
    const socket = this.socket;
    this.socket = null;
    this.lastInboundAt = null;
    this.lastPongAt = null;
    if (!socket) return;
    this.stopKeepalive(socket);
    try { socket.close(); } catch { /* ignore */ }
  }

  /**
   * Single close/failure path shared by `onclose` and the liveness watchdog.
   * Guarded by generation + socket identity so late callbacks from a discarded
   * socket can never affect the current connection.
   */
  private handleSocketClosed(generation: number, socket: RelaySocket, summary: string): void {
    if (generation !== this.generation || this.socket !== socket) return;
    this.stopKeepalive(socket);
    this.deps.log?.(
      summary === 'keepalive_timeout'
        ? '[opencli] Relay liveness timeout; closing dead connection'
        : '[opencli] Disconnected from daemon',
    );
    this.socket = null;
    this.lastInboundAt = null;
    this.lastPongAt = null;
    this.pendingLivenessFailure = summary === 'keepalive_timeout';
    this.resolveOpenWaiters(generation, false);
    this.recordFailure(summary);
  }

  /** Inbound traffic proves the connection is actually alive; clear failure streak. */
  private markAlive(): void {
    if (this.pendingLivenessFailure || this.reconnectAttempts > 0 || this.lastError !== undefined) {
      this.reconnectAttempts = 0;
      this.lastError = undefined;
      this.needsRepair = false;
      this.pendingLivenessFailure = false;
    }
  }

  private resetCounters(): void {
    this.reconnectAttempts = 0;
    this.needsRepair = false;
    this.lastError = undefined;
    this.pendingLivenessFailure = false;
  }

  /**
   * Record one consecutive failure. Reaches needsRepair at the configured
   * threshold and stops scheduling reconnects; `lastError` is always a stable
   * non-sensitive summary (never a token or tokenized URL).
   */
  private recordFailure(summary: string): void {
    if (this.needsRepair) return;
    this.lastError = summary;
    this.resolveOpenWaiters(this.generation, false);
    if (this.reconnectAttempts + 1 >= this.maxReconnectFailures) {
      this.reconnectAttempts = this.maxReconnectFailures;
      this.needsRepair = true;
      this.clearReconnectTimer();
      return;
    }
    const delay = this.nextReconnectDelayMs();
    this.reconnectAttempts += 1;
    this.scheduleReconnectTimer(delay);
  }

  send(payload: unknown): boolean {
    return this.safeSend(this.socket, payload);
  }

  getStatus(): RelayConnectionStatus {
    return {
      connected: this.socket?.readyState === SOCKET_OPEN,
      reconnecting: this.reconnectTimer !== null,
      reconnectAttempts: this.reconnectAttempts,
      needsRepair: this.needsRepair,
      ...(this.lastError ? { lastError: this.lastError } : {}),
    };
  }

  nextReconnectDelayMs(): number {
    const exp = Math.min(
      this.reconnectMaxDelayMs,
      this.reconnectBaseDelayMs * 2 ** Math.min(this.reconnectAttempts, 6),
    );
    return exp + Math.floor(this.random() * 500);
  }

  scheduleReconnectForTest(): void {
    this.recordFailure('socket_closed');
  }

  setReconnectAttemptsForTest(value: number): void {
    this.reconnectAttempts = value;
  }

  private scheduleReconnectTimer(delay: number): void {
    if (this.reconnectTimer !== null) return;
    if (this.needsRepair) return;
    const generation = this.generation;
    this.reconnectTimer = this.timers.setTimeout(() => {
      this.reconnectTimer = null;
      if (generation !== this.generation || this.needsRepair) return;
      void this.deps.readPairing().then((pairing) => {
        if (generation !== this.generation || this.needsRepair) return;
        if (pairing) void this.connect();
      }).catch(() => {});
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      this.timers.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private startKeepalive(socket: RelaySocket): void {
    if (this.keepaliveTimer !== null) this.timers.clearInterval(this.keepaliveTimer);
    this.keepaliveSocket = socket;
    this.keepaliveTimer = this.timers.setInterval(() => {
      if (socket !== this.socket || socket.readyState !== SOCKET_OPEN) {
        this.stopKeepalive(socket);
        return;
      }
      const now = this.timers.now();
      if (this.lastInboundAt !== null && now - this.lastInboundAt >= this.livenessTimeoutMs) {
        // Half-open/dead connection: no inbound frame (pong or otherwise) for
        // the full liveness window. Close it and route through the existing
        // failure counter / backoff / needsRepair state machine.
        this.deps.warn?.(
          `[opencli] Relay liveness timeout (${now - this.lastInboundAt}ms without inbound activity); closing socket`,
        );
        try { socket.close(); } catch { /* ignore */ }
        this.handleSocketClosed(this.generation, socket, 'keepalive_timeout');
        return;
      }
      this.safeSend(socket, { type: 'ping', ts: now });
    }, this.keepaliveIntervalMs);
  }

  private stopKeepalive(socket: RelaySocket): void {
    if (this.keepaliveSocket !== socket) return;
    if (this.keepaliveTimer !== null) this.timers.clearInterval(this.keepaliveTimer);
    this.keepaliveTimer = null;
    this.keepaliveSocket = null;
  }

  private safeSend(socket: RelaySocket | null | undefined, payload: unknown): boolean {
    if (!socket || socket.readyState !== SOCKET_OPEN) return false;
    try {
      socket.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }
}
