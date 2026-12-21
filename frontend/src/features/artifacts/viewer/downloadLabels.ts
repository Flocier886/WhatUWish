import type { ArtifactDownloadState } from '../useArtifactDownload';

export interface DownloadButtonCopy {
  ariaLabel: string;
  label: string;
  title: string;
}

/** 方向 A 顶部工具栏短标签：下载 / 下载中… / 重试（失败）。 */
export function toolbarDownloadCopy(
  state: ArtifactDownloadState,
  name: string,
  offline = false,
): DownloadButtonCopy {
  if (state === 'LOADING') {
    return { ariaLabel: `下载中… ${name}`, label: '下载中…', title: '下载中…' };
  }
  if (state === 'ERROR') {
    return { ariaLabel: `重试下载 ${name}`, label: '重试', title: '下载失败，点击重试' };
  }
  return {
    ariaLabel: `下载文件 ${name}`,
    label: '下载',
    title: offline ? '离线时无法下载' : '下载文件',
  };
}

/** 主按钮（下载卡 / 空态）长标签：下载文件 / 下载中… / 重新下载。 */
export function primaryDownloadCopy(state: ArtifactDownloadState, name: string): DownloadButtonCopy {
  if (state === 'LOADING') {
    return { ariaLabel: `下载中… ${name}`, label: '下载中…', title: '下载中…' };
  }
  if (state === 'ERROR') {
    return { ariaLabel: `重新下载 ${name}`, label: '重新下载', title: '下载失败，点击重试' };
  }
  return { ariaLabel: `下载文件 ${name}`, label: '下载文件', title: '下载文件' };
}

export const DOWNLOAD_FAILED_COPY = '下载失败，未开始保存。请检查网络连接后重试。';
