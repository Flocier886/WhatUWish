package com.flocier.infrastructure.dao.po;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * 启动对账使用的会话聚合行：
 * 计数来自 run_ledger，latest_status 取会话下最近开始的一次 Run。
 * 扫描不一致会话时只填 id/sessionId。
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class SessionAggregatePO {
    private Long id;
    private String sessionId;
    private Integer runCount;
    private Integer finishedRunCount;
    private Integer failedRunCount;
    private String latestStatus;
}
