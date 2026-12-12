package com.flocier.domain.agent.ledger.model.entity;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.Instant;

/** Run 维度的查询条件对象。 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class LedgerRunQueryEntity {
    /** 指定 runId 查询。 */
    private String runId;
    /** 指定 sessionId 查询。 */
    private String sessionId;
    /** 指定 requestId 查询。 */
    private String requestId;
    /** 指定 traceId 查询。 */
    private String traceId;
    /** 返回数量限制。 */
    private Integer limit;
    /** 键集分页：上一页最后一条 Run 的开始时间。 */
    private Instant afterStartedAt;
    /** 键集分页：上一页最后一条 Run 的标识。 */
    private String afterRunId;
    /** 是否包含被替代 Run；默认 false（默认历史/上下文只取 active）。 */
    private Boolean includeSuperseded;
}
