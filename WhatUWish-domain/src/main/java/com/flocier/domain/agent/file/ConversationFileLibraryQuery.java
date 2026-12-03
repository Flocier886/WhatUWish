package com.flocier.domain.agent.file;

import java.time.Instant;

/**
 * 跨会话文件库的键集查询条件。
 *
 * <p>{@code keyword} 已去空白且未转义；SQL 适配器负责 `%`/`_` 转义。
 * 归属由 conversation_file_session.user_id 决定，空归属仅 ADMIN 可见。</p>
 */
public record ConversationFileLibraryQuery(
        String userId,
        boolean admin,
        String sessionId,
        String keyword,
        Instant cursorCreatedAt,
        String cursorFileId,
        int limit,
        boolean lifecycleEnabled) {
}
