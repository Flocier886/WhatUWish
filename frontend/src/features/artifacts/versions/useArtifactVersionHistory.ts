import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  asArtifactVersionDataSource, ArtifactVersionError,
  type ArtifactContentDataSource,
} from '../gateway/ArtifactContentDataSource';
import {
  safeArtifactVersions, safeVersionCount, safeVersionId,
  type ArtifactVersion,
} from '../view/ArtifactView';

export type ArtifactVersionNoticeTone = 'info' | 'success' | 'warning' | 'error';

export interface ArtifactVersionNotice {
  tone: ArtifactVersionNoticeTone;
  title?: string;
  text: string;
}

export type ArtifactVersionListState = 'IDLE' | 'LOADING' | 'READY' | 'ERROR';

interface UseArtifactVersionHistoryOptions {
  runId?: string;
  artifactId: string;
  dataSource: ArtifactContentDataSource;
  initialVersionCount?: number;
  initialCurrentVersionId?: string;
  initialVersions?: ArtifactVersion[];
  /** 访问态不可用时不做静默版本探测（例如已删除产物不应请求正文 API）。 */
  discoveryEnabled?: boolean;
  /** 恢复成功后刷新当前预览；调用方递增刷新 token。 */
  onCurrentRestored?(): void;
}

const STALE_NOTICE = '版本已变化，已刷新版本列表。';

function noticeFor(error: unknown, fallback: string): ArtifactVersionNotice {
  if (error instanceof ArtifactVersionError) {
    if (error.versionCode === 'VERSION_NOT_FOUND' || error.versionCode === 'NOT_FOUND') {
      return { tone: 'error', text: '这个版本不存在或已被移除。' };
    }
    if (error.versionCode === 'VERSION_STALE' || error.versionCode === 'VERSION_CONFLICT') {
      return { tone: 'warning', text: STALE_NOTICE };
    }
    if (error.versionCode === 'VERSION_STORAGE_UNAVAILABLE') {
      return { tone: 'error', text: '该版本的存储暂时不可用。' };
    }
    if (error.versionCode === 'FORBIDDEN') {
      return { tone: 'error', text: '当前账号无权查看这个版本。' };
    }
  }
  return { tone: 'error', text: fallback };
}

/**
 * T-20261212-145：产物版本历史的受控状态。
 *
 * - 版本身份只来自 `/versions` 与 restore 响应，不按文件名/索引猜版本；
 * - 关闭或切换产物会清空上一个产物的版本身份；
 * - restore 成功/409 后都以重新拉取 `/versions` 为准。
 */
export function useArtifactVersionHistory({
  runId, artifactId, dataSource, initialVersionCount, initialCurrentVersionId, initialVersions,
  discoveryEnabled = true, onCurrentRestored,
}: UseArtifactVersionHistoryOptions) {
  const initialRef = useRef({ initialVersionCount, initialCurrentVersionId, initialVersions });
  initialRef.current = { initialVersionCount, initialCurrentVersionId, initialVersions };

  const source = useMemo(() => asArtifactVersionDataSource(dataSource), [dataSource]);
  const [panelOpen, setPanelOpen] = useState(false);
  const [versions, setVersions] = useState<ArtifactVersion[]>(() => initialVersions ?? []);
  const [currentVersionId, setCurrentVersionId] = useState<string | undefined>(initialCurrentVersionId);
  const [versionCount, setVersionCount] = useState<number>(initialVersionCount ?? initialVersions?.length ?? 0);
  const [listState, setListState] = useState<ArtifactVersionListState>('IDLE');
  const [selectedVersionId, setSelectedVersionId] = useState<string>();
  const [restoreTargetId, setRestoreTargetId] = useState<string>();
  const [restoring, setRestoring] = useState(false);
  const [notice, setNotice] = useState<ArtifactVersionNotice>();
  const requestRef = useRef(0);

  // 切换产物/关闭查看器后不能残留上一个产物的版本选择或恢复目标。
  useEffect(() => {
    const initial = initialRef.current;
    requestRef.current += 1;
    setPanelOpen(false);
    setVersions(initial.initialVersions ?? []);
    setCurrentVersionId(initial.initialCurrentVersionId);
    setVersionCount(initial.initialVersionCount ?? initial.initialVersions?.length ?? 0);
    setListState('IDLE');
    setSelectedVersionId(undefined);
    setRestoreTargetId(undefined);
    setRestoring(false);
    setNotice(undefined);
  }, [artifactId, runId]);

  const applyList = useCallback((nextVersions: ArtifactVersion[], nextCount: number, nextCurrent?: string) => {
    setVersions(nextVersions);
    setVersionCount(nextCount);
    setCurrentVersionId(nextCurrent ?? nextVersions.find((version) => version.current)?.versionId);
    setSelectedVersionId((current) => (
      current && nextVersions.some((version) => version.versionId === current) ? current : undefined
    ));
    if (nextCount < 2) {
      setPanelOpen(false);
      setSelectedVersionId(undefined);
    }
  }, []);

  const loadVersions = useCallback(async (quiet = false) => {
    if (!source || !runId) return;
    const request = ++requestRef.current;
    if (!quiet) {
      setListState('LOADING');
      setNotice(undefined);
    }
    try {
      const list = await source.listVersions(runId, artifactId);
      if (request !== requestRef.current) return;
      applyList(list.versions, list.versionCount, list.currentVersionId);
      setListState('READY');
    } catch (error) {
      if (request !== requestRef.current) return;
      setListState('ERROR');
      if (!quiet) setNotice(noticeFor(error, '版本列表暂时无法加载，请稍后重试。'));
    }
  }, [applyList, artifactId, runId, source]);

  // R1：ARTIFACT_CREATED 事件视图不携带版本字段；挂载/切换产物时静默探测一次，
  // 入口仍由服务端 versionCount >= 2 驱动。失败时保持隐藏，不弹全局错误。
  useEffect(() => {
    if (!source || !runId || !discoveryEnabled) return;
    const initial = initialRef.current;
    const initialCount = initial.initialVersionCount ?? initial.initialVersions?.length ?? 0;
    if (initialCount >= 2) return;
    void loadVersions(true);
  }, [artifactId, discoveryEnabled, loadVersions, runId, source]);

  const togglePanel = useCallback(() => {
    if (panelOpen) {
      setPanelOpen(false);
      return;
    }
    setPanelOpen(true);
    void loadVersions();
  }, [loadVersions, panelOpen]);

  const closePanel = useCallback(() => setPanelOpen(false), []);

  const selectVersion = useCallback((versionId: string) => {
    const target = versions.find((version) => version.versionId === versionId && !version.current);
    if (!target) return;
    setSelectedVersionId(target.versionId);
    setPanelOpen(false);
  }, [versions]);

  const showCurrent = useCallback(() => setSelectedVersionId(undefined), []);

  const requestRestore = useCallback((versionId: string) => {
    if (!source) return;
    const target = versions.find((version) => version.versionId === versionId && !version.current);
    if (!target) return;
    setRestoreTargetId(target.versionId);
  }, [source, versions]);

  const closeRestore = useCallback(() => {
    setRestoreTargetId(undefined);
    setRestoring(false);
  }, []);

  const dismissNotice = useCallback(() => setNotice(undefined), []);

  /** 预览/下载等版本内容请求失败：区分 stale/not-found，避免只显示通用错误。 */
  const reportContentError = useCallback((error: unknown) => {
    // 组件卸载/切换版本时的主动 abort 不是用户可见错误。
    if (error instanceof DOMException && error.name === 'AbortError') return;
    if (error instanceof ArtifactVersionError
      && (error.versionCode === 'VERSION_STALE' || error.versionCode === 'VERSION_CONFLICT')) {
      setNotice({ tone: 'warning', text: STALE_NOTICE });
      void loadVersions(true);
      return;
    }
    if (error instanceof ArtifactVersionError
      && (error.versionCode === 'VERSION_NOT_FOUND' || error.versionCode === 'NOT_FOUND')) {
      setNotice({ tone: 'error', text: '这个版本不存在或已被移除。' });
      setSelectedVersionId(undefined);
      void loadVersions(true);
      return;
    }
    setNotice(noticeFor(error, '版本预览暂时不可用，请稍后重试。'));
  }, [loadVersions]);

  const restoreTarget = restoreTargetId
    ? versions.find((version) => version.versionId === restoreTargetId)
    : undefined;

  const confirmRestore = useCallback(async () => {
    if (!restoreTarget || !source || !runId || restoring) return;
    setRestoring(true);
    try {
      const restored = await source.restoreVersion(runId, artifactId, restoreTarget.versionId);
      const nextVersions = safeArtifactVersions(restored?.versions);
      const nextCount = safeVersionCount(restored?.versionCount) ?? nextVersions?.length;
      const nextCurrent = safeVersionId(restored?.currentVersionId) ?? nextVersions?.find((version) => version.current)?.versionId;
      if (nextVersions && nextCount !== undefined) applyList(nextVersions, nextCount, nextCurrent);
      else if (nextCurrent) setCurrentVersionId(nextCurrent);
      setSelectedVersionId(undefined);
      setRestoreTargetId(undefined);
      setNotice({ tone: 'success', title: '已恢复', text: `已恢复到版本 ${restoreTarget.index}，当前版本已更新。` });
      onCurrentRestored?.();
      // 服务端是版本列表的权威；响应只用于立即反馈，最终以重取为准。
      await loadVersions(true);
    } catch (error) {
      const code = error instanceof ArtifactVersionError ? error.versionCode : undefined;
      if (code === 'VERSION_STALE' || code === 'VERSION_CONFLICT') {
        setNotice({ tone: 'warning', text: STALE_NOTICE });
        await loadVersions(true);
      } else if (code === 'VERSION_NOT_FOUND' || code === 'NOT_FOUND') {
        setNotice({ tone: 'error', text: '这个版本不存在或已被移除。' });
        setSelectedVersionId(undefined);
        setRestoreTargetId(undefined);
        await loadVersions(true);
      } else if (code === 'VERSION_STORAGE_UNAVAILABLE') {
        setNotice({ tone: 'error', text: '该版本的存储已不可用，无法恢复。' });
      } else if (code === 'FORBIDDEN') {
        setNotice({ tone: 'error', text: '当前账号无权恢复这个版本。' });
      } else {
        setNotice({ tone: 'error', text: '恢复失败，请稍后重试。' });
      }
    } finally {
      setRestoring(false);
    }
  }, [applyList, artifactId, loadVersions, onCurrentRestored, restoreTarget, restoring, runId, source]);

  const selectedVersion = selectedVersionId
    ? versions.find((version) => version.versionId === selectedVersionId && !version.current)
    : undefined;
  const activeCurrentVersionId = currentVersionId ?? versions.find((version) => version.current)?.versionId;

  return {
    canUseVersions: Boolean(source && runId),
    versionCount,
    versions,
    currentVersionId: activeCurrentVersionId,
    selectedVersion,
    panelOpen,
    listState,
    notice,
    restoreTarget,
    restoring,
    togglePanel,
    closePanel,
    loadVersions,
    selectVersion,
    showCurrent,
    requestRestore,
    closeRestore,
    confirmRestore,
    reportContentError,
    dismissNotice,
  };
}

export type ArtifactVersionHistory = ReturnType<typeof useArtifactVersionHistory>;
