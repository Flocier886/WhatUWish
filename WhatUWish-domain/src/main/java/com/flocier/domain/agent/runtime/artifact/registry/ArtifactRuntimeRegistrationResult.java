package com.flocier.domain.agent.runtime.artifact.registry;

import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import lombok.Value;

/** Artifact 运行中登记的持久化结果，不向前端暴露内部存储字段。 */
@Value
public class ArtifactRuntimeRegistrationResult {
    ArtifactLedgerEntity artifact;
    boolean created;
    /** T-12：同一逻辑产物内容变化时原地更新；D1=B 不为此发现场事件。 */
    boolean updated;

    public ArtifactRuntimeRegistrationResult(ArtifactLedgerEntity artifact, boolean created, boolean updated) {
        this.artifact = artifact;
        this.created = created;
        this.updated = updated;
    }

    /** 兼容旧调用/测试：未显式声明 updated 时按 false。 */
    public ArtifactRuntimeRegistrationResult(ArtifactLedgerEntity artifact, boolean created) {
        this(artifact, created, false);
    }
}
