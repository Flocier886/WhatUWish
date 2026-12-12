import { Box } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import type { ArtifactRendererProps } from './MarkdownArtifactRenderer';
import styles from './Model3dArtifactRenderer.module.css';

const GenUiModel3D = lazy(() => import('@/features/genui/GenUiModel3D'));

/**
 * 3D 复用现有 GenUiModel3D；GLB/GLTF 都转成受控 Blob URL，
 * 不把存储地址拼进 URL。Three.js 仍由 GenUiModel3D 内部按需加载。
 */
export function Model3dArtifactRenderer({ preview, descriptor }: ArtifactRendererProps) {
  const text = preview.kind === 'text' ? preview.content : undefined;
  const [textUrl, setTextUrl] = useState<string>();

  useEffect(() => {
    if (text === undefined) { setTextUrl(undefined); return; }
    const type = descriptor?.params?.format === 'gltf' ? 'model/gltf+json' : 'model/gltf-binary';
    const url = URL.createObjectURL(new Blob([text], { type }));
    setTextUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [descriptor?.params?.format, text]);

  const src = preview.kind === 'binary' ? preview.objectUrl : textUrl;
  if (!src) return <div className={styles.state} role="status"><Box size={20} />3D 内容尚未就绪。</div>;

  return <div className={styles.stage}>
    <Suspense fallback={<div className={styles.state} role="status">正在加载 3D 查看器…</div>}>
      <GenUiModel3D src={src} height={460} caption={undefined} />
    </Suspense>
  </div>;
}
