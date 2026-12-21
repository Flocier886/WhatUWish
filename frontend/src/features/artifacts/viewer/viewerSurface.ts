import { useCallback, useEffect, useRef, useState } from 'react';
import type { ArtifactView } from '../view/ArtifactView';
import { formatByteSize, previewKindMeta, previewOversize, type ArtifactPreviewDescriptorWithParams } from '../preview/previewKindCatalog';
import { parseJsonContent } from './jsonModel';

/**
 * T-20261216-267：查看器级状态解析（Shell / Pane 共用，纯函数不读 API）。
 *
 * 优先级：访问态（无权限/缺失/不可用）→ 离线 → 超限（声明/预检/HEAD 发现）→
 * 无预览能力/无 renderer（二进制下载卡）→ 预览状态 → 空文件 / 非法 JSON / 有效内容。
 */
export type ViewerPreviewStatus =
  | 'IDLE' | 'LOADING' | 'READY'
  | 'FORBIDDEN' | 'NOT_FOUND' | 'UNAVAILABLE' | 'NETWORK_ERROR'
  | 'OVERSIZE' | 'UNSUPPORTED';

export type ViewerSurfaceKind =
  | 'forbidden' | 'missing' | 'unavailable' | 'offline' | 'binary'
  | 'loading' | 'error' | 'empty' | 'ready';

export interface ViewerPreviewLike {
  status: ViewerPreviewStatus;
  value?: { kind: 'text'; content: string } | { kind: 'binary'; objectUrl: string } | { kind: 'pdf-range'; totalSize: number };
  size?: number;
}

export interface ViewerSurface {
  kind: ViewerSurfaceKind;
  /** false（无权限/缺失）时整条工具栏与详情隐藏。 */
  showChrome: boolean;
  /** 二进制下载卡拥有唯一主下载；空态内也拥有主下载。 */
  contentOwnsDownload: boolean;
  oversize: boolean;
  binarySize?: number;
  binaryLimit?: number;
  legacyMissing: boolean;
  legacyUnsupported: boolean;
  emptyJson: boolean;
  jsonInvalid: boolean;
  refreshable: boolean;
  copyLinkCapable: boolean;
}

export interface ResolveViewerSurfaceInput {
  view: ArtifactView;
  descriptor?: ArtifactPreviewDescriptorWithParams;
  hasRenderer: boolean;
  previewStatus: ViewerPreviewStatus;
  previewValue?: ViewerPreviewLike['value'];
  previewSize?: number;
  previewUnsupported?: boolean;
  declaredOversize?: { reason: 'OVERSIZE'; size: number; limit: number };
  precheckOversize?: { oversize: boolean; limit?: number };
  online: boolean;
}

function surface(kind: ViewerSurfaceKind, patch: Partial<ViewerSurface> = {}): ViewerSurface {
  const showChrome = kind !== 'forbidden' && kind !== 'missing';
  const binary = kind === 'binary';
  return {
    kind,
    showChrome,
    contentOwnsDownload: binary || kind === 'empty',
    oversize: false,
    legacyMissing: false,
    legacyUnsupported: false,
    emptyJson: false,
    jsonInvalid: false,
    refreshable: showChrome && !binary,
    copyLinkCapable: showChrome,
    ...patch,
  };
}

export function resolveViewerSurface({
  view, descriptor, hasRenderer, previewStatus, previewValue, previewSize,
  previewUnsupported = false, declaredOversize, precheckOversize, online,
}: ResolveViewerSurfaceInput): ViewerSurface {
  const legacy = !view.hasContractView;
  if (view.access.state === 'FORBIDDEN') return surface('forbidden');
  if (view.access.state === 'NOT_FOUND') return surface('missing', { legacyMissing: legacy });
  if (view.access.state === 'UNAVAILABLE') return surface('unavailable');
  if (!online) return surface('offline');

  const hasDeclaredOversize = Boolean(declaredOversize);
  const precheckOversizeHit = precheckOversize?.oversize === true;
  const discoveredOversize = previewStatus === 'OVERSIZE';
  if (hasDeclaredOversize || precheckOversizeHit || discoveredOversize) {
    const limit = declaredOversize?.limit
      ?? precheckOversize?.limit
      ?? (previewSize !== undefined ? previewOversize(descriptor?.kind, previewSize).limit : undefined);
    const size = declaredOversize?.size ?? previewSize ?? view.size;
    return surface('binary', { oversize: true, binarySize: size, binaryLimit: limit });
  }

  const previewCapable = Boolean(view.preview) && view.capabilities.preview && Boolean(descriptor) && hasRenderer;
  if (!previewCapable || previewUnsupported || previewStatus === 'UNSUPPORTED') {
    return surface('binary', {
      binarySize: view.size,
      legacyUnsupported: legacy,
    });
  }

  if (previewStatus === 'FORBIDDEN') return surface('forbidden');
  if (previewStatus === 'NOT_FOUND') return surface('missing', { legacyMissing: legacy });
  if (previewStatus === 'UNAVAILABLE' || previewStatus === 'NETWORK_ERROR') return surface('error');
  if (previewStatus === 'IDLE' || previewStatus === 'LOADING') return surface('loading');
  if (previewStatus !== 'READY' || previewValue === undefined) return surface('loading');

  if (previewValue.kind === 'text' && previewValue.content.trim() === '') {
    return surface('empty', { emptyJson: descriptor?.kind === 'json' });
  }
  if (descriptor?.kind === 'json' && previewValue.kind === 'text') {
    const parsed = parseJsonContent(previewValue.content);
    if (!parsed.ok) return surface('ready', { jsonInvalid: true });
  }
  return surface('ready');
}

export interface BinaryCardCopy {
  typeLabel: string;
  description: string;
  tone: 'neutral' | 'warning';
  icon: 'presentation' | 'zip' | 'log' | 'oversize' | 'unknown';
}

const KNOWN_KINDS = new Set([
  'markdown', 'html', 'html-slides', 'image', 'pdf', 'docx', 'legacy-doc', 'pptx', 'spreadsheet',
  'text', 'svg', 'video', 'audio', 'json', 'code', 'diff', 'model3d',
]);

function isZip(mime: string, fileName: string): boolean {
  return mime === 'application/zip' || mime === 'application/x-zip' || mime === 'application/x-zip-compressed'
    || fileName.endsWith('.zip');
}

function isLog(mime: string, fileName: string): boolean {
  return mime === 'text/x-log' || fileName.endsWith('.log');
}

function knownMimeLabel(mime: string): string | undefined {
  if (mime === 'image/svg+xml') return 'SVG 图形';
  if (mime.startsWith('image/')) return '图片';
  if (mime.startsWith('video/')) return '视频';
  if (mime.startsWith('audio/')) return '音频';
  if (mime === 'application/json' || mime === 'text/json') return 'JSON';
  if (mime.startsWith('model/gltf')) return '3D 模型';
  if (mime === 'application/pdf') return 'PDF';
  if (mime.includes('presentationml') || mime.includes('ms-powerpoint')) return '演示文稿';
  if (mime === 'application/msword' || mime.includes('wordprocessingml')) return 'Word 文档';
  if (mime.includes('spreadsheetml') || mime.includes('ms-excel')
    || mime === 'text/csv' || mime === 'text/tab-separated-values') return '表格';
  if (mime === 'text/html') return 'HTML';
  if (mime === 'text/markdown' || mime === 'text/x-markdown') return 'Markdown';
  if (mime === 'text/x-diff' || mime === 'text/x-patch' || mime === 'application/x-patch') return 'Diff';
  if (mime === 'text/plain') return '文本';
  return undefined;
}

export function resolveBinaryCardCopy(input: {
  view: ArtifactView;
  descriptor?: ArtifactPreviewDescriptorWithParams;
  presentation: { label: string };
  surface: ViewerSurface;
}): BinaryCardCopy {
  const { view, descriptor, presentation, surface: current } = input;
  const mime = (view.mimeType ?? '').trim().toLowerCase();
  const fileName = view.name.trim().toLowerCase();
  const knownDescriptor = Boolean(descriptor?.kind && KNOWN_KINDS.has(descriptor.kind));

  let typeLabel: string;
  let icon: BinaryCardCopy['icon'];
  if (isZip(mime, fileName)) {
    typeLabel = 'ZIP 压缩包';
    icon = 'zip';
  } else if (isLog(mime, fileName)) {
    typeLabel = '日志文件';
    icon = 'log';
  } else if (knownDescriptor) {
    typeLabel = presentation.label;
    icon = current.oversize ? 'oversize' : 'presentation';
  } else if (mime) {
    const known = knownMimeLabel(mime);
    typeLabel = known ?? `未知类型（${mime}）`;
    icon = known ? (current.oversize ? 'oversize' : 'presentation') : 'unknown';
  } else {
    typeLabel = '未知类型';
    icon = 'unknown';
  }

  let description: string;
  if (current.oversize) {
    description = current.binaryLimit !== undefined
      ? `文件超过预览上限 ${formatByteSize(current.binaryLimit)}，未加载预览。下载后可本地查看。`
      : '文件超过预览上限，未加载预览。下载后可本地查看。';
  } else if (isZip(mime, fileName)) {
    description = '压缩包无法在线预览。下载到本地后解压查看。';
  } else if (current.legacyUnsupported) {
    description = '此格式暂不支持预览，下载后可查看。';
  } else {
    description = '这个文件的格式无法在线预览。下载到本地后可查看内容。';
  }

  return {
    typeLabel,
    description,
    tone: current.oversize ? 'warning' : 'neutral',
    icon,
  };
}

export function viewerHeaderTypeLabel(input: {
  descriptor?: ArtifactPreviewDescriptorWithParams;
  presentation: { label: string };
  surface: ViewerSurface;
  binaryCopy?: BinaryCardCopy;
}): string {
  const { descriptor, presentation, surface: current, binaryCopy } = input;
  if (current.kind === 'binary' && binaryCopy) return binaryCopy.typeLabel;
  if (descriptor?.kind && KNOWN_KINDS.has(descriptor.kind)) return previewKindMeta(descriptor.kind).label;
  return presentation.label;
}

/** 查看器内短反馈（复制/刷新/下载成功）；统一 2.4s 后清空，不堆叠 toast。 */
export function useViewerFeedback(): { feedback: string; say: (message: string) => void } {
  const [feedback, setFeedback] = useState('');
  const timerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => {
    if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
  }, []);
  const say = useCallback((message: string) => {
    if (!message) return;
    setFeedback(message);
    if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setFeedback(''), 2400);
  }, []);
  return { feedback, say };
}
