package com.flocier.domain.agent.artifact;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Collection;
import java.util.HexFormat;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * T-25：模型可见的产物短别名。
 *
 * <p>完整 Artifact ID 只允许留在 structuredOutput/toolResult/ledger；
 * observation 使用由 ID 稳定派生的短别名，避免暴露 32 位身份。
 * Python 侧 {@code app.runtime.artifact_alias} 必须保持同一算法。</p>
 */
public final class ArtifactAlias {

    public static final String PREFIX = "artifact-";
    public static final int HASH_CHARS = 12;

    private static final Pattern ALIAS_PATTERN = Pattern.compile("^artifact-[0-9a-f]{12}$");
    /** 本系统完整 Artifact ID：32 位 hex，或 8-4-4-4-12 UUID。 */
    private static final Pattern FULL_ID_PATTERN = Pattern.compile(
            "^(?:[0-9a-fA-F]{32}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$");

    private ArtifactAlias() {
    }

    public static String of(String artifactId) {
        if (artifactId == null || artifactId.isBlank()) {
            return "";
        }
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(artifactId.getBytes(StandardCharsets.UTF_8));
            return PREFIX + HexFormat.of().formatHex(digest).substring(0, HASH_CHARS);
        } catch (NoSuchAlgorithmException failure) {
            throw new IllegalStateException("SHA-256 unavailable", failure);
        }
    }

    public static boolean isAlias(String value) {
        return value != null && ALIAS_PATTERN.matcher(value).matches();
    }

    /** 只认完整 ID 形状；工作区路径、长文本、文件名都不是产物身份。 */
    public static boolean isFullId(String value) {
        return value != null && FULL_ID_PATTERN.matcher(value).matches();
    }

    /**
     * T-30b：模型面 observation 的最后一道身份脱敏。
     * 只替换本次调用已知的 artifact 完整 ID，避免误伤正文中的普通哈希或长串。
     */
    public static String redactIds(String text, Collection<String> artifactIds) {
        if (text == null || text.isEmpty() || artifactIds == null || artifactIds.isEmpty()) {
            return text;
        }
        String redacted = text;
        for (String artifactId : artifactIds) {
            if (!isFullId(artifactId)) {
                continue;
            }
            Pattern fullId = Pattern.compile("(?<![0-9a-zA-Z])" + Pattern.quote(artifactId)
                    + "(?![0-9a-zA-Z])");
            Matcher matcher = fullId.matcher(redacted);
            String alias = of(artifactId);
            StringBuilder replaced = new StringBuilder();
            boolean changed = false;
            while (matcher.find()) {
                matcher.appendReplacement(replaced, Matcher.quoteReplacement(alias));
                changed = true;
            }
            if (changed) {
                matcher.appendTail(replaced);
                redacted = replaced.toString();
            }
        }
        return redacted;
    }
}
