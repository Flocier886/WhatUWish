package com.flocier.domain.agent.runtime.artifact.content;

import org.apache.commons.lang3.StringUtils;

import java.util.Locale;

/** Artifact 预览格式、访问状态和大小预算的唯一判定策略。 */
public final class ArtifactPreviewPolicy {
    public static final long PREVIEW_LIMIT_BYTES = 64L * 1024L;

    private ArtifactPreviewPolicy() {
    }

    public static ArtifactPreviewDescriptor describe(ArtifactAccessState accessState, String mimeType,
                                                     String fileName, Long size) {
        if (accessState != ArtifactAccessState.AVAILABLE || size == null || size < 0
                || size > PREVIEW_LIMIT_BYTES) {
            return null;
        }
        if (isMarkdown(mimeType, fileName)) {
            return ArtifactPreviewDescriptor.markdownV1();
        }
        return null;
    }

    /**
     * 正式 Artifact 可显式声明 preview profile；未知、版本不匹配或与内容类型冲突时一律拒绝。
     * 未声明 profile 的历史 Markdown Artifact 仍按既有兼容规则处理。
     */
    public static ArtifactPreviewDescriptor describe(ArtifactAccessState accessState, String mimeType,
                                                     String fileName, Long size,
                                                     ArtifactPreviewDescriptor declared) {
        if (declared == null) {
            return describe(accessState, mimeType, fileName, size);
        }
        if (accessState != ArtifactAccessState.AVAILABLE || size == null || size < 0
                || size > PREVIEW_LIMIT_BYTES || !ArtifactPreviewDescriptor.V1.equals(declared.getSchemaVersion())) {
            return null;
        }
        if (ArtifactPreviewDescriptor.MARKDOWN_KIND.equals(declared.getKind()) && isMarkdown(mimeType, fileName)) {
            return ArtifactPreviewDescriptor.markdownV1();
        }
        if (ArtifactPreviewDescriptor.HTML_KIND.equals(declared.getKind()) && isHtml(mimeType, fileName)
                && !isHtmlSlides(mimeType, fileName)) {
            return ArtifactPreviewDescriptor.htmlV1();
        }
        if (ArtifactPreviewDescriptor.HTML_SLIDES_KIND.equals(declared.getKind()) && isHtmlSlides(mimeType, fileName)) {
            return ArtifactPreviewDescriptor.htmlSlidesV1();
        }
        return null;
    }

    public static boolean isMarkdown(String mimeType, String fileName) {
        String mime = StringUtils.defaultString(mimeType).trim().toLowerCase(Locale.ROOT);
        String name = StringUtils.defaultString(fileName).trim().toLowerCase(Locale.ROOT);
        return "text/markdown".equals(mime) || "text/x-markdown".equals(mime) || name.endsWith(".md");
    }

    public static boolean isHtml(String mimeType, String fileName) {
        String mime = StringUtils.defaultString(mimeType).trim().toLowerCase(Locale.ROOT);
        String name = StringUtils.defaultString(fileName).trim().toLowerCase(Locale.ROOT);
        return "text/html".equals(mime) || "application/xhtml+xml".equals(mime)
                || name.endsWith(".html") || name.endsWith(".htm");
    }

    /** Slides 由 Report Python 协议以受控 MIME 声明，不能只根据文件名猜测。 */
    public static boolean isHtmlSlides(String mimeType, String fileName) {
        String mime = StringUtils.defaultString(mimeType).trim().toLowerCase(Locale.ROOT);
        return "text/html+slides".equals(mime) || "application/vnd.flocier.html-slides".equals(mime);
    }
}
