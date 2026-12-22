package com.flocier.domain.agent.artifact.library;

import java.time.Instant;

/**
 * 全局产物库的键集查询条件。
 *
 * <p>{@code keyword} 已去空白且未转义；SQL 适配器负责 `%`/`_` 转义。
 * 归属过滤由适配器按 userId/admin 与统一归属规则完成，服务层不预先展开归属集合。</p>
 */
public record ArtifactLibraryQuery(
        String userId,
        boolean admin,
        String artifactType,
        String sessionId,
        String keyword,
        Instant createdAfter,
        Instant cursorCreatedAt,
        String cursorArtifactId,
        int limit,
        boolean lifecycleEnabled) {
}
