package com.flocier.domain.agent.image.policy;

import com.flocier.domain.agent.image.model.ImageWorkbenchGenerationCommand;
import com.flocier.domain.agent.image.model.ImageWorkbenchUpload;
import com.flocier.types.imagegeneration.exception.WorkbenchImageGenerationException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import org.apache.commons.lang3.StringUtils;

/**
 * 图片工作台的工作台侧约束：上传大小、模式推导、图片签名和展示文本。
 *
 * <p>这些规则与 Agent Rich Tool 共享图片执行内核，但入口不同，因此由工作台自己裁决，
 * 不依赖 HTTP 参数解析或 Runtime 上下文。</p>
 */
public final class ImageWorkbenchPolicy {

    /** 单张上传图片上限 10 MiB。 */
    public static final long MAX_SINGLE_BYTES = 10L * 1024L * 1024L;
    /** 一次请求全部上传图片合计上限 50 MiB。 */
    public static final long MAX_TOTAL_BYTES = 50L * 1024L * 1024L;
    /** 参考图与遮罩图各自的最大张数。 */
    public static final int MAX_INPUT_COUNT = 10;
    /** 落账摘要上限 1200 字符。 */
    public static final int SUMMARY_LIMIT = 1200;
    /** 未指定尺寸时只要求去除多余空白，最长 32 字符。 */
    public static final int SIZE_LIMIT = 32;

    private ImageWorkbenchPolicy() {
    }

    /** 校验请求必填项、图片数量、大小与声明 MIME 是否一致。 */
    public static void validate(ImageWorkbenchGenerationCommand command) {
        if (command == null || StringUtils.isAnyBlank(command.getSessionId(), command.getPrompt())) {
            throw new WorkbenchImageGenerationException("image_generation_request_invalid", "图片工作台缺少会话或生成描述。");
        }
        if (StringUtils.isNotBlank(command.getExecutionId()) && !safeExecutionId(command.getExecutionId())) {
            throw new WorkbenchImageGenerationException("image_generation_request_invalid", "图片工作台执行标识格式无效。");
        }
        List<ImageWorkbenchUpload> references = uploads(command.getReferences());
        List<ImageWorkbenchUpload> masks = uploads(command.getMasks());
        if (references.size() > MAX_INPUT_COUNT || masks.size() > MAX_INPUT_COUNT || masks.size() > references.size()) {
            throw new WorkbenchImageGenerationException("image_generation_request_invalid", "参考图或遮罩图数量不符合约束。");
        }
        if ("edits".equals(command.getMode()) && references.isEmpty()) {
            throw new WorkbenchImageGenerationException("image_generation_request_invalid", "edits 模式至少需要一张参考图。");
        }
        long total = 0L;
        for (ImageWorkbenchUpload input : concat(references, masks)) {
            if (input == null || input.getContent() == null || input.getContent().length == 0
                    || input.getContent().length > MAX_SINGLE_BYTES) {
                throw new WorkbenchImageGenerationException("image_generation_request_invalid", "上传图片大小不符合约束。");
            }
            total += input.getContent().length;
            if (total > MAX_TOTAL_BYTES) {
                throw new WorkbenchImageGenerationException("image_generation_request_invalid", "上传图片总大小超过约束。");
            }
            String declared = normalizeMime(input.getDeclaredMimeType());
            String detected = detectedMime(input.getContent());
            if (StringUtils.isNotBlank(declared) && !declared.equals(detected)) {
                throw new WorkbenchImageGenerationException("image_generation_request_invalid", "上传图片类型与内容不一致。");
            }
        }
    }

    /** 客户端预分配的执行标识只允许 URL 安全的短标识，避免持久化与路径注入。 */
    public static boolean safeExecutionId(String value) {
        return value != null && value.trim().matches("[A-Za-z0-9_-]{1,64}");
    }

    /** 未显式指定 images / edits 时，按是否存在参考图推导模式。 */
    public static String resolveMode(String mode, List<?> references) {
        return "images".equals(mode) || "edits".equals(mode) ? mode : references.isEmpty() ? "images" : "edits";
    }

    /** null 列表统一视为空列表，避免调用方到处判空。 */
    public static List<ImageWorkbenchUpload> uploads(List<ImageWorkbenchUpload> values) {
        return values == null ? List.of() : values;
    }

    /** 通过魔数校验栅格图片类型；不支持的内容直接拒绝。 */
    public static String detectedMime(byte[] bytes) {
        if (bytes.length >= 8 && bytes[0] == (byte) 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4e && bytes[3] == 0x47
                && bytes[4] == 0x0d && bytes[5] == 0x0a && bytes[6] == 0x1a && bytes[7] == 0x0a) return "image/png";
        if (bytes.length >= 3 && bytes[0] == (byte) 0xff && bytes[1] == (byte) 0xd8 && bytes[2] == (byte) 0xff) return "image/jpeg";
        if (bytes.length >= 12 && new String(bytes, 0, 4, StandardCharsets.US_ASCII).equals("RIFF")
                && new String(bytes, 8, 4, StandardCharsets.US_ASCII).equals("WEBP")) return "image/webp";
        if (bytes.length >= 6 && (new String(bytes, 0, 6, StandardCharsets.US_ASCII).equals("GIF87a")
                || new String(bytes, 0, 6, StandardCharsets.US_ASCII).equals("GIF89a"))) return "image/gif";
        if (bytes.length >= 2 && bytes[0] == 'B' && bytes[1] == 'M') return "image/bmp";
        throw new WorkbenchImageGenerationException("image_generation_request_invalid", "仅支持 PNG、JPEG、WEBP、GIF 或 BMP 栅格图片。");
    }

    /** 只保留安全展示文件名；缺失时按校验后的 MIME 生成默认名。 */
    public static String safeFileName(String raw, String mimeType, int index) {
        String value = raw == null ? "" : raw.replaceAll("[\\\\/:*?\"<>|\\r\\n]", "_").trim();
        String extension = switch (mimeType) {
            case "image/png" -> ".png";
            case "image/jpeg" -> ".jpg";
            case "image/webp" -> ".webp";
            case "image/gif" -> ".gif";
            default -> ".bmp";
        };
        if (value.isBlank()) return "workbench-input-" + (index + 1) + extension;
        return value.length() > 160 ? value.substring(0, 160) : value;
    }

    /** 去掉 Content-Type 参数并统一小写。 */
    public static String normalizeMime(String value) {
        return value == null ? "" : value.split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
    }

    /** 折叠空白并按上限截断；用于尺寸与展示文本。 */
    public static String normalize(String value, int maximum) {
        String normalized = value == null ? "" : value.trim().replaceAll("\\s+", " ");
        return normalized.length() <= maximum ? normalized : normalized.substring(0, maximum);
    }

    /** 计算输入 Artifact 的 SHA-256，写入账本用于去重与完整性说明。 */
    public static String sha256(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("JVM 不支持 SHA-256", exception);
        }
    }

    /** 统一按字符上限截断落账文本。 */
    public static String limit(String value, int maximum) {
        return value == null || value.length() <= maximum ? value : value.substring(0, maximum);
    }

    private static List<ImageWorkbenchUpload> concat(List<ImageWorkbenchUpload> references, List<ImageWorkbenchUpload> masks) {
        List<ImageWorkbenchUpload> values = new ArrayList<>(references);
        values.addAll(masks);
        return values;
    }
}
