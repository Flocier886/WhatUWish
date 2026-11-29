package com.flocier.infrastructure.dao.po;

import lombok.Data;
import java.time.LocalDateTime;

/** 文件会话授权表映射：tokenHash 是令牌摘要，active_file_count 由 SQL 原子更新。 */
@Data
public class ConversationFileSessionPO {
    private String sessionId;
    /** 所属用户；历史数据为空。 */
    private String userId;
    private String tokenHash;
    private LocalDateTime createdAt;
    private LocalDateTime expiresAt;
    /** 随会话软删除；迁移前不存在该列。 */
    private LocalDateTime deletedAt;
}
