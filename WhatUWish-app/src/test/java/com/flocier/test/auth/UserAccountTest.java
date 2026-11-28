package com.flocier.test.auth;

import com.flocier.domain.user.model.entity.UserAccount;
import com.flocier.domain.user.model.enums.UserAccountStatus;
import com.flocier.types.auth.UserRole;
import org.junit.Assert;
import org.junit.Test;

import java.time.Instant;

public class UserAccountTest {

    @Test
    public void shouldAllowLoginOnlyWhenEnabledAndNotDeleted() {
        UserAccount account = account();
        Assert.assertTrue(account.canLogin());
        Assert.assertEquals(UserRole.USER, account.getRole());

        account.disable(Instant.now());
        Assert.assertEquals(UserAccountStatus.DISABLED, account.getStatus());
        Assert.assertFalse(account.canLogin());

        UserAccount deleted = account();
        deleted.softDelete(Instant.now());
        Assert.assertTrue(deleted.isDeleted());
        Assert.assertFalse(deleted.canLogin());
    }

    @Test
    public void shouldRecordLoginAndPasswordChange() {
        UserAccount account = account();
        Instant now = Instant.parse("2026-11-27T00:00:00Z");

        account.recordLogin(now);
        Assert.assertEquals(now, account.getLastLoginAt());
        Assert.assertEquals(now, account.getUpdatedAt());

        account.changePassword("new-hash", now.plusSeconds(1));
        Assert.assertEquals("new-hash", account.getPasswordHash());
    }

    @Test
    public void shouldTreatUnknownStatusAsDisabled() {
        Assert.assertEquals(UserAccountStatus.ENABLED, UserAccountStatus.from("enabled"));
        Assert.assertEquals(UserAccountStatus.DISABLED, UserAccountStatus.from("LOCKED"));
        Assert.assertEquals(UserAccountStatus.DISABLED, UserAccountStatus.from(null));
    }

    private UserAccount account() {
        return UserAccount.builder()
                .userId("user-1")
                .loginName("alice")
                .passwordHash("hash")
                .nickname("Alice")
                .role(UserRole.USER)
                .status(UserAccountStatus.ENABLED)
                .createdAt(Instant.parse("2026-11-01T00:00:00Z"))
                .updatedAt(Instant.parse("2026-11-01T00:00:00Z"))
                .build();
    }
}
