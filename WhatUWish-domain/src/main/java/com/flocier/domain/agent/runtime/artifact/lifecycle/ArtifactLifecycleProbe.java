package com.flocier.domain.agent.runtime.artifact.lifecycle;

import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import lombok.Value;

/** 登记前探测：已有逻辑产物及内容是否相同；不写库、不写对象存储。 */
@Value
public class ArtifactLifecycleProbe {
    ArtifactIdentity.Identity identity;
    ArtifactLedgerEntity existing;
    boolean sameContent;
    String reason;
}
