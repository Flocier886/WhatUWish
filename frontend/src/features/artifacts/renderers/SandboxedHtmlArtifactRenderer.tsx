import { useEffect, useRef } from 'react';
import type { ArtifactRendererProps } from './MarkdownArtifactRenderer';
import {
  buildWebElementPickerBootstrapScript,
  WEB_ELEMENT_PICKER_BOOTSTRAP_MARKER,
} from '@/features/web-element-picker/bootstrapScript';
import styles from './SandboxedHtmlArtifactRenderer.module.css';

const CSP = [
  "default-src 'none'",
  "img-src data: blob: https:",
  "style-src 'unsafe-inline' https://unpkg.com https://cdn.jsdelivr.net",
  "font-src data: https://unpkg.com https://cdn.jsdelivr.net",
  "script-src 'unsafe-inline' https://unpkg.com https://cdn.jsdelivr.net",
  "connect-src 'none'",
  "media-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
].join('; ');

function injectPickerBootstrap(documentContent: string, bootstrapScript: string): string {
  const tag = `<script ${WEB_ELEMENT_PICKER_BOOTSTRAP_MARKER}>${bootstrapScript}</script>`;
  if (/<\/body>/iu.test(documentContent)) return documentContent.replace(/<\/body>/iu, `${tag}</body>`);
  if (/<\/html>/iu.test(documentContent)) return documentContent.replace(/<\/html>/iu, `${tag}</html>`);
  return `${documentContent}${tag}`;
}

export function isolatedDocument(content: string, bootstrapScript?: string): string {
  const policy = `<meta http-equiv="Content-Security-Policy" content="${CSP}">`;
  const documentStart = content.search(/<!doctype\s+html|<html[\s>]/iu);
  // 即使模型在文档前误输出了说明或推理文本，也只能把 HTML 文档本身交给 iframe；
  // 否则浏览器会将 meta 当作 body 内容而忽略 CSP。
  const documentContent = documentStart >= 0 ? content.slice(documentStart) : content;
  let isolated: string;
  if (/<head[\s>]/iu.test(documentContent)) isolated = documentContent.replace(/<head([^>]*)>/iu, `<head$1>${policy}`);
  // 模型有时会返回完整的 <html><body> 文档但省略 <head>。不能再额外包一层 html，
  // 否则浏览器会将 CSP meta 重排到 body 并忽略，从而破坏隔离页面的资源约束。
  else if (/<html[\s>]/iu.test(documentContent)) isolated = documentContent.replace(/<html([^>]*)>/iu, `<html$1><head>${policy}</head>`);
  else isolated = `<!doctype html><html><head>${policy}</head><body>${documentContent}</body></html>`;
  return bootstrapScript ? injectPickerBootstrap(isolated, bootstrapScript) : isolated;
}

/** T-20261214-193：可选挂载点；默认不注入、不回调，现有预览行为不变。 */
export interface HtmlPickerMountOptions {
  /** 在 srcDoc 末尾注入 `cute-picker:*` postMessage bootstrap。 */
  bootstrap?: boolean;
  /** iframe 装载/重载后回传元素；卸载时回传 null。 */
  onIframeReady?: (iframe: HTMLIFrameElement | null) => void;
}

interface SandboxedHtmlArtifactRendererProps extends ArtifactRendererProps {
  /** `true` = 注入 bootstrap；对象可同时注册 iframe 回调。 */
  picker?: boolean | HtmlPickerMountOptions;
}

function resolvePickerOptions(picker: SandboxedHtmlArtifactRendererProps['picker']): HtmlPickerMountOptions | undefined {
  if (!picker) return undefined;
  return picker === true ? { bootstrap: true } : picker;
}

export interface SandboxedHtmlFrameProps {
  preview: ArtifactRendererProps['preview'];
  picker?: boolean | HtmlPickerMountOptions;
  className?: string;
}

/**
 * 隔离 HTML iframe 本体：sandbox/CSP/picker 注入逻辑与普通 HTML 预览共用，
 * 供 `html-slides` 演示舞台填满 16:9 容器（不改 sandbox 与 CSP）。
 */
export function SandboxedHtmlFrame({ preview, picker, className }: SandboxedHtmlFrameProps) {
  const content = preview.kind === 'text' ? preview.content : '';
  const pickerOptions = resolvePickerOptions(picker);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const srcDoc = isolatedDocument(
    content,
    pickerOptions?.bootstrap ? buildWebElementPickerBootstrapScript() : undefined,
  );
  const onIframeReady = pickerOptions?.onIframeReady;

  useEffect(() => {
    if (!onIframeReady) return;
    onIframeReady(frameRef.current);
    return () => onIframeReady(null);
    // srcDoc 变化会让 iframe 重新装载；重新回传元素，调用方需重建控制器。
  }, [onIframeReady, srcDoc]);

  return <iframe
    ref={frameRef}
    className={className}
    title="隔离的 HTML Artifact 预览"
    sandbox="allow-scripts"
    referrerPolicy="no-referrer"
    srcDoc={srcDoc}
  />;
}

/**
 * HTML 与 Slides 只允许在无同源权限的 sandbox iframe 中预览。
 * iframe 与主应用隔离；CSP 仅允许 master Report 实际需要的 unpkg/jsDelivr 静态样式与 ECharts 脚本，
 * 仍禁止连接接口、表单、对象和导航，Slides 的本地脚本可在沙箱内完成翻页。
 *
 * T-20261214-193：可选注入网页元素选择 bootstrap；sandbox 保持 `allow-scripts`，
 * 不加 `allow-same-origin`，选择结果只经 postMessage 回传。
 */
export function SandboxedHtmlArtifactRenderer({ preview, picker }: SandboxedHtmlArtifactRendererProps) {
  return <SandboxedHtmlFrame preview={preview} picker={picker} className={styles.frame} />;
}
