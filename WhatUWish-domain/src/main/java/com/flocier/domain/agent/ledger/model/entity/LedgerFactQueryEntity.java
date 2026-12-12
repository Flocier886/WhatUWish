package com.flocier.domain.agent.ledger.model.entity;

import com.flocier.domain.agent.ledger.model.vo.FactType;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.Instant;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class LedgerFactQueryEntity {
    private String sessionId;
    private String traceId;
    private String requestId;
    private String sourceType;
    private FactType factType;
    private Integer stepNo;
    private Instant occurredAfter;
    private Instant occurredBefore;
    private Integer limit;
    /** 管理/审计视图显式包含被替代 Run；默认 false。 */
    private Boolean includeSuperseded;
}
