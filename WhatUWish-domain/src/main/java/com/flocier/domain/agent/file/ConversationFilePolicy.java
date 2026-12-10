package com.flocier.domain.agent.file;

import com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor;
import com.flocier.types.artifact.model.ArtifactAccessState;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewPolicy;
import com.flocier.types.file.exception.ConversationFileAccessException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;

/**
 * 会话文件的上传、命名与预览判定规则。
 *
 * <p>本类只做纯规则判断，不读写仓储或对象存储；case 层负责把判定结果接入上传、
 * 选择与访问流程。</p>
 */
public final class ConversationFilePolicy {

    private ConversationFilePolicy() {
    }

    /** 上传声明的空文件与超限在读取正文前就拒绝，避免无界内存占用。 */
    public static void validateDeclaredSize(long declaredSize, int maxFileBytes) {
        if (declaredSize <= 0) {
            throw new ConversationFileAccessException("FILE_EMPTY");
        }
        if (declaredSize > maxFileBytes) {
            throw new ConversationFileAccessException("FILE_TOO_LARGE");
        }
    }

    /** 实际读取长度必须与声明一致且不超过上限，避免客户端伪造文件大小。 */
    public static void validateContentLength(int contentLength, long declaredSize, int maxFileBytes) {
        if (contentLength == 0) {
            throw new ConversationFileAccessException("FILE_EMPTY");
        }
        if (contentLength > maxFileBytes) {
            throw new ConversationFileAccessException("FILE_TOO_LARGE");
        }
        if (contentLength != declaredSize) {
            throw new ConversationFileAccessException("FILE_SIZE_MISMATCH");
        }
    }

    /** 选择列表不得超量、含空白 ID 或重复 ID。 */
    public static void validateSelection(List<String> fileIds, int maxFilesPerSession) {
        if (fileIds.size() > maxFilesPerSession
                || fileIds.stream().anyMatch(id -> id == null || id.isBlank())
                || new HashSet<>(fileIds).size() != fileIds.size()) {
            throw new ConversationFileAccessException("FILE_SELECTION_INVALID");
        }
    }

    /** 只保留安全的展示文件名；空名、`.`、`..` 与超长名统一降级。 */
    public static String safeName(String name) {
        String value = name == null ? "" : name.replace('\\', '/');
        value = value.substring(value.lastIndexOf('/') + 1).replaceAll("[\\p{Cntrl}]", "").trim();
        if (value.isBlank() || ".".equals(value) || "..".equals(value)) {
            return "attachment.bin";
        }
        return value.length() > 255 ? value.substring(0, 255) : value;
    }

    /** 只接受规范的 type/subtype，其余降级为二进制流。 */
    public static String normalizeMime(String value) {
        if (value == null || value.isBlank()) {
            return "application/octet-stream";
        }
        String mime = value.split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
        return mime.length() <= 128 && mime.matches("[a-z0-9!#$&^_.+-]+/[a-z0-9!#$&^_.+-]+")
                ? mime : "application/octet-stream";
    }

    private static final String OCTET_STREAM = "application/octet-stream";

    /**
     * 对文本 UTF-8 和栅格图片签名做校验；声明与字节不符时降为下载型内容。
     *
     * <p>V-04：浏览器常把 .txt/.json 等文本文件报成 application/octet-stream（或空 MIME）。
     * 仅在这种情况下按扩展名归一化到安全文本类型；浏览器已声明具体 MIME 时保持原值。
     * 未知扩展继续 application/octet-stream。</p>
     */
    public static String effectiveMime(String mime, String name, byte[] content) {
        boolean genericBrowserMime = isGenericBrowserMime(mime);
        String resolved = genericBrowserMime ? mimeForExtension(name) : mime;
        boolean markdown = "text/markdown".equalsIgnoreCase(resolved)
                || "text/x-markdown".equalsIgnoreCase(resolved);
        if (ArtifactPreviewPolicy.isPlainText(resolved) || markdown) {
            return ArtifactPreviewPolicy.isUtf8Text(content) ? (markdown ? "text/markdown" : resolved)
                    : OCTET_STREAM;
        }
        // 归一化出的文本类型同样要求 UTF-8；已声明的具体 MIME 不因内容校验被改写。
        if (genericBrowserMime && isTextual(resolved) && !ArtifactPreviewPolicy.isUtf8Text(content)) {
            return OCTET_STREAM;
        }
        if (ArtifactPreviewPolicy.isPreviewableRasterImage(resolved)
                && !ArtifactPreviewPolicy.matchesRasterSignature(resolved, content)) {
            return OCTET_STREAM;
        }
        return resolved;
    }

    private static boolean isGenericBrowserMime(String mime) {
        if (mime == null || mime.isBlank()) {
            return true;
        }
        return OCTET_STREAM.equalsIgnoreCase(mime.split(";", 2)[0].trim());
    }

    /** 仅映射安全、常见且可按扩展名判定的文本类型；未知扩展保持二进制流。 */
    private static String mimeForExtension(String name) {
        String lower = name == null ? "" : name.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".txt") || lower.endsWith(".log")) return "text/plain";
        if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "text/markdown";
        if (lower.endsWith(".csv")) return "text/csv";
        if (lower.endsWith(".tsv")) return "text/tab-separated-values";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".xml")) return "application/xml";
        if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return "application/yaml";
        return OCTET_STREAM;
    }

    private static boolean isTextual(String mime) {
        String value = mime == null ? "" : mime.split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
        return value.startsWith("text/")
                || "application/json".equals(value)
                || "application/xml".equals(value)
                || "application/yaml".equals(value)
                || "application/x-yaml".equals(value);
    }

    public static String sha256(byte[] value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 unavailable", exception);
        }
    }

    /** 生成版本化 Reader 合同；REMOVED/UNAVAILABLE 与不安全内容均没有预览描述。 */
    public static ArtifactPreviewDescriptor previewDescriptor(ConversationFileRecord file) {
        if (!file.ready()) {
            return null;
        }
        ArtifactAccessState state = ArtifactAccessState.AVAILABLE;
        if (file.fileSize() <= ArtifactPreviewPolicy.PREVIEW_LIMIT_BYTES
                && ArtifactPreviewPolicy.isPlainText(file.mimeType())) {
            return ArtifactPreviewDescriptor.textV1();
        }
        if ("text/markdown".equals(file.mimeType()) || "text/x-markdown".equals(file.mimeType())) {
            return ArtifactPreviewPolicy.describe(state, file.mimeType(), file.displayName(), file.fileSize());
        }
        if (ArtifactPreviewPolicy.isPptx(file.mimeType(), file.displayName())) {
            return ArtifactPreviewPolicy.describe(state, file.mimeType(), file.displayName(), file.fileSize(),
                    ArtifactPreviewDescriptor.pptxV1());
        }
        if (ArtifactPreviewPolicy.isLegacyDoc(file.mimeType(), file.displayName())) {
            return ArtifactPreviewPolicy.describe(state, file.mimeType(), file.displayName(), file.fileSize(),
                    ArtifactPreviewDescriptor.legacyDocV1());
        }
        if (ArtifactPreviewPolicy.isPreviewableRasterImage(file.mimeType())) {
            return ArtifactPreviewPolicy.describe(state, file.mimeType(), file.displayName(), file.fileSize(),
                    ArtifactPreviewDescriptor.imageV1());
        }
        return null;
    }
}
