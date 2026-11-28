package com.flocier.application.agent.runtimeevent.history;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.Optional;

/**
 * 历史分页游标：对客户端不透明，绑定排序时间与唯一标识。
 * 采用键集分页，避免 offset 在新数据插入时产生重复或遗漏。
 */
public final class RuntimeHistoryCursor {

    private static final String VERSION = "v1";

    private RuntimeHistoryCursor() {
    }

    /** 排序时间 + 唯一标识。 */
    public record Cursor(Instant at, String id) {
    }

    /** 编码为 Base64URL；缺少排序时间或标识时返回 {@code null}，表示没有下一页。 */
    public static String encode(Instant at, String id) {
        if (at == null || id == null || id.isBlank()) {
            return null;
        }
        String raw = VERSION + "|" + at.toEpochMilli() + "|" + id;
        return Base64.getUrlEncoder().withoutPadding().encodeToString(raw.getBytes(StandardCharsets.UTF_8));
    }

    public static Optional<Cursor> decode(String value) {
        if (value == null || value.isBlank()) {
            return Optional.empty();
        }
        try {
            String raw = new String(Base64.getUrlDecoder().decode(value.trim()), StandardCharsets.UTF_8);
            String[] parts = raw.split("\\|", 3);
            if (parts.length != 3 || !VERSION.equals(parts[0]) || parts[2].isBlank()) {
                return Optional.empty();
            }
            return Optional.of(new Cursor(Instant.ofEpochMilli(Long.parseLong(parts[1])), parts[2]));
        } catch (IllegalArgumentException failure) {
            return Optional.empty();
        }
    }

    /** 有值时要求可解析；空值表示从第一页开始。 */
    public static Cursor require(String value) {
        return decode(value).orElseThrow(() -> new IllegalArgumentException("无效的分页游标"));
    }
}
