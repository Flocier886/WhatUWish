package com.flocier.domain.agent.runtime.artifact.content;

import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;

/**
 * 单用户时期的内部受信授权实现，仅供既有单元测试直接构造使用；
 * 用户请求统一走 {@link UserAwareArtifactAccessAuthorizer}。
 */
@Deprecated
public class TrustedLocalArtifactAccessAuthorizer implements ArtifactAccessAuthorizer {
    @Override
    public boolean isAllowed(ArtifactAccessSubject subject, ArtifactLedgerEntity artifact, String runId,
                             String ownerUserId) {
        return subject != null && subject.isTrustedLocal() && artifact != null && runId.equals(artifact.getRunId());
    }
}
