import { AlertCircle, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ArtifactRendererProps } from './MarkdownArtifactRenderer';
import styles from './MediaArtifactRenderer.module.css';

/**
 * 视频/音频使用原生控件播放受控 Blob。整块 blob 就绪后浏览器可本地拖动进度，
 * 不依赖 Range；解码失败必须给人话原因和下一步。
 */
export function MediaArtifactRenderer({ preview, descriptor, onDownload, onRetry }: ArtifactRendererProps) {
  const [failed, setFailed] = useState(false);
  const kind = descriptor?.kind === 'audio' ? 'audio' : 'video';
  const src = preview.kind === 'binary' ? preview.objectUrl : undefined;

  useEffect(() => { setFailed(false); }, [src]);

  if (!src) {
    return <div className={styles.state} role="status">媒体内容尚未就绪。</div>;
  }

  return <div className={styles.wrap}>
    {kind === 'video'
      ? <video
          className={styles.video}
          src={src}
          controls
          playsInline
          preload="metadata"
          aria-label="视频预览"
          onError={() => setFailed(true)}
        />
      : <div className={styles.audioCard}>
          <audio
            className={styles.audio}
            src={src}
            controls
            preload="metadata"
            aria-label="音频预览"
            onError={() => setFailed(true)}
          />
        </div>}
    {failed && <div className={styles.error} role="alert">
      <AlertCircle size={16} aria-hidden="true" />
      <div>
        <strong>媒体无法播放</strong>
        <p>文件可能已损坏或浏览器不支持该编码。</p>
      </div>
      <div className={styles.errorActions}>
        {onRetry && <button type="button" onClick={onRetry}><RefreshCw size={14} />重试</button>}
        {onDownload && <button type="button" onClick={onDownload}>下载</button>}
      </div>
    </div>}
  </div>;
}
