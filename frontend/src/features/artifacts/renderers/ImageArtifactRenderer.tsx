import type { ArtifactRendererProps } from './MarkdownArtifactRenderer';
import styles from './ImageArtifactRenderer.module.css';

/**
 * 图片预览：受控 Blob URL + 透明底棋盘格 + 缩放/适应宽度。
 * 不按文件名猜类型；alt 使用已清洗的产物文件名。
 */
export function ImageArtifactRenderer({ preview, zoom = 1, fitWidth = false, fileName }: ArtifactRendererProps) {
  if (preview.kind !== 'binary') return null;
  const width = fitWidth ? '100%' : `${Math.round(zoom * 100)}%`;
  return <figure className={styles.figure}>
    <div className={styles.checker}>
      <img
        className={styles.image}
        src={preview.objectUrl}
        alt={fileName ? `图片预览 ${fileName}` : '图片预览'}
        style={{ width, maxWidth: fitWidth ? '100%' : 'none', height: 'auto' }}
      />
    </div>
  </figure>;
}
