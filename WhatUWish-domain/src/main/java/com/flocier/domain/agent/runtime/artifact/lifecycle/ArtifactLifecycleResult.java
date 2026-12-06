package com.flocier.domain.agent.runtime.artifact.lifecycle;

import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import lombok.Value;

/** 统一登记结果：是否首建、是否原地更新、是否使用逻辑身份、原因。 */
@Value
public class ArtifactLifecycleResult {
    ArtifactLedgerEntity entity;
    boolean created;
    boolean updated;
    boolean logical;
    String reason;
}
