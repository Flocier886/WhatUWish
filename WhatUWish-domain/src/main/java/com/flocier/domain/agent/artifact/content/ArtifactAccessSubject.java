package com.flocier.domain.agent.runtime.artifact.content;

import com.flocier.types.auth.UserRole;
import lombok.Getter;

/**
 * Artifact 访问主体。用户请求携带 {@code userId} 与角色；
 * {@code trustedLocal} 仅供服务端内部受信调用，不来自 HTTP 请求。
 */
@Getter
public final class ArtifactAccessSubject {

    private final String subjectId;
    private final boolean trustedLocal;
    /** 认证用户 ID；内部受信主体为空。 */
    private final String userId;
    private final UserRole role;

    public ArtifactAccessSubject(String subjectId, boolean trustedLocal) {
        this(subjectId, trustedLocal, null, UserRole.USER);
    }

    public ArtifactAccessSubject(String subjectId, boolean trustedLocal, String userId, UserRole role) {
        this.subjectId = subjectId;
        this.trustedLocal = trustedLocal;
        this.userId = userId;
        this.role = role == null ? UserRole.USER : role;
    }

    public static ArtifactAccessSubject localTrustedSubject() {
        return new ArtifactAccessSubject("trusted-local", true);
    }

    public static ArtifactAccessSubject authenticated(String userId, UserRole role) {
        return new ArtifactAccessSubject(userId, false, userId, role);
    }

    public boolean isAdmin() {
        return role.isAdmin();
    }
}
