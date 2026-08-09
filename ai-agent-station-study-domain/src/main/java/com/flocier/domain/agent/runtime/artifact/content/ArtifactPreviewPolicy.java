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
                || size > PREVIEW_LIMIT_BYTES || !isMarkdown(mimeType, fileName)) {
            return null;
        }
        return ArtifactPreviewDescriptor.markdownV1();
    }

    public static boolean isMarkdown(String mimeType, String fileName) {
        String mime = StringUtils.defaultString(mimeType).trim().toLowerCase(Locale.ROOT);
        String name = StringUtils.defaultString(fileName).trim().toLowerCase(Locale.ROOT);
        return "text/markdown".equals(mime) || "text/x-markdown".equals(mime) || name.endsWith(".md");
    }
}
