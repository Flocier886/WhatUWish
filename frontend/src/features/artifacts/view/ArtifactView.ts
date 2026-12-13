import type { ArtifactReference } from '@/domain/runtime/types';

/**
 * T-05 冻结的 ArtifactViewV1（前端只消费安全字段）。
 * 这里独立定义而不是改 domain/runtime/types.ts：共享类型由 W1 接线时统一接入。
 */
export interface ArtifactViewAccessV1 {
  state: 'AVAILABLE' | 'UNAVAILABLE' | 'FORBIDDEN' | 'NOT_FOUND';
  missingReason?: 'DELETED' | 'EXPIRED' | 'ACCESS_DENIED' | 'STORAGE_UNAVAILABLE' | 'UNKNOWN' | null;
  missingMessage?: string | null;
}

export interface ArtifactViewPreviewV1 {
  kind: string;
  schemaVersion: string;
  params?: Record<string, unknown> | null;
}

/**
 * T-166：后端在“访问可用、格式已识别、但文件超过该类型预览上限”时给出的原因。
 * 目前只有 OVERSIZE；旧数据/旧事件没有该字段。
 */
export interface ArtifactPreviewUnavailable {
  reason: 'OVERSIZE';
  size: number;
  limit: number;
}

export interface ArtifactViewProvenanceV1 {
  sourceType?: string | null;
  sourceName?: string | null;
  toolInvocationId?: string | null;
  toolCallId?: string | null;
  stepNo?: number | null;
  stage?: string | null;
  /** T-07：生成该产物的 Run 原始任务；缺失为 null。 */
  runTask?: string | null;
}

/** T-20261212-145：服务端受控版本读模型；versionId 不是 storageKey。 */
export interface ArtifactVersionViewV1 {
  versionId: string;
  index: number;
  createdAt?: string | null;
  size?: number | null;
  sourceToolName?: string | null;
  current?: boolean;
}

/** 归一化后的版本项；非法/敏感字段在进入查看器前已被丢弃。 */
export interface ArtifactVersion {
  versionId: string;
  index: number;
  createdAt?: string;
  size?: number;
  sourceToolName?: string;
  current: boolean;
}

export interface ArtifactViewV1 {
  schemaVersion?: string;
  artifactId: string;
  reference?: string;
  /** T-35 全局库 additive 字段：产物所属 Run；图片工作台为执行 ID。 */
  runId?: string | null;
  /** T-35 全局库 additive 字段：产物登记会话。 */
  sessionId?: string | null;
  /** T-35 全局库 additive 字段：账本原始文件名。 */
  originFileName?: string | null;
  /** T-35 全局库 additive 字段：ISO-8601 创建时间。 */
  createdAt?: string | null;
  name: string;
  artifactType?: string;
  mimeType?: string | null;
  size?: number | null;
  summary?: string | null;
  visibility?: 'VISIBLE' | 'RESTRICTED';
  primary?: boolean | null;
  relativePath?: string | null;
  access: ArtifactViewAccessV1;
  preview?: ArtifactViewPreviewV1 | null;
  /** T-166 additive：仅超限且格式已识别时出现；旧数据缺失。 */
  previewUnavailable?: ArtifactPreviewUnavailable | null;
  capabilities?: { preview?: boolean; download?: boolean };
  provenance?: ArtifactViewProvenanceV1;
  /** T-20261212-145 additive：含当前版本；旧产物缺失时按无历史处理。 */
  versionCount?: number | null;
  /** 当前版本句柄；不暴露 storageKey。 */
  currentVersionId?: string | null;
  /** 最旧→最新，当前版本最后；旧产物可空。 */
  versions?: ArtifactVersionViewV1[] | null;
}

/** 归一化后的视图：扁平旧字段与 view 字段统一成同一读取面。 */
export interface ArtifactView {
  artifactId: string;
  runId?: string;
  reference: string;
  name: string;
  artifactType: string;
  mimeType?: string;
  size?: number;
  summary?: string;
  visibility: 'VISIBLE' | 'RESTRICTED';
  primary: boolean;
  relativePath?: string;
  /** T-134：会话内按时间排序；缺失时回退 Run 开始时间。 */
  createdAt?: string;
  access: ArtifactViewAccessV1;
  preview?: ArtifactViewPreviewV1;
  /** T-166：超限原因；只有通过受控校验的值才会进入查看器。 */
  previewUnavailable?: ArtifactPreviewUnavailable;
  capabilities: { preview: boolean; download: boolean };
  provenance: ArtifactViewProvenanceV1;
  /** T-20261212-145：versionCount >= 2 时才显示版本入口。 */
  versionCount?: number;
  currentVersionId?: string;
  versions?: ArtifactVersion[];
  /** 是否来自 T-05 view；false 表示旧事件按扁平字段归一化。 */
  hasContractView: boolean;
}

export interface ArtifactViewOptions {
  /** 调用方 runId 优先于 view.provenance 中的任何来源字段。 */
  runId?: string;
  /** RunCompletedPayload.primaryArtifactId；view.primary 缺失时使用。 */
  primaryArtifactId?: string;
}

const RELATIVE_PATH = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;

/** 只接受受控相对路径；非法值降级为 undefined，绝不展示绝对路径或存储地址。 */
export function safeRelativePath(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length === 0 || value.length > 255) return undefined;
  if (value !== value.trim() || value.includes('\\') || value.startsWith('/')) return undefined;
  if (!RELATIVE_PATH.test(value)) return undefined;
  if (value.split('/').some((segment) => segment === '.' || segment === '..')) return undefined;
  return value;
}

function safeText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

function safeNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function safePositiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * T-166：只接受 reason='OVERSIZE' 且 size/limit 为有限正数。
 * 非法值整体忽略（保持旧“格式不支持”语义），不猜测、不补默认上限。
 */
export function safePreviewUnavailable(value: unknown): ArtifactPreviewUnavailable | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const candidate = value as Record<string, unknown>;
  if (candidate.reason !== 'OVERSIZE') return undefined;
  const size = safePositiveNumber(candidate.size);
  const limit = safePositiveNumber(candidate.limit);
  if (size === undefined || limit === undefined) return undefined;
  return { reason: 'OVERSIZE', size, limit };
}

/** 版本句柄只接受服务端 `ver-…` 形态；任何含路径/存储语义的值一律丢弃。 */
const VERSION_ID = /^ver-[a-z0-9-]{1,60}$/;

export function safeVersionId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return VERSION_ID.test(trimmed) ? trimmed : undefined;
}

export function safeVersionCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 10_000
    ? value : undefined;
}

/** 一次性白名单清洗版本项；不保留任何额外键（storageKey/hash/路径等）。 */
export function safeArtifactVersion(value: unknown): ArtifactVersion | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const candidate = value as Record<string, unknown>;
  const versionId = safeVersionId(candidate.versionId);
  const index = safeNumber(candidate.index);
  if (!versionId || index === undefined || !Number.isInteger(index) || index < 1) return undefined;
  const createdAt = safeText(candidate.createdAt);
  const size = safeNumber(candidate.size);
  const sourceToolName = safeText(candidate.sourceToolName);
  return {
    versionId,
    index,
    ...(createdAt && createdAt.length <= 64 ? { createdAt } : {}),
    ...(size !== undefined ? { size } : {}),
    ...(sourceToolName && sourceToolName.length <= 128 ? { sourceToolName } : {}),
    current: candidate.current === true,
  };
}

export function safeArtifactVersions(value: unknown): ArtifactVersion[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const versions = value.flatMap((item): ArtifactVersion[] => {
    const version = safeArtifactVersion(item);
    if (!version || seen.has(version.versionId)) return [];
    seen.add(version.versionId);
    return [version];
  });
  if (versions.length === 0) return undefined;
  // 服务端已按最旧→最新返回；这里再保证“当前版本最后”，避免旧后端顺序漂移。
  return versions.sort((left, right) => (left.current === right.current ? left.index - right.index : left.current ? 1 : -1));
}

function normalizePreview(value: unknown): ArtifactViewPreviewV1 | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const candidate = value as Record<string, unknown>;
  const kind = safeText(candidate.kind);
  const schemaVersion = safeText(candidate.schemaVersion);
  if (!kind || !schemaVersion) return undefined;
  const params = candidate.params && typeof candidate.params === 'object' && !Array.isArray(candidate.params)
    ? candidate.params as Record<string, unknown>
    : undefined;
  return { kind, schemaVersion, ...(params ? { params } : {}) };
}

function normalizeAccess(value: unknown, fallback: ArtifactReference['accessState']): ArtifactViewAccessV1 {
  const candidate = value && typeof value === 'object' ? value as Record<string, unknown> : undefined;
  const state = candidate?.state;
  const normalizedState = state === 'UNAVAILABLE' || state === 'FORBIDDEN' || state === 'NOT_FOUND' || state === 'AVAILABLE'
    ? state
    : fallback ?? 'AVAILABLE';
  const reason = candidate?.missingReason;
  const missingReason = reason === 'DELETED' || reason === 'EXPIRED' || reason === 'ACCESS_DENIED'
    || reason === 'STORAGE_UNAVAILABLE' || reason === 'UNKNOWN' ? reason : undefined;
  return {
    state: normalizedState,
    missingReason,
    missingMessage: safeText(candidate?.missingMessage),
  };
}

function normalizeProvenance(value: unknown, artifact: ArtifactReference): ArtifactViewProvenanceV1 {
  const candidate = value && typeof value === 'object' ? value as Record<string, unknown> : undefined;
  return {
    sourceType: safeText(candidate?.sourceType),
    sourceName: safeText(candidate?.sourceName),
    toolInvocationId: safeText(candidate?.toolInvocationId) ?? safeText(artifact.sourceToolInvocationId),
    toolCallId: safeText(candidate?.toolCallId),
    stepNo: typeof candidate?.stepNo === 'number' ? candidate.stepNo : undefined,
    stage: safeText(candidate?.stage) ?? safeText(artifact.sourceStage),
    runTask: safeText(candidate?.runTask),
  };
}

/** 读取 artifact.view（W1 接线后存在）；这里只做结构校验，不信任敏感字段。 */
export function contractView(artifact: ArtifactReference): ArtifactViewV1 | undefined {
  const value = (artifact as ArtifactReference & { view?: unknown }).view;
  if (!value || typeof value !== 'object') return undefined;
  const candidate = value as Record<string, unknown>;
  if (!safeText(candidate.artifactId) || !safeText(candidate.name)) return undefined;
  return value as ArtifactViewV1;
}

/**
 * 把实时/回放产物归一化为查看器读取面。
 * view 存在时逐字段以 view 为准；runId 参数优先；旧事件用扁平字段补齐。
 */
export function fromReference(artifact: ArtifactReference, options: ArtifactViewOptions = {}): ArtifactView {
  const view = contractView(artifact);
  const access = normalizeAccess(view?.access, artifact.accessState);
  // view 存在时以 view 为准：即使 view.preview 为 null，也不回退到扁平字段。
  const preview = view ? normalizePreview(view.preview) : normalizePreview(artifact.preview);
  // T-166：旧数据/旧事件没有该字段；非法值忽略，不伪造超限原因。
  const previewUnavailable = view ? safePreviewUnavailable(view.previewUnavailable) : undefined;
  const capabilities = {
    preview: Boolean(view ? view.capabilities?.preview ?? false : artifact.previewSupported ?? preview),
    download: Boolean(view ? view.capabilities?.download ?? false : artifact.downloadSupported ?? true),
  };
  const primary = view?.primary === true
    || Boolean(options.primaryArtifactId && options.primaryArtifactId === artifact.artifactId);
  const versions = view ? safeArtifactVersions(view.versions) : undefined;
  const versionCount = safeVersionCount(view?.versionCount) ?? versions?.length;
  const currentVersionId = safeVersionId(view?.currentVersionId)
    ?? versions?.find((version) => version.current)?.versionId;
  return {
    artifactId: safeText(view?.artifactId) ?? artifact.artifactId,
    runId: options.runId ?? artifact.runId,
    reference: safeText(view?.reference) ?? artifact.reference,
    name: safeText(view?.name) ?? artifact.name,
    artifactType: safeText(view?.artifactType) ?? artifact.artifactType,
    mimeType: safeText(view?.mimeType) ?? safeText(artifact.mimeType),
    size: safeNumber(view?.size) ?? safeNumber(artifact.size),
    summary: safeText(view?.summary) ?? safeText(artifact.summary),
    visibility: view?.visibility === 'RESTRICTED' || artifact.visibility === 'RESTRICTED' ? 'RESTRICTED' : 'VISIBLE',
    primary,
    relativePath: safeRelativePath(view?.relativePath),
    createdAt: safeText(view?.createdAt),
    access,
    preview,
    ...(previewUnavailable ? { previewUnavailable } : {}),
    capabilities,
    provenance: normalizeProvenance(view?.provenance, artifact),
    ...(versionCount !== undefined ? { versionCount } : {}),
    ...(currentVersionId ? { currentVersionId } : {}),
    ...(versions ? { versions } : {}),
    hasContractView: Boolean(view),
  };
}

/** 版本入口的产品口径：至少 2 个版本（含当前）。 */
export function hasVersionHistory(view: ArtifactView): boolean {
  return (view.versionCount ?? view.versions?.length ?? 0) >= 2;
}

export interface ArtifactAccessPresentation {
  state: ArtifactViewAccessV1['state'];
  title: string;
  message: string;
  tone: 'info' | 'warning' | 'danger';
  canRetry: boolean;
  canDownload: boolean;
}

/** 五种访问态的固定文案与动作；查看器、列表、卡片共用。 */
export function accessPresentation(view: ArtifactView): ArtifactAccessPresentation {
  const message = safeText(view.access.missingMessage);
  if (view.access.state === 'AVAILABLE') {
    return { state: 'AVAILABLE', title: '可访问', message: '', tone: 'info', canRetry: false, canDownload: view.capabilities.download };
  }
  if (view.access.state === 'UNAVAILABLE') {
    return {
      state: 'UNAVAILABLE',
      title: '暂不可读',
      message: message ?? '产物暂时无法读取，请稍后重试',
      tone: 'warning',
      canRetry: true,
      canDownload: view.capabilities.download,
    };
  }
  if (view.access.state === 'FORBIDDEN') {
    return {
      state: 'FORBIDDEN',
      title: '无权限',
      message: message ?? '当前账号无权查看这个文件。下载也受权限限制。可以切换到有权限的账号，或联系文件所有者。',
      tone: 'danger',
      canRetry: false,
      canDownload: false,
    };
  }
  return {
    state: 'NOT_FOUND',
    title: view.access.missingReason === 'DELETED' ? '已删除' : '不可用',
    message: message ?? (view.access.missingReason === 'DELETED' ? '产物已被删除' : '这个文件不存在或已被删除。'),
    tone: 'danger',
    canRetry: false,
    canDownload: false,
  };
}

export function isPreviewAvailable(view: ArtifactView): boolean {
  return view.access.state === 'AVAILABLE' && Boolean(view.preview) && !view.previewUnavailable;
}
