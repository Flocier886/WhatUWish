package com.flocier.test.auth;

import com.flocier.domain.agent.runtime.artifact.content.ArtifactAccessSubject;
import com.flocier.domain.agent.runtime.artifact.content.UserAwareArtifactAccessAuthorizer;
import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.types.auth.UserRole;
import org.junit.Assert;
import org.junit.Test;

public class ArtifactAccessAuthorizerTest {

    private final UserAwareArtifactAccessAuthorizer authorizer = new UserAwareArtifactAccessAuthorizer();
    private final ArtifactLedgerEntity artifact = ArtifactLedgerEntity.builder()
            .artifactId("artifact-1")
            .runId("run-1")
            .sessionId("session-1")
            .build();

    @Test
    public void shouldAllowOwner() {
        ArtifactAccessSubject owner = ArtifactAccessSubject.authenticated("user-a", UserRole.USER);
        Assert.assertTrue(authorizer.isAllowed(owner, artifact, "run-1", "user-a"));
    }

    @Test
    public void shouldRejectOtherUser() {
        ArtifactAccessSubject other = ArtifactAccessSubject.authenticated("user-b", UserRole.USER);
        Assert.assertFalse(authorizer.isAllowed(other, artifact, "run-1", "user-a"));
    }

    @Test
    public void shouldAllowAdminToReadNullOwnerLegacyData() {
        ArtifactAccessSubject admin = ArtifactAccessSubject.authenticated("admin", UserRole.ADMIN);
        Assert.assertTrue(authorizer.isAllowed(admin, artifact, "run-1", null));
        Assert.assertTrue(authorizer.isAllowed(admin, artifact, "run-1", ""));
    }

    @Test
    public void shouldRejectAdminReadingOtherUserData() {
        ArtifactAccessSubject admin = ArtifactAccessSubject.authenticated("admin", UserRole.ADMIN);
        Assert.assertFalse(authorizer.isAllowed(admin, artifact, "run-1", "user-a"));
    }

    @Test
    public void shouldRejectNullOwnerForNormalUserAndMismatchedRun() {
        ArtifactAccessSubject user = ArtifactAccessSubject.authenticated("user-a", UserRole.USER);
        Assert.assertFalse(authorizer.isAllowed(user, artifact, "run-1", null));
        Assert.assertFalse(authorizer.isAllowed(user, artifact, "run-2", "user-a"));
        Assert.assertFalse(authorizer.isAllowed(user, null, "run-1", "user-a"));
    }
}
