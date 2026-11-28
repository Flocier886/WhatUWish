package com.flocier.domain.agent.runtime.artifact.content;

import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.types.auth.OwnershipPolicy;
import org.apache.commons.lang3.StringUtils;
import org.springframework.stereotype.Component;

/**
 * 用户感知的 Artifact 授权：归属规则与其余边界共用 {@link OwnershipPolicy}。
 * 所有者可读；历史空归属仅 ADMIN 可读；ADMIN 也不能读取其他真实用户的产物。
 * 仅服务端内部受信调用（非 HTTP）可通过 trustedLocal 绕过。
 */
@Component
public class UserAwareArtifactAccessAuthorizer implements ArtifactAccessAuthorizer {

    @Override
    public boolean isAllowed(ArtifactAccessSubject subject, ArtifactLedgerEntity artifact, String runId,
                             String ownerUserId) {
        if (subject == null || artifact == null || StringUtils.isBlank(runId) || !runId.equals(artifact.getRunId())) {
            return false;
        }
        if (subject.isTrustedLocal()) {
            return true;
        }
        return OwnershipPolicy.canAccess(subject.getUserId(), subject.getRole(), ownerUserId);
    }
}
