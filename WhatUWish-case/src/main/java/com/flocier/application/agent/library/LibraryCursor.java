package com.flocier.application.agent.library;

import com.flocier.types.exception.BadRequestException;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;

/**
 * 产物库/文件库共用的不透明键集游标：base64url("v1|epochMillis|id")。
 *
 * <p>非法或损坏的游标必须报 400，不能静默从头开始，否则客户端会重复第一页。</p>
 */
public final class LibraryCursor {

    private static final String VERSION = "v1";

    private LibraryCursor() {
    }

    public record Cursor(Instant at, String id) {
    }

    public static String encode(Instant at, String id) {
        if (at == null || id == null || id.isBlank()) {
            return null;
        }
        String raw = VERSION + "|" + at.toEpochMilli() + "|" + id;
        return Base64.getUrlEncoder().withoutPadding()
                .encodeToString(raw.getBytes(StandardCharsets.UTF_8));
    }

    /** 空值表示第一页；非法值抛 400 INVALID_CURSOR。 */
    public static Cursor decode(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        try {
            String raw = new String(Base64.getUrlDecoder().decode(value.trim()), StandardCharsets.UTF_8);
            String[] parts = raw.split("\\|", 3);
            if (parts.length != 3 || !VERSION.equals(parts[0]) || parts[2].isBlank()) {
                throw invalid();
            }
            return new Cursor(Instant.ofEpochMilli(Long.parseLong(parts[1])), parts[2]);
        } catch (IllegalArgumentException failure) {
            throw invalid();
        }
    }

    private static BadRequestException invalid() {
        return new BadRequestException("INVALID_CURSOR", "分页游标无效");
    }
}
