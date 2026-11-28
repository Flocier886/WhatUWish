package com.flocier.domain.agent.runtime.file;

import com.flocier.domain.agent.runtime.artifact.content.ArtifactPreviewDescriptor;
import com.flocier.types.artifact.model.ArtifactAccessState;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactPreviewPolicy;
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

    /** 对文本 UTF-8 和栅格图片签名做校验；声明与字节不符时降为下载型内容。 */
    public static String effectiveMime(String mime, String name, byte[] content) {
        boolean markdown = "text/markdown".equals(mime) || "text/x-markdown".equals(mime)
                || ("application/octet-stream".equals(mime) && name.toLowerCase(Locale.ROOT).endsWith(".md"));
        if (ArtifactPreviewPolicy.isPlainText(mime) || markdown) {
            return ArtifactPreviewPolicy.isUtf8Text(content) ? (markdown ? "text/markdown" : mime)
                    : "application/octet-stream";
        }
        if (ArtifactPreviewPolicy.isPreviewableRasterImage(mime)
                && !ArtifactPreviewPolicy.matchesRasterSignature(mime, content)) {
            return "application/octet-stream";
        }
        return mime;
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
        if (ArtifactPreviewPolicy.isPreviewableRasterImage(file.mimeType())) {
            return ArtifactPreviewPolicy.describe(state, file.mimeType(), file.displayName(), file.fileSize(),
                    ArtifactPreviewDescriptor.imageV1());
        }
        return null;
    }
}
