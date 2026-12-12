import { formatByteSize } from '../preview/previewKindCatalog';
import { DiffView } from './DiffView';
import type { ArtifactRendererProps } from './MarkdownArtifactRenderer';

/** 产物 diff：只消费受认证文本内容，解析失败由 DiffView 降级为纯文本。 */
export function DiffArtifactRenderer({
  preview, size, fileName, wrap = false, onWrapChange, onDownload,
}: ArtifactRendererProps) {
  const content = preview.kind === 'text' ? preview.content : '';
  const contentBytes = new TextEncoder().encode(content).length;
  const truncatedBySize = size !== undefined && size > contentBytes;
  return <DiffView
    content={content}
    fileName={fileName}
    wrap={wrap}
    onWrapChange={onWrapChange}
    onDownload={onDownload}
    truncated={truncatedBySize}
    sizeLabel={formatByteSize(size)}
  />;
}
