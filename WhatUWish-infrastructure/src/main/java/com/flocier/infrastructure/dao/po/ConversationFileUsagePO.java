package com.flocier.infrastructure.dao.po;

import lombok.Data;

/** 文件配额聚合结果；usedBytes 可能超过 int，统一使用 long。 */
@Data
public class ConversationFileUsagePO {
    private Long usedFiles;
    private Long usedBytes;
}
