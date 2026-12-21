import { useEffect, useRef, useState } from 'react';
import type { ArtifactReference } from '@/domain/runtime/types';
import {
  ArtifactContentError, type ArtifactContentDataSource, type ArtifactContentErrorCode,
  type ArtifactPreviewContent,
} from '../gateway/ArtifactContentDataSource';
import { previewKindMeta, previewOversize } from '../preview/previewKindCatalog';
import type { ArtifactPreviewValue } from '../useArtifactPreview';

/**
 * T-20261213-139d：PDF Range 阈值（冻结）。
 * ≥ 该值且数据源支持 loadPreviewRange 时走按需区间；否则保持整包 blob。
 */
export const PDF_RANGE_MIN_BYTES = 4 * 1024 * 1024;

export type CachedPreviewStatus = 'IDLE' | 'LOADING' | 'READY' | ArtifactContentErrorCode | 'OVERSIZE' | 'UNSUPPORTED';

export interface CachedPreviewEntry {
  status: CachedPreviewStatus;
  value?: ArtifactPreviewValue;
  /** 仅内存；不进入 props、不落盘、不展示。 */
  etag?: string;
  /** HEAD 预检发现的字节数；仅内存，供超限文案显示，不写 DOM 属性/URL/日志。 */
  size?: number;
}

/**
 * T-134：会话内产物预览缓存。
 *
 * - 只缓存已经打开过的产物；切换产物不重复下载，非当前产物不预加载。
 * - 离开产物工作区（组件卸载）时统一 revoke 所有 object URL。
 * - T-139c：显式刷新在有条件 GET 能力时后台校验，304 保留当前 object URL；
 *   200 替换后释放旧 URL；失败保留可读旧内容。
 */
export interface ArtifactPreviewCache {
  entries: Map<string, CachedPreviewEntry>;
}

export function artifactPreviewCacheKey(runId: string | undefined, artifactId: string): string {
  return `${runId ?? ''}::${artifactId}`;
}

export function createArtifactPreviewCache(): ArtifactPreviewCache {
  return { entries: new Map() };
}

export function releaseCachedPreview(cache: ArtifactPreviewCache, key: string): void {
  const entry = cache.entries.get(key);
  if (entry?.value?.kind === 'binary') URL.revokeObjectURL(entry.value.objectUrl);
  cache.entries.delete(key);
}

export function releaseAllCachedPreviews(cache: ArtifactPreviewCache): void {
  [...cache.entries.keys()].forEach((key) => releaseCachedPreview(cache, key));
}

interface UseArtifactPreviewCacheOptions {
  cacheKey: string;
  artifact?: ArtifactReference;
  open: boolean;
  supported: boolean;
  oversize: boolean;
  dataSource: ArtifactContentDataSource;
  cache: ArtifactPreviewCache;
  /** 每次显式刷新递增；只在数据源有条件能力时由工作区保留缓存条目。 */
  refreshToken: number;
}

function errorCode(error: unknown): ArtifactContentErrorCode {
  return error instanceof ArtifactContentError ? error.code : 'NETWORK_ERROR';
}

/** HEAD 预检只对确定为二进制读取的 kind 发生；文本/混合 kind 不额外请求。 */
const BINARY_KIND_FAMILIES = new Set(['image', 'video', 'audio', 'model3d']);
const BINARY_DOCUMENT_KINDS = new Set(['pdf', 'docx', 'legacy-doc', 'pptx']);

function binaryPreviewKind(kind?: string | null): boolean {
  if (!kind) return false;
  if (BINARY_DOCUMENT_KINDS.has(kind)) return true;
  return BINARY_KIND_FAMILIES.has(previewKindMeta(kind).family);
}

function validSize(size?: number): number | undefined {
  return typeof size === 'number' && Number.isFinite(size) && size >= 0 ? size : undefined;
}

/** 403/404/409 是 HEAD 的硬拒绝；其它 HEAD 失败允许回退正文 GET。 */
function hardContentError(error: unknown): ArtifactContentError | undefined {
  if (!(error instanceof ArtifactContentError)) return undefined;
  return error.code === 'FORBIDDEN' || error.code === 'NOT_FOUND' || error.code === 'UNAVAILABLE'
    ? error
    : undefined;
}

function toPreviewValue(content: ArtifactPreviewContent): ArtifactPreviewValue {
  return content.kind === 'text' ? content : { kind: 'binary', objectUrl: URL.createObjectURL(content.blob) };
}

/** 等 React 用新内容提交后再释放旧 object URL，避免替换瞬间旧 DOM 仍引用已撤销地址。 */
function retireBinaryValue(value?: ArtifactPreviewValue): void {
  if (value?.kind !== 'binary') return;
  const objectUrl = value.objectUrl;
  setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
}

export function useArtifactPreviewCacheEntry({
  cacheKey, artifact, open, supported, oversize, dataSource, cache, refreshToken,
}: UseArtifactPreviewCacheOptions): CachedPreviewEntry {
  const [state, setState] = useState<CachedPreviewEntry>(() => cache.entries.get(cacheKey) ?? { status: 'IDLE' });
  const attemptRef = useRef(0);
  const lastRunRef = useRef<{ cacheKey: string; refreshToken: number } | undefined>(undefined);

  useEffect(() => {
    if (!open) {
      setState({ status: 'IDLE' });
      return;
    }
    if (oversize) {
      const entry: CachedPreviewEntry = { status: 'OVERSIZE' };
      cache.entries.set(cacheKey, entry);
      setState(entry);
      return;
    }
    if (!supported) {
      const entry: CachedPreviewEntry = { status: 'UNSUPPORTED' };
      cache.entries.set(cacheKey, entry);
      setState(entry);
      return;
    }
    if (!artifact?.runId) {
      const entry: CachedPreviewEntry = { status: 'UNAVAILABLE' };
      cache.entries.set(cacheKey, entry);
      setState(entry);
      return;
    }
    const runId = artifact.runId;

    const previousRun = lastRunRef.current;
    lastRunRef.current = { cacheKey, refreshToken };
    const explicitRefresh = previousRun?.cacheKey === cacheKey && refreshToken > previousRun.refreshToken;

    const cached = cache.entries.get(cacheKey);
    if (cached?.status === 'READY') {
      setState(cached);
      // T-139d：range 值没有整包缓存，显式刷新保持按需读取，不降级为整包下载。
      if (cached.value?.kind === 'pdf-range') return;
      if (!explicitRefresh) return;
      if (typeof dataSource.loadPreviewConditional === 'function') {
        // 显式刷新：保持 READY，不重建 object URL，不闪加载态。
        const attempt = ++attemptRef.current;
        const controller = new AbortController();
        const conditional = dataSource.loadPreviewConditional.bind(dataSource);
        void conditional(runId, artifact.artifactId, controller.signal,
          cached.etag ? { ifNoneMatch: cached.etag } : undefined,
        ).then((result) => {
          if (controller.signal.aborted || attemptRef.current !== attempt) return;
          if (result.status === 'not-modified') return; // 内容未变：保留当前条目与 object URL
          const value = toPreviewValue(result.content);
          const ready: CachedPreviewEntry = {
            status: 'READY',
            value,
            ...(result.etag !== undefined ? { etag: result.etag } : {}),
          };
          cache.entries.set(cacheKey, ready);
          setState(ready);
          retireBinaryValue(cached.value);
        }).catch(() => {
          if (controller.signal.aborted || attemptRef.current !== attempt) return;
          // 刷新失败不打断阅读：保留旧 READY，不把已可读内容替换成错误态。
        });

        return () => {
          controller.abort();
          attemptRef.current += 1;
        };
      }
      // 旧数据源没有条件 GET：显式刷新释放缓存后走整包重载，状态回到 LOADING。
      cache.entries.delete(cacheKey);
      retireBinaryValue(cached.value);
    }

    const attempt = ++attemptRef.current;
    const controller = new AbortController();
    const loading: CachedPreviewEntry = { status: 'LOADING' };
    cache.entries.set(cacheKey, loading);
    setState(loading);

    const loadInitial = async (): Promise<CachedPreviewEntry | undefined> => {
      const kind = artifact.preview?.kind;
      let knownSize = validSize(artifact.size);
      let knownEtag: string | undefined;
      const inspect = dataSource.inspectPreview?.bind(dataSource);
      if (inspect && knownSize === undefined && binaryPreviewKind(kind)) {
        let metadata;
        try {
          metadata = await inspect(runId, artifact.artifactId, controller.signal);
        } catch (error) {
          if (controller.signal.aborted || attemptRef.current !== attempt) return undefined;
          const hard = hardContentError(error);
          if (hard) return { status: hard.code };
          // HEAD 不可用（405/501/5xx/网络）：不阻断，继续正文 GET。
          metadata = undefined;
        }
        if (controller.signal.aborted || attemptRef.current !== attempt) return undefined;
        if (metadata?.size !== undefined) knownSize = metadata.size;
        if (metadata?.etag !== undefined) knownEtag = metadata.etag;
        if (previewOversize(kind, knownSize).oversize) {
          // 下载前判定超限：不发正文 GET；把 HEAD 发现的大小回传给超限文案。
          return {
            status: 'OVERSIZE',
            ...(knownSize !== undefined ? { size: knownSize } : {}),
          };
        }
      }

      // T-139d：大 PDF 走 Range；条件不满足（小文件/大小未知/数据源无能力）继续整包。
      const rangeLoader = dataSource.loadPreviewRange?.bind(dataSource);
      if (kind === 'pdf' && rangeLoader && knownSize !== undefined && knownSize >= PDF_RANGE_MIN_BYTES) {
        let fallbackStarted = false;
        /** Range 首次失败（非 abort）回退整包一次；成功后条目变为 binary，不再重试 Range。 */
        const fallbackToWholeFile = async (): Promise<void> => {
          if (fallbackStarted) return;
          fallbackStarted = true;
          if (controller.signal.aborted || attemptRef.current !== attempt) return;
          try {
            const content = await dataSource.loadPreview(runId, artifact.artifactId, controller.signal);
            if (controller.signal.aborted || attemptRef.current !== attempt) return;
            const ready: CachedPreviewEntry = { status: 'READY', value: toPreviewValue(content) };
            cache.entries.set(cacheKey, ready);
            setState(ready);
          } catch (error) {
            if (controller.signal.aborted || attemptRef.current !== attempt) return;
            const failed: CachedPreviewEntry = { status: errorCode(error) };
            cache.entries.set(cacheKey, failed);
            setState(failed);
          }
        };
        const value: ArtifactPreviewValue = {
          kind: 'pdf-range',
          totalSize: knownSize,
          ...(knownEtag !== undefined ? { etag: knownEtag } : {}),
          loadRange: async (start, endInclusive, signal) => {
            try {
              return await rangeLoader(runId, artifact.artifactId, signal, { start, endInclusive });
            } catch (error) {
              if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error;
              void fallbackToWholeFile();
              throw error;
            }
          },
        };
        return {
          status: 'READY',
          value,
          ...(knownEtag !== undefined ? { etag: knownEtag } : {}),
        };
      }

      let content: ArtifactPreviewContent;
      let etag: string | undefined;
      const conditional = dataSource.loadPreviewConditional?.bind(dataSource);
      if (conditional) {
        // 首次打开不带 If-None-Match，只借 200 响应把 ETag 存入内存缓存。
        const result = await conditional(runId, artifact.artifactId, controller.signal);
        if (result.status === 'not-modified') {
          // 本地无缓存却收到 304 属于异常路径，不伪造内容。
          throw new ArtifactContentError('NETWORK_ERROR');
        }
        content = result.content;
        etag = result.etag;
      } else {
        content = await dataSource.loadPreview(runId, artifact.artifactId, controller.signal);
      }
      if (controller.signal.aborted || attemptRef.current !== attempt) return undefined;
      return {
        status: 'READY',
        value: toPreviewValue(content),
        ...(etag !== undefined ? { etag } : {}),
      };
    };

    void loadInitial().then((entry) => {
      if (!entry) return;
      if (controller.signal.aborted || attemptRef.current !== attempt) {
        retireBinaryValue(entry.value);
        return;
      }
      cache.entries.set(cacheKey, entry);
      setState(entry);
    }).catch((error: unknown) => {
      if (controller.signal.aborted || attemptRef.current !== attempt) return;
      const failed: CachedPreviewEntry = { status: errorCode(error) };
      cache.entries.set(cacheKey, failed);
      setState(failed);
    });

    return () => {
      controller.abort();
      attemptRef.current += 1;
      if (cache.entries.get(cacheKey)?.status === 'LOADING') cache.entries.delete(cacheKey);
    };
  }, [
    artifact?.artifactId, artifact?.preview?.kind, artifact?.runId, artifact?.size,
    cache, cacheKey, dataSource, open, oversize, refreshToken, supported,
  ]);

  return state;
}
