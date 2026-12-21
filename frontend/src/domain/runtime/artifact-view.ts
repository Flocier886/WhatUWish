/**
 * T-05 冻结的 ArtifactViewV1（前端只消费安全字段）。
 * T-309 D179：契约类型下沉到 domain，避免 ArtifactReference.view 继续使用 unknown；
 * features 查看器与 event-reducer 共用同一类型，不再保留 domain → features 的类型壳。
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
