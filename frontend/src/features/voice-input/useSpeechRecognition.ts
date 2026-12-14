import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  computeVoiceInsertion, countInsertedCharacters, detectVoiceEnvironment, mapVoiceError,
  resolveVoiceLanguage, revertVoiceEdits, type VoiceEdit, type VoiceEnvironment, type VoiceErrorView,
  type VoicePermissionState, type VoicePhase,
} from './voiceInput';

/** 只描述本组件需要的最小 Web Speech 形状；不引入新依赖。 */
export interface VoiceResultAlternative {
  transcript?: string;
}

export interface VoiceResultLike {
  isFinal?: boolean;
  0?: VoiceResultAlternative;
}

export interface VoiceResultListLike {
  length: number;
  [index: number]: VoiceResultLike | undefined;
}

export interface VoiceResultEventLike {
  resultIndex?: number;
  results: VoiceResultListLike;
}

export interface VoiceErrorEventLike {
  error?: string;
}

/** 可注入的引擎适配器；真实实现包一层浏览器 SpeechRecognition。 */
export interface VoiceEngine {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: VoiceResultEventLike) => void) | null;
  onerror: ((event: VoiceErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

interface VoiceEngineConstructor {
  new (): VoiceEngine;
}

/** 只在首次按下时创建；参数按 spec §2.2。 */
export function createBrowserVoiceEngine(win: Window = window): VoiceEngine | null {
  const candidate = win as Window & {
    SpeechRecognition?: VoiceEngineConstructor;
    webkitSpeechRecognition?: VoiceEngineConstructor;
  };
  const Constructor = candidate.SpeechRecognition ?? candidate.webkitSpeechRecognition;
  if (!Constructor) return null;
  try {
    const engine = new Constructor();
    engine.continuous = true;
    engine.interimResults = true;
    engine.maxAlternatives = 1;
    engine.lang = resolveVoiceLanguage();
    return engine;
  } catch {
    return null;
  }
}

export interface VoiceSelection {
  start: number;
  end: number;
}

export interface UseSpeechRecognitionOptions {
  /** 当前受控草稿；final 写入后由 onDraftChange 更新。 */
  value: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  /** 输入框失焦时使用的最后选区；null 表示从未记录过，按草稿末尾插入。 */
  getSavedSelection(): VoiceSelection | null;
  isComposing(): boolean;
  maxLength: number;
  announce(text: string): void;
  /** focus=true 时把焦点显式交还输入框（停止/取消/撤销）；final 插入不抢焦点。 */
  onDraftChange(value: string, caret: number, focus: boolean): void;
  /** 测试注入；缺省使用浏览器 SpeechRecognition。 */
  engineFactory?: () => VoiceEngine | null;
  /** 切换会话时 abort 并清空回调，避免把旧会话的识别写进新草稿。 */
  sessionKey?: string;
}

export interface VoiceController {
  phase: VoicePhase;
  interim: string;
  error: VoiceErrorView | undefined;
  completedCount: number | null;
  permission: VoicePermissionState;
  canRenderEntry: boolean;
  entryDisabled: boolean;
  showStrip: boolean;
  showInterim: boolean;
  showOfflineHint: boolean;
  permissionDeniedHint: boolean;
  moreHint: string | undefined;
  isListening: boolean;
  isRequesting: boolean;
  toggle(): void;
  stop(): void;
  cancel(): void;
  dismiss(): void;
  undo(): void;
  retry(): void;
  handleCompositionEnd(): void;
  /** 发送/加入指导成功后清空语音会话，不修改草稿。 */
  reset(): void;
}

interface PendingFinal {
  text: string;
  token: number;
}

function normalizePermission(state: string | undefined): VoicePermissionState {
  if (state === 'granted' || state === 'denied' || state === 'prompt') return state;
  return 'unknown';
}

/**
 * A · 就地听写的状态机与能力探测。
 * - idle → requesting → listening → completed/error
 * - 4 秒无 onstart 超时；用户停止后的 aborted 不报错；意外 onend/aborted 不自动重启
 * - final 逐段写入草稿；interim 只更新展示，不写草稿
 */
export function useSpeechRecognition(options: UseSpeechRecognitionOptions): VoiceController {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [environment, setEnvironment] = useState<VoiceEnvironment>(() => detectVoiceEnvironment());
  const [inputUsable, setInputUsable] = useState<boolean | null>(null);
  const [permission, setPermission] = useState<VoicePermissionState>('unknown');
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<VoiceErrorView>();
  const [completedCount, setCompletedCount] = useState<number | null>(null);

  const phaseRef = useRef<VoicePhase>('idle');
  const environmentRef = useRef(environment);
  environmentRef.current = environment;
  const inputUsableRef = useRef(inputUsable);
  inputUsableRef.current = inputUsable;
  const permissionRef = useRef(permission);
  permissionRef.current = permission;
  const valueRef = useRef(options.value);
  valueRef.current = options.value;

  const engineRef = useRef<VoiceEngine | null>(null);
  const editsRef = useRef<VoiceEdit[]>([]);
  const cursorRef = useRef<VoiceSelection | null>(null);
  const pendingFinalsRef = useRef<PendingFinal[]>([]);
  const startTimerRef = useRef<number | null>(null);
  const stopFallbackTimerRef = useRef<number | null>(null);
  const flushTimerRef = useRef<number | null>(null);
  const stopRequestedRef = useRef(false);
  const sessionTokenRef = useRef(0);
  const lastSessionKeyRef = useRef(options.sessionKey);

  function transition(next: VoicePhase) {
    phaseRef.current = next;
    setPhase(next);
  }

  function clearStartTimer() {
    if (startTimerRef.current === null) return;
    window.clearTimeout(startTimerRef.current);
    startTimerRef.current = null;
  }

  function clearStopTimer() {
    if (stopFallbackTimerRef.current === null) return;
    window.clearTimeout(stopFallbackTimerRef.current);
    stopFallbackTimerRef.current = null;
  }

  function clearFlushTimer() {
    if (flushTimerRef.current === null) return;
    window.clearTimeout(flushTimerRef.current);
    flushTimerRef.current = null;
  }

  function focusInput(caret?: number | null) {
    const element = optionsRef.current.inputRef.current;
    if (!element) return;
    try { element.focus({ preventScroll: true }); } catch { /* 老浏览器不接受参数 */ }
    const fallback = cursorRef.current?.start ?? editsRef.current[editsRef.current.length - 1]?.end ?? element.value.length;
    const position = Math.max(0, Math.min(caret ?? fallback, element.value.length));
    try { element.setSelectionRange(position, position); } catch { /* 只读归档 */ }
  }

  function resolveSelection(): VoiceSelection {
    const element = optionsRef.current.inputRef.current;
    // 受控草稿刚插入后 DOM 还是旧值，此时用会话 cursor，避免同一事件里多段 final 错位。
    if (element && document.activeElement === element && element.value === valueRef.current) {
      const start = element.selectionStart ?? element.value.length;
      const end = element.selectionEnd ?? start;
      return { start, end };
    }
    if (cursorRef.current) return cursorRef.current;
    const saved = optionsRef.current.getSavedSelection();
    if (saved) return saved;
    const length = valueRef.current.length;
    return { start: length, end: length };
  }

  function handleStart() {
    if (stopRequestedRef.current) return;
    if (phaseRef.current !== 'requesting') return;
    clearStartTimer();
    transition('listening');
    optionsRef.current.announce('正在听写。');
  }

  function insertFinal(text: string, token: number) {
    if (token !== sessionTokenRef.current) return;
    if (phaseRef.current !== 'requesting' && phaseRef.current !== 'listening') return;
    const current = valueRef.current;
    const selection = resolveSelection();
    const insertion = computeVoiceInsertion(
      current, selection.start, selection.end, text, optionsRef.current.maxLength,
    );
    if (!insertion.ok) {
      stopRequestedRef.current = true;
      clearStartTimer();
      transition('error');
      setError(mapVoiceError('limit'));
      setInterim('');
      try { engineRef.current?.stop(); } catch { /* 已结束 */ }
      return;
    }
    valueRef.current = insertion.value;
    cursorRef.current = { start: insertion.caret, end: insertion.caret };
    editsRef.current = [...editsRef.current, insertion.edit];
    optionsRef.current.onDraftChange(insertion.value, insertion.caret, false);
  }

  function handleResult(event: VoiceResultEventLike) {
    if (phaseRef.current !== 'requesting' && phaseRef.current !== 'listening') return;
    const results = event?.results;
    if (!results) return;
    const startIndex = event.resultIndex ?? 0;
    let interimText = '';
    let finalSeen = false;
    const finals: string[] = [];
    for (let index = startIndex; index < results.length; index += 1) {
      const result = results[index];
      if (!result) continue;
      const transcript = result[0]?.transcript ?? '';
      if (result.isFinal) {
        finalSeen = true;
        if (transcript.trim()) finals.push(transcript);
      } else {
        interimText += transcript;
      }
    }
    if (finalSeen) setInterim(interimText);
    else if (interimText) setInterim(interimText);
    if (finals.length === 0) return;

    const token = sessionTokenRef.current;
    if (optionsRef.current.isComposing()) {
      for (const text of finals) pendingFinalsRef.current.push({ text, token });
      return;
    }
    for (const text of finals) insertFinal(text, token);
  }

  function handleError(event: VoiceErrorEventLike) {
    if (stopRequestedRef.current) return;
    if (phaseRef.current !== 'requesting' && phaseRef.current !== 'listening') return;
    stopRequestedRef.current = true;
    clearStartTimer();
    // 先落状态再 abort，避免同步 onend 把“失败”误当成用户停止。
    transition('error');
    setError(mapVoiceError(event?.error));
    setInterim('');
    try { engineRef.current?.abort(); } catch { /* 已结束 */ }
  }

  function finalizeStop() {
    if (phaseRef.current !== 'requesting' && phaseRef.current !== 'listening') return;
    stopRequestedRef.current = true;
    clearStartTimer();
    clearStopTimer();
    setInterim('');
    const count = countInsertedCharacters(editsRef.current);
    if (count > 0) {
      setCompletedCount(count);
      transition('completed');
      optionsRef.current.announce(`听写完成，已插入 ${count} 个字。不会自动发送。`);
    } else {
      setCompletedCount(null);
      transition('idle');
      optionsRef.current.announce('已停止听写。');
    }
    focusInput(cursorRef.current?.start);
  }

  function handleEnd() {
    if (stopRequestedRef.current) {
      clearStopTimer();
      finalizeStop();
      return;
    }
    if (phaseRef.current !== 'requesting' && phaseRef.current !== 'listening') return;
    // 浏览器在静默/资源回收时可能自行 onend；不自动重启，保留已插入文字。
    stopRequestedRef.current = true;
    clearStartTimer();
    clearStopTimer();
    transition('error');
    setError(mapVoiceError('interrupted'));
    setInterim('');
  }

  function ensureEngine(): VoiceEngine | null {
    if (engineRef.current) return engineRef.current;
    const factory = optionsRef.current.engineFactory ?? createBrowserVoiceEngine;
    const engine = factory();
    if (!engine) return null;
    engine.continuous = true;
    engine.interimResults = true;
    engine.maxAlternatives = 1;
    engine.lang = resolveVoiceLanguage();
    engine.onstart = handleStart;
    engine.onresult = handleResult;
    engine.onerror = handleError;
    engine.onend = handleEnd;
    engineRef.current = engine;
    return engine;
  }

  function start() {
    if (phaseRef.current === 'requesting' || phaseRef.current === 'listening') return;
    const currentEnvironment = environmentRef.current;
    if (!currentEnvironment.secureContext || !currentEnvironment.speechApi) return;
    if (inputUsableRef.current !== true || !currentEnvironment.online) return;
    if (permissionRef.current === 'denied') {
      transition('error');
      setError(mapVoiceError('not-allowed'));
      return;
    }

    stopRequestedRef.current = false;
    clearStopTimer();
    sessionTokenRef.current += 1;
    editsRef.current = [];
    cursorRef.current = null;
    pendingFinalsRef.current = [];
    setInterim('');
    setError(undefined);
    setCompletedCount(null);
    transition('requesting');
    optionsRef.current.announce('正在请求麦克风权限…');

    const engine = ensureEngine();
    if (!engine) {
      transition('error');
      setError(mapVoiceError('unknown'));
      return;
    }
    try {
      engine.start();
    } catch {
      transition('error');
      setError(mapVoiceError('unknown'));
      return;
    }
    clearStartTimer();
    startTimerRef.current = window.setTimeout(() => {
      startTimerRef.current = null;
      if (phaseRef.current !== 'requesting') return;
      stopRequestedRef.current = true;
      transition('error');
      setError(mapVoiceError('start-timeout'));
      setInterim('');
      try { engine.abort(); } catch { /* 已结束 */ }
    }, 4000);
  }

  function stop() {
    if (phaseRef.current !== 'requesting' && phaseRef.current !== 'listening') return;
    stopRequestedRef.current = true;
    clearStartTimer();
    clearStopTimer();
    try { engineRef.current?.stop(); } catch { /* 已结束 */ }
    // 浏览器 stop() 可能先给最后一条 final 再 onend；onend 未到时的短兜底避免停在 listening。
    if (phaseRef.current === 'requesting' || phaseRef.current === 'listening') {
      stopFallbackTimerRef.current = window.setTimeout(() => {
        stopFallbackTimerRef.current = null;
        finalizeStop();
      }, 300);
    }
  }

  function cancel() {
    const wasActive = phaseRef.current === 'requesting' || phaseRef.current === 'listening';
    stopRequestedRef.current = true;
    clearStartTimer();
    clearStopTimer();
    clearFlushTimer();
    pendingFinalsRef.current = [];
    // 先回到 idle，避免 abort 触发的 onend 走“用户停止”完成提示。
    transition('idle');
    if (wasActive) {
      try { engineRef.current?.abort(); } catch { /* 已结束 */ }
    }
    const revert = revertVoiceEdits(valueRef.current, editsRef.current);
    editsRef.current = [];
    cursorRef.current = revert.caret === null ? null : { start: revert.caret, end: revert.caret };
    if (revert.removed > 0) {
      valueRef.current = revert.value;
      optionsRef.current.onDraftChange(revert.value, revert.caret ?? 0, true);
    }
    setInterim('');
    setError(undefined);
    setCompletedCount(null);
    if (revert.unlocated) optionsRef.current.announce('部分听写文字无法自动撤销，请手动删除。');
    else if (revert.removed > 0) optionsRef.current.announce('已取消本次听写，本次插入的文字已移除。');
    else optionsRef.current.announce('已取消本次听写，输入框没有变化。');
    focusInput(revert.caret);
  }

  function undo() {
    if (editsRef.current.length === 0) {
      setCompletedCount(null);
      transition('idle');
      optionsRef.current.announce('没有可撤销的听写文字。');
      focusInput();
      return;
    }
    const revert = revertVoiceEdits(valueRef.current, editsRef.current);
    editsRef.current = [];
    cursorRef.current = revert.caret === null ? null : { start: revert.caret, end: revert.caret };
    if (revert.removed > 0) {
      valueRef.current = revert.value;
      optionsRef.current.onDraftChange(revert.value, revert.caret ?? 0, true);
    }
    setCompletedCount(null);
    setInterim('');
    setError(undefined);
    transition('idle');
    if (revert.unlocated) optionsRef.current.announce('部分听写文字无法自动撤销，请手动删除。');
    else optionsRef.current.announce('已撤销本次听写。');
    focusInput(revert.caret);
  }

  function dismiss() {
    if (phaseRef.current === 'requesting' || phaseRef.current === 'listening') {
      cancel();
      return;
    }
    transition('idle');
    setInterim('');
    setError(undefined);
    setCompletedCount(null);
    focusInput();
  }

  function retry() {
    setError(undefined);
    setCompletedCount(null);
    setInterim('');
    transition('idle');
    start();
  }

  function toggle() {
    if (phaseRef.current === 'listening') {
      stop();
      return;
    }
    if (phaseRef.current === 'requesting') return;
    start();
  }

  function handleCompositionEnd() {
    if (pendingFinalsRef.current.length === 0) return;
    const queued = pendingFinalsRef.current;
    pendingFinalsRef.current = [];
    clearFlushTimer();
    // compositionend 先让浏览器完成自身 commit，再写入，避免打断 IME。
    flushTimerRef.current = window.setTimeout(() => {
      flushTimerRef.current = null;
      for (const item of queued) insertFinal(item.text, item.token);
    }, 0);
  }

  function reset() {
    const wasActive = phaseRef.current === 'requesting' || phaseRef.current === 'listening';
    stopRequestedRef.current = true;
    clearStartTimer();
    clearStopTimer();
    clearFlushTimer();
    pendingFinalsRef.current = [];
    transition('idle');
    if (wasActive) {
      try { engineRef.current?.abort(); } catch { /* 已结束 */ }
    }
    editsRef.current = [];
    cursorRef.current = null;
    setInterim('');
    setError(undefined);
    setCompletedCount(null);
  }

  // ---- effects ----

  useEffect(() => {
    const update = () => {
      const element = optionsRef.current.inputRef.current;
      const usable = Boolean(
        element && !element.disabled && !element.readOnly && !element.closest('fieldset[disabled]'),
      );
      setInputUsable((current) => (current === usable ? current : usable));
    };
    update();
    if (typeof MutationObserver !== 'function') return;
    const element = optionsRef.current.inputRef.current;
    if (!element) return;
    const observer = new MutationObserver(update);
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ['disabled', 'readonly'],
      subtree: true,
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const update = () => {
      const online = typeof navigator === 'undefined' || navigator.onLine !== false;
      setEnvironment((current) => (current.online === online ? current : { ...current, online }));
    };
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let status: PermissionStatus | undefined;
    const read = async () => {
      try {
        const permissions = navigator.permissions;
        if (!permissions?.query) {
          setPermission('unknown');
          return;
        }
        const descriptor = { name: 'microphone' } as unknown as PermissionDescriptor;
        const result = await permissions.query(descriptor);
        if (cancelled) return;
        status = result;
        setPermission(normalizePermission(result.state));
        result.onchange = () => setPermission(normalizePermission(result.state));
      } catch {
        if (!cancelled) setPermission('unknown');
      }
    };
    void read();
    return () => {
      cancelled = true;
      if (status) status.onchange = null;
    };
  }, []);

  // 切换会话：abort 并清空回调，避免旧会话文字进入新草稿。
  useEffect(() => {
    if (lastSessionKeyRef.current === optionsRef.current.sessionKey) return;
    lastSessionKeyRef.current = optionsRef.current.sessionKey;
    stopRequestedRef.current = true;
    if (startTimerRef.current !== null) window.clearTimeout(startTimerRef.current);
    if (stopFallbackTimerRef.current !== null) window.clearTimeout(stopFallbackTimerRef.current);
    if (flushTimerRef.current !== null) window.clearTimeout(flushTimerRef.current);
    startTimerRef.current = null;
    stopFallbackTimerRef.current = null;
    flushTimerRef.current = null;
    pendingFinalsRef.current = [];
    const engine = engineRef.current;
    if (engine) {
      engine.onstart = null;
      engine.onresult = null;
      engine.onerror = null;
      engine.onend = null;
      try { engine.abort(); } catch { /* 引擎已结束 */ }
      engineRef.current = null;
    }
    editsRef.current = [];
    cursorRef.current = null;
    phaseRef.current = 'idle';
    setPhase('idle');
    setInterim('');
    setError(undefined);
    setCompletedCount(null);
  }, [options.sessionKey]);

  // Esc：请求/监听中停止；完成/错误态关闭提示。对话框打开时让对话框自己处理。
  const actionsRef = useRef({ stop, cancel, dismiss });
  actionsRef.current = { stop, cancel, dismiss };
  useEffect(() => {
    if (phase === 'idle') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (optionsRef.current.isComposing()) return;
      if (phaseRef.current === 'requesting' || phaseRef.current === 'listening') {
        event.preventDefault();
        actionsRef.current.stop();
        return;
      }
      event.preventDefault();
      actionsRef.current.dismiss();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [phase]);

  useEffect(() => () => {
    if (startTimerRef.current !== null) window.clearTimeout(startTimerRef.current);
    if (stopFallbackTimerRef.current !== null) window.clearTimeout(stopFallbackTimerRef.current);
    if (flushTimerRef.current !== null) window.clearTimeout(flushTimerRef.current);
    startTimerRef.current = null;
    stopFallbackTimerRef.current = null;
    flushTimerRef.current = null;
    const engine = engineRef.current;
    if (!engine) return;
    engine.onstart = null;
    engine.onresult = null;
    engine.onerror = null;
    engine.onend = null;
    try { engine.abort(); } catch { /* 卸载中忽略 */ }
    engineRef.current = null;
  }, []);

  const canRenderEntry = environment.secureContext && environment.speechApi && inputUsable === true;
  const showStrip = phase === 'requesting' || phase === 'listening';
  const isListening = phase === 'listening';
  const isRequesting = phase === 'requesting';
  const moreHint = !environment.secureContext
    ? '语音输入需要 HTTPS 或 localhost。请改用键盘输入，或在安全连接下打开。'
    : !environment.speechApi
      ? '此浏览器不支持 Web Speech API。请使用 Chrome 或 Edge，或继续用键盘输入。'
      : inputUsable === false
        ? '当前输入框不可编辑，语音输入不可用。'
        : undefined;

  return {
    phase,
    interim,
    error,
    completedCount,
    permission,
    canRenderEntry,
    entryDisabled: !canRenderEntry || !environment.online || phase === 'requesting',
    showStrip,
    showInterim: showStrip && interim.length > 0,
    showOfflineHint: canRenderEntry && !environment.online,
    permissionDeniedHint: canRenderEntry && permission === 'denied' && phase === 'idle',
    moreHint,
    isListening,
    isRequesting,
    toggle,
    stop,
    cancel,
    dismiss,
    undo,
    retry,
    handleCompositionEnd,
    reset,
  };
}
