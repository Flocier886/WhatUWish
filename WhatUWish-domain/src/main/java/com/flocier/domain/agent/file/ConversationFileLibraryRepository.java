package com.flocier.domain.agent.file;

import java.util.List;

/**
 * 跨会话文件库的查询 Port；只返回安全元数据，不读取对象内容。
 */
public interface ConversationFileLibraryRepository {

    /** 按 created_at DESC, file_id DESC 返回严格位于游标之后的一页（最多 query.limit 条）。 */
    List<ConversationFileRecord> findPage(ConversationFileLibraryQuery query);

    /** 当前用户未移除文件的已用数量与字节数。 */
    ConversationFileUsage usage(String userId, boolean admin, boolean lifecycleEnabled);
}
