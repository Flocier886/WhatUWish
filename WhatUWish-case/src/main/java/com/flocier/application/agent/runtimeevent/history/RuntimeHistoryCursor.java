package com.flocier.application.agent.runtimeevent.history;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.Optional;

/**
 * 历史分页游标：对客户端不透明，绑定排序键与唯一标识。
 * 采用键集分页，避免 offset 在新数据插入时产生重复或遗漏。
 *
 * <p>v1 用于 Run 分页与会话生命周期关闭时的旧列表；v2 额外携带 pinned，
 * 保证置顶/非置顶混排时跨页不重复、不遗漏。</p>
 */
public final class RuntimeHistoryCursor {

    private static final String VERSION_V1 = "v1";
    private static final String VERSION_V2 = "v2";

    private RuntimeHistoryCursor() {
    }

    /** 排序时间 + 唯一标识；pinned 仅 v2 会话游标使用。 */
    public record Cursor(Instant at, String id, boolean pinned) {
        public Cursor(Instant at, String id) {
            this(at, id, false);
        }
    }

    /** v1 游标：排序时间 + 唯一标识。 */
    public static String encode(Instant at, String id) {
        if (at == null || id == null || id.isBlank()) {
            return null;
        }
        return encodeRaw(VERSION_V1 + "|" + at.toEpochMilli() + "|" + id);
    }

    /** v2 会话游标：置顶标记 + 排序时间 + 唯一标识。 */
    public static String encodeSession(boolean pinned, Instant at, String id) {
        if (at == null || id == null || id.isBlank()) {
            return null;
        }
        return encodeRaw(VERSION_V2 + "|" + (pinned ? "1" : "0") + "|" + at.toEpochMilli() + "|" + id);
    }

    public static Optional<Cursor> decode(String value) {
        if (value == null || value.isBlank()) {
            return Optional.empty();
        }
        try {
            String raw = new String(Base64.getUrlDecoder().decode(value.trim()), StandardCharsets.UTF_8);
            if (raw.startsWith(VERSION_V2 + "|")) {
                String[] parts = raw.split("\\|", 4);
                if (parts.length != 4 || parts[3].isBlank()) {
                    return Optional.empty();
                }
                return Optional.of(new Cursor(Instant.ofEpochMilli(Long.parseLong(parts[2])), parts[3],
                        "1".equals(parts[1])));
            }
            if (raw.startsWith(VERSION_V1 + "|")) {
                String[] parts = raw.split("\\|", 3);
                if (parts.length != 3 || parts[2].isBlank()) {
                    return Optional.empty();
                }
                return Optional.of(new Cursor(Instant.ofEpochMilli(Long.parseLong(parts[1])), parts[2]));
            }
            return Optional.empty();
        } catch (IllegalArgumentException failure) {
            return Optional.empty();
        }
    }

    /** 有值时要求可解析；空值表示从第一页开始。 */
    public static Cursor require(String value) {
        return decode(value).orElseThrow(() -> new IllegalArgumentException("无效的分页游标"));
    }

    private static String encodeRaw(String raw) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(raw.getBytes(StandardCharsets.UTF_8));
    }
}
