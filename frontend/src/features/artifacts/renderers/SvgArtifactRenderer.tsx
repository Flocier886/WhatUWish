import { useEffect, useState } from 'react';
import type { ArtifactRendererProps } from './MarkdownArtifactRenderer';
import styles from './SvgArtifactRenderer.module.css';

/**
 * SVG 只以 `<img>` 渲染：不直出 HTML，不执行脚本，不注入 innerHTML。
 * 文本内容转成 `image/svg+xml` 的临时 Blob URL；二进制内容复用数据源的受控 URL。
 */
export function SvgArtifactRenderer({ preview, zoom = 1, fitWidth = false, fileName }: ArtifactRendererProps) {
  const text = preview.kind === 'text' ? preview.content : undefined;
  const [textUrl, setTextUrl] = useState<string>();
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    if (text === undefined) {
      setTextUrl(undefined);
      return;
    }
    const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
    setTextUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [text]);

  useEffect(() => { setBroken(false); }, [preview]);

  const src = preview.kind === 'binary' ? preview.objectUrl : textUrl;
  const width = fitWidth ? '100%' : `${Math.round(zoom * 100)}%`;

  if (!src) {
    return <div className={styles.state} role="status">缺少可渲染的 SVG 内容。</div>;
  }

  return <div className={styles.stage}>
    {broken
      ? <div className={styles.state} role="alert">SVG 图形渲染失败，可切换到源码或下载查看。</div>
      : <img
          className={styles.image}
          src={src}
          alt={fileName ? `SVG 预览 ${fileName}` : 'SVG 产物预览'}
          style={{ width, maxWidth: fitWidth ? '100%' : 'none' }}
          onError={() => setBroken(true)}
        />}
  </div>;
}
