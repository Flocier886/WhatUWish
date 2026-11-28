package com.flocier.domain.agent.runtime.artifact.content;

import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;

/** 不依赖 HTTP 的 Artifact 访问授权 Port。 */
public interface ArtifactAccessAuthorizer {

    /**
     * @param ownerUserId Artifact 通过 run → session 解析出的归属用户；历史数据为空
     */
    boolean isAllowed(ArtifactAccessSubject subject, ArtifactLedgerEntity artifact, String runId, String ownerUserId);

    /** 兼容既有调用：未提供归属时按空归属处理。 */
    default boolean isAllowed(ArtifactAccessSubject subject, ArtifactLedgerEntity artifact, String runId) {
        return isAllowed(subject, artifact, runId, null);
    }
}
