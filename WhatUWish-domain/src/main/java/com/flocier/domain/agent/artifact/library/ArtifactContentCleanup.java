package com.flocier.domain.agent.artifact.library;

import java.util.Map;

/**
 * 软删除产物对象清理在既有 {@code ext_json} 内使用的保留键与判定。
 *
 * <p>不新增列/表：清理成功后写 {@link #EXT_CLEANED_AT}；因共享对象被保留时写
 * {@link #EXT_RETAINED_SHARED_AT}，避免每轮重复扫描。两键均为 ISO-8601 时间字符串。</p>
 */
public final class ArtifactContentCleanup {

    public static final String EXT_CLEANED_AT = "contentCleanedAt";
    public static final String EXT_RETAINED_SHARED_AT = "contentCleanupRetainedSharedAt";

    private ArtifactContentCleanup() {
    }

    public static boolean alreadyHandled(Map<String, Object> ext) {
        if (ext == null || ext.isEmpty()) {
            return false;
        }
        return hasText(ext.get(EXT_CLEANED_AT)) || hasText(ext.get(EXT_RETAINED_SHARED_AT));
    }

    private static boolean hasText(Object value) {
        return value != null && !String.valueOf(value).isBlank();
    }
}
