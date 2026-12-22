package com.flocier.infrastructure.dao.po;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/** 会话摘要批量产物计数聚合行：COUNT(artifact_ledger) GROUP BY 会话。 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class SessionArtifactCountPO {
    private String sessionId;
    private Integer artifactCount;
}
