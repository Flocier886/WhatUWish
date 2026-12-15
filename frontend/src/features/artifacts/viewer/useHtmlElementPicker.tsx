import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { WebElementAttachment } from '@/features/prompt-contexts/webElementContext';
import {
  PICKER_ELEMENT_MISSING_MESSAGE,
  createWebElementPickerController,
  type WebElementPickerController,
} from '@/features/web-element-picker/pickerController';
import {
  PICKER_REASON_BRIDGE,
  PICKER_REASON_HISTORY,
  PICKER_REASON_NOT_READY,
  PICKER_REASON_OVERSIZE,
  PICKER_REASON_SOURCE,
  PICKER_REASON_UNSAFE,
  isHtmlPreviewKind,
  isPickerContentOversize,
  isSafePickerSandbox,
  isWebElementPickerBridgeAvailable,
} from '@/features/web-element-picker/pickerAvailability';
import { useWebElementPickerBridge } from '@/features/web-element-picker/pickerComposerBridge';
import {
  WebElementPickerBanner,
  WebElementPickerDock,
  WebElementPickerEntry,
  WebElementPickerLive,
  WebElementPickerNotice,
  WebElementPickerReason,
  type PickerNoticeState,
  type PickerPhase,
} from '@/features/web-element-picker/WebElementPickerUi';
import type { HtmlPickerMountOptions } from '../renderers/SandboxedHtmlArtifactRenderer';

export interface UseHtmlElementPickerInput {
  artifactId: string;
  previewKind?: string;
  accessAvailable: boolean;
  historySelected: boolean;
  viewMode: 'preview' | 'source';
  /** 预览 READY、文本内容且 trim 非空。 */
  previewReady: boolean;
  contentBytes: number;
  /** 会话/刷新令牌：切换时取消拾取并重置状态。 */
  sessionId?: string;
  refreshToken?: number;
  /** T-20261215-224 D4：工作区内确认 dock 作为视口可见覆盖层，避免被长预览推离视口。 */
  dockOverlay?: boolean;
}

export interface HtmlElementPickerView {
  entry: ReactNode;
  mount: HtmlPickerMountOptions | undefined;
  banner: ReactNode;
  notice: ReactNode;
  reasonBar: ReactNode;
  dock: ReactNode;
  live: ReactNode;
}

/**
 * T-20261214-198：A · 拾取后确认的产物查看器接线。
 *
 * 入口与 banner/dock 由产物查看器 header/preview 分区渲染；本 hook 持有控制器、
 * 选中候选、三类预算校验与焦点/Esc 分层。不读写 localStorage/sessionStorage。
 */
export function useHtmlElementPicker(input: UseHtmlElementPickerInput): HtmlElementPickerView {
  const {
    artifactId, previewKind, accessAvailable, historySelected, viewMode, previewReady,
    contentBytes, sessionId, refreshToken, dockOverlay = false,
  } = input;
  const bridge = useWebElementPickerBridge();
  const isHtmlKind = isHtmlPreviewKind(previewKind);
  const oversize = isPickerContentOversize(contentBytes);
  const bridgeAvailable = isWebElementPickerBridgeAvailable();

  const [phase, setPhase] = useState<PickerPhase>('idle');
  const phaseRef = useRef<PickerPhase>(phase);
  phaseRef.current = phase;
  const [candidate, setCandidate] = useState<WebElementAttachment | null>(null);
  const [notice, setNotice] = useState<PickerNoticeState | undefined>();
  const [localWarning, setLocalWarning] = useState<string | undefined>();
  const [live, setLive] = useState({ id: 0, text: '' });
  const [busy, setBusy] = useState(false);
  const [iframeReady, setIframeReady] = useState(false);
  const [unsafeSandbox, setUnsafeSandbox] = useState(false);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const controllerRef = useRef<WebElementPickerController | null>(null);
  const entryRef = useRef<HTMLButtonElement | null>(null);
  const dockRef = useRef<HTMLDivElement | null>(null);
  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const mountedRef = useRef(true);

  const announce = useCallback((text: string) => {
    if (!text) return;
    setLive((current) => ({ id: current.id + 1, text }));
  }, []);

  const disposeController = useCallback(() => {
    const controller = controllerRef.current;
    controllerRef.current = null;
    controller?.dispose();
  }, []);

  const handleIframeReady = useCallback((iframe: HTMLIFrameElement | null) => {
    iframeRef.current = iframe;
    if (iframe) {
      setUnsafeSandbox(!isSafePickerSandbox(iframe));
      setIframeReady(true);
      return;
    }
    setUnsafeSandbox(false);
    setIframeReady(false);
    if (phaseRef.current === 'picking' || phaseRef.current === 'confirm') {
      disposeController();
      setPhase('idle');
      setCandidate(null);
      setLocalWarning(undefined);
      announce('预览已切换，已退出网页元素选择模式。');
    }
  }, [announce, disposeController]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      disposeController();
    };
  }, [disposeController]);

  // 切换产物/会话/刷新时取消拾取并重置；卸载由上面的 cleanup 处理。
  const resetKey = `${artifactId}:${sessionId ?? ''}:${refreshToken ?? 0}`;
  const previousResetKey = useRef(resetKey);
  useEffect(() => {
    if (previousResetKey.current === resetKey) return;
    previousResetKey.current = resetKey;
    disposeController();
    setPhase('idle');
    setCandidate(null);
    setNotice(undefined);
    setLocalWarning(undefined);
  }, [disposeController, resetKey]);

  const unavailableForPicker = !isHtmlKind || !accessAvailable || historySelected
    || viewMode === 'source' || !previewReady || oversize;
  useEffect(() => {
    if (!unavailableForPicker) return;
    if (phaseRef.current === 'idle') return;
    disposeController();
    setPhase('idle');
    setCandidate(null);
    setLocalWarning(undefined);
    setNotice(undefined);
  }, [disposeController, unavailableForPicker]);

  const disabledReason = !bridgeAvailable
    ? PICKER_REASON_BRIDGE
    : oversize
      ? PICKER_REASON_OVERSIZE
      : unsafeSandbox
        ? PICKER_REASON_UNSAFE
        : !iframeReady
          ? PICKER_REASON_NOT_READY
          : undefined;

  const showEntry = Boolean(bridge) && isHtmlKind && accessAvailable && !historySelected
    && viewMode === 'preview' && previewReady;
  const canStart = showEntry && !disabledReason;

  const reason = (() => {
    if (!isHtmlKind || !accessAvailable || !bridge) return undefined;
    if (historySelected) return PICKER_REASON_HISTORY;
    if (viewMode === 'source') return PICKER_REASON_SOURCE;
    if (!previewReady) return undefined;
    if (!bridgeAvailable) return PICKER_REASON_BRIDGE;
    if (oversize) return PICKER_REASON_OVERSIZE;
    if (unsafeSandbox) return PICKER_REASON_UNSAFE;
    return undefined;
  })();

  const mount = useMemo<HtmlPickerMountOptions | undefined>(() => {
    if (!bridge || !isHtmlKind || !accessAvailable || historySelected
      || viewMode !== 'preview' || !previewReady || oversize || !bridgeAvailable) {
      return undefined;
    }
    return { bootstrap: true, onIframeReady: handleIframeReady };
  }, [
    accessAvailable, bridge, bridgeAvailable, handleIframeReady, historySelected,
    isHtmlKind, oversize, previewReady, viewMode,
  ]);

  const exitPicker = useCallback((options: { focusEntry?: boolean; announceExit?: boolean } = {}) => {
    disposeController();
    setPhase('idle');
    setCandidate(null);
    setLocalWarning(undefined);
    setNotice(undefined);
    if (options.announceExit !== false) announce('已退出网页元素选择模式。');
    if (options.focusEntry !== false) entryRef.current?.focus({ preventScroll: true });
  }, [announce, disposeController]);

  const startPicking = useCallback((options: { announceText?: string } = {}) => {
    if (!canStart || !iframeRef.current) return;
    disposeController();
    const controller = createWebElementPickerController(iframeRef.current, {
      scriptOptions: { keepSelectionOutline: true },
      onNotice: (message) => {
        if (controllerRef.current !== controller) return;
        setNotice({ tone: 'info', message });
        announce(message);
      },
    });
    controllerRef.current = controller;
    setCandidate(null);
    setLocalWarning(undefined);
    setNotice(undefined);
    setPhase('picking');
    announce(options.announceText ?? '已进入网页元素选择模式。点击页面里的元素，或用方向键定位后按 Enter。Esc 取消。');
    void controller.start().then((outcome) => {
      if (!mountedRef.current || controllerRef.current !== controller) return;
      if (outcome.status === 'selected') {
        setCandidate({
          ...outcome.attachment,
          sourceFrameLabel: outcome.attachment.sourceFrameLabel ?? '主页面',
        });
        setPhase('confirm');
        return;
      }
      if (outcome.status === 'cancelled') {
        controllerRef.current = null;
        controller.dispose();
        setPhase('idle');
        setCandidate(null);
        setLocalWarning(undefined);
        announce('已退出网页元素选择模式。');
        return;
      }
      controllerRef.current = null;
      controller.dispose();
      setPhase('idle');
      setCandidate(null);
      setNotice({ tone: 'error', message: outcome.message });
      announce(outcome.message);
      entryRef.current?.focus({ preventScroll: true });
    });
  }, [announce, canStart, disposeController]);

  const handleEntryClick = useCallback(() => {
    if (phase === 'picking' || phase === 'confirm') {
      exitPicker();
      return;
    }
    startPicking();
  }, [exitPicker, phase, startPicking]);

  const handleReselect = useCallback(() => {
    controllerRef.current?.clearSelection();
    setCandidate(null);
    setLocalWarning(undefined);
    setNotice(undefined);
    startPicking({ announceText: '已重新进入网页元素选择模式。点击页面里的元素，或用方向键定位后按 Enter。Esc 取消。' });
    iframeRef.current?.focus({ preventScroll: true });
  }, [startPicking]);

  const handleCancel = useCallback(() => {
    exitPicker();
  }, [exitPicker]);

  // Esc 分层：dock 打开 → 关闭 dock 回 picking；picking → 退出。IME 组合中不劫持。
  useEffect(() => {
    if (phase !== 'picking' && phase !== 'confirm') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      if (phase === 'confirm') {
        controllerRef.current?.clearSelection();
        setCandidate(null);
        setLocalWarning(undefined);
        setNotice(undefined);
        startPicking({
          announceText: '已返回网页元素选择模式。点击页面里的元素，或用方向键定位后按 Enter。Esc 取消。',
        });
        entryRef.current?.focus({ preventScroll: true });
        return;
      }
      exitPicker();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [exitPicker, phase, startPicking]);

  const evaluation = useMemo(
    () => (candidate && bridge ? bridge.evaluateWebElement(candidate) : undefined),
    [bridge, candidate],
  );
  const blocked = Boolean(localWarning) || Boolean(evaluation && (!evaluation.ok || evaluation.duplicate));
  const blockedReason = localWarning
    ?? (evaluation && (!evaluation.ok || evaluation.duplicate)
      ? evaluation.message ?? (evaluation.duplicate ? '这个元素已经在输入框里。' : '无法加入这个元素。')
      : undefined);

  // 打开 dock 时同步聚焦：正常聚焦“加入对话”，警告/上限时聚焦 dock 容器。
  // T-20261215-221 D4：必须 preventScroll，避免浏览器把宿主滚动到 dock 导致 header/banner/选中元素被卷走。
  useLayoutEffect(() => {
    if (phase !== 'confirm') return;
    if (blocked) dockRef.current?.focus({ preventScroll: true });
    else addButtonRef.current?.focus({ preventScroll: true });
  }, [blocked, candidate?.id, phase]);

  const handleAdd = useCallback(async () => {
    if (!bridge || !candidate || blocked || busy) return;
    setBusy(true);
    try {
      const controller = controllerRef.current;
      if (!iframeRef.current || !iframeRef.current.isConnected) {
        setLocalWarning(PICKER_ELEMENT_MISSING_MESSAGE);
        announce(PICKER_ELEMENT_MISSING_MESSAGE);
        return;
      }
      if (controller) {
        const validation = await controller.validateSelection();
        if (!validation.ok) {
          const message = validation.message ?? PICKER_ELEMENT_MISSING_MESSAGE;
          setLocalWarning(message);
          announce(message);
          return;
        }
      }
      const result = bridge.addWebElement(candidate);
      if (result.ok && !result.duplicate && result.attachment) {
        controller?.clearSelection();
        controllerRef.current = null;
        const name = candidate.accessibleName?.trim() || candidate.selector?.trim() || candidate.tagName;
        setPhase('idle');
        setCandidate(null);
        setLocalWarning(undefined);
        setNotice(undefined);
        announce(`已加入 1 个网页元素：${candidate.tagName} ${name}。`);
        entryRef.current?.focus({ preventScroll: true });
        return;
      }
      const message = result.message ?? (result.duplicate ? '这个元素已经在输入框里。' : '无法加入这个元素。');
      setLocalWarning(message);
      announce(message);
    } finally {
      setBusy(false);
    }
  }, [announce, blocked, bridge, busy, candidate]);

  const entry = showEntry
    ? <WebElementPickerEntry
        buttonRef={entryRef}
        active={phase === 'picking' || phase === 'confirm'}
        disabledReason={disabledReason}
        onClick={handleEntryClick}
      />
    : null;

  const banner = phase === 'picking' || phase === 'confirm'
    ? <WebElementPickerBanner phase={phase} onExit={handleCancel} />
    : null;

  const noticeNode = notice ? <WebElementPickerNotice notice={notice} /> : null;
  const reasonBar = reason ? <WebElementPickerReason reason={reason} /> : null;

  const dock = phase === 'confirm' && candidate
    ? <WebElementPickerDock
        candidate={candidate}
        blocked={blocked}
        blockedReason={blockedReason}
        busy={busy}
        overlay={dockOverlay}
        dockRef={dockRef}
        addButtonRef={addButtonRef}
        onReselect={handleReselect}
        onCancel={handleCancel}
        onAdd={() => { void handleAdd(); }}
      />
    : null;

  const liveNode = <WebElementPickerLive live={live} />;

  return {
    entry,
    mount,
    banner,
    notice: noticeNode,
    reasonBar,
    dock,
    live: liveNode,
  };
}
