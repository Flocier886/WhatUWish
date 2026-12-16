import { Download, LoaderCircle, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { Dialog } from '@/components/ui';
import type { ConversationFile } from '@/gateways/ConversationFileApi';
import { conversationFileApi } from '@/gateways/ConversationFileApi';
import { artifactRendererRegistry } from '@/features/artifacts/renderers/artifactRenderers';
import type { ArtifactPreviewValue } from '@/features/artifacts/useArtifactPreview';
import styles from '@/features/artifacts/ArtifactPreview.module.css';

/** 服务端已校验的二进制预览类型；其余一律按文本解码。 */
const BINARY_PREVIEW_KINDS = new Set(['image', 'pdf', 'docx', 'pptx', 'legacy-doc', 'spreadsheet']);

/** 输入文件沿用版本化 Artifact Renderer，但正文只从文件会话 API 获取。 */
export function ConversationFilePreviewDialog({ file, onClose, fallbackFocusRef }: {
  file?: ConversationFile;
  onClose(): void;
  fallbackFocusRef?: RefObject<HTMLElement | null>;
}) {
  const scrollRootRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [value, setValue] = useState<ArtifactPreviewValue>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const Renderer = artifactRendererRegistry.resolve(file?.preview ?? undefined);
  const fileId = file?.fileId;
  const sessionId = file?.sessionId;
  const previewKind = file?.preview?.kind;

  // 对话框关闭或切换文件时撤销 Blob URL，避免把旧图片留在浏览器内存。
  useEffect(() => {
    if (!fileId || !sessionId || !Renderer) return;
    let active = true;
    let objectUrl: string | undefined;
    setValue(undefined);
    setError(undefined);
    setLoading(true);
    void conversationFileApi.content(sessionId, fileId, 'preview').then(async (blob) => {
      if (!active) return;
      if (previewKind && BINARY_PREVIEW_KINDS.has(previewKind)) {
        objectUrl = URL.createObjectURL(blob);
        setValue({ kind: 'binary', objectUrl });
      } else {
        setValue({ kind: 'text', content: await blob.text() });
      }
    }).catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : '文件内容暂时不可用。');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [fileId, sessionId, previewKind, Renderer]);

  const download = async () => {
    if (!file) return;
    try {
      const blob = await conversationFileApi.content(file.sessionId, file.fileId, 'download');
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = file.name;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '下载失败。');
    }
  };

  // Esc 分级：元素选择态下第一次 Esc 只退出选择（弹窗保留），无选择态时交回 Dialog 关闭。
  // Dialog 在 document capture 阶段处理 Escape；这里 preventDefault 阻止关闭，并
  // stopPropagation 阻止 renderer 再处理同一次按键（window capture 本地层仍优先）。
  const handleEscapeKeyDown = (event: KeyboardEvent) => {
    const exitSelection = contentRef.current?.querySelector<HTMLButtonElement>('button[aria-label="退出元素选择"]');
    if (!exitSelection) return;
    event.preventDefault();
    event.stopPropagation();
    exitSelection.click();
    exitSelection.focus();
  };

  return <Dialog open={Boolean(file)} onClose={onClose} chrome="none"
    className={styles.dialog} overlayClassName={styles.overlay}
    labelledBy={titleId} title={file?.name ?? '文件'} contentRef={contentRef}
    fallbackFocusRef={fallbackFocusRef} onEscapeKeyDown={handleEscapeKeyDown}>
    <header className={styles.header}>
      <div className={styles.identity}><h2 id={titleId}>{file?.name ?? '文件'}</h2>
        <p>{file?.mimeType} · {file?.size.toLocaleString()} B</p></div>
      <div className={styles.actions}>
        <button type="button" className={styles.iconButton} onClick={() => { void download(); }} aria-label="下载文件" title="下载文件"><Download size={18} /></button>
        <button type="button" className={styles.iconButton} onClick={onClose} aria-label="关闭文件预览" title="关闭文件预览"><X size={19} /></button>
      </div>
    </header>
    <div ref={scrollRootRef} className={styles.scrollRoot} tabIndex={0} role="region" aria-label={`${file?.name ?? '文件'}预览内容`}>
      {loading && <div className={styles.state} role="status"><LoaderCircle size={20} />正在加载文件内容</div>}
      {error && <div className={styles.state} role="alert">{error}</div>}
      {!loading && !error && value && Renderer && <Renderer preview={value} scrollRootRef={scrollRootRef} />}
      {!loading && !error && !Renderer && <div className={styles.state}>此文件可下载。</div>}
    </div>
  </Dialog>;
}
