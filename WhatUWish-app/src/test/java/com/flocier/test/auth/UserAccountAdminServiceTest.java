package com.flocier.test.auth;

import com.flocier.application.agent.auth.RefreshTokenService;
import com.flocier.application.agent.auth.UserAccountAdminService;
import com.flocier.domain.user.model.entity.UserAccount;
import com.flocier.domain.user.model.enums.UserAccountStatus;
import com.flocier.test.auth.support.InMemoryUserAccountRepository;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.exception.AuthValidationException;
import com.flocier.types.auth.exception.AuthenticationException;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import com.flocier.types.exception.ConflictException;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.mockito.Mockito;

import java.time.Instant;
import java.util.List;

/** 管理端账号生命周期服务；使用 in-memory 仓储与 mock 刷新令牌服务。 */
public class UserAccountAdminServiceTest {

    private static final Instant NOW = Instant.parse("2026-12-11T08:00:00Z");

    private InMemoryUserAccountRepository repository;
    private RefreshTokenService refreshTokenService;
    private UserAccountAdminService service;

    @Before
    public void setUp() {
        repository = Mockito.spy(new InMemoryUserAccountRepository());
        refreshTokenService = Mockito.mock(RefreshTokenService.class);
        service = new UserAccountAdminService(repository, refreshTokenService);
    }

    // ---------------- 列表 / 详情 ----------------

    @Test
    public void shouldFilterByKeywordRoleStatusAndDeleted() {
        seedStandardAccounts();

        UserAccountAdminService.AdminAccountPage byKeyword =
                service.list("alice", null, null, null, null, null);
        Assert.assertEquals(2, byKeyword.total());
        Assert.assertEquals(List.of("u3", "u1"), byKeyword.items().stream().map(
                UserAccountAdminService.AdminAccountView::userId).toList());

        UserAccountAdminService.AdminAccountPage byRole =
                service.list(null, "admin", null, null, null, null);
        Assert.assertEquals(1, byRole.total());
        Assert.assertEquals("u2", byRole.items().get(0).userId());

        UserAccountAdminService.AdminAccountPage disabled =
                service.list(null, null, "disabled", null, null, null);
        Assert.assertEquals(1, disabled.total());
        Assert.assertEquals("u3", disabled.items().get(0).userId());

        UserAccountAdminService.AdminAccountPage deleted =
                service.list(null, null, null, true, null, null);
        Assert.assertEquals(1, deleted.total());
        Assert.assertEquals("u4", deleted.items().get(0).userId());

        UserAccountAdminService.AdminAccountPage combined =
                service.list("alice", null, "ENABLED", null, null, null);
        Assert.assertEquals(1, combined.total());
        Assert.assertEquals("u1", combined.items().get(0).userId());
    }

    @Test
    public void shouldPaginateStablyAndReportTotal() {
        seedStandardAccounts();

        UserAccountAdminService.AdminAccountPage first =
                service.list(null, null, null, null, 1, 2);
        Assert.assertEquals(3, first.total());
        Assert.assertEquals(2, first.items().size());
        // create_time DESC：u3（最新）→ u2。
        Assert.assertEquals("u3", first.items().get(0).userId());
        Assert.assertEquals("u2", first.items().get(1).userId());

        UserAccountAdminService.AdminAccountPage second =
                service.list(null, null, null, null, 2, 2);
        Assert.assertEquals(3, second.total());
        Assert.assertEquals(1, second.items().size());
        Assert.assertEquals("u1", second.items().get(0).userId());
    }

    @Test
    public void shouldEscapeLikeWildcards() {
        repository.insert(account("u1", "alice", "Alpha", UserRole.USER, UserAccountStatus.ENABLED,
                false, NOW.minusSeconds(30)));
        repository.insert(account("u5", "percent", "100%done", UserRole.USER, UserAccountStatus.ENABLED,
                false, NOW.minusSeconds(20)));

        UserAccountAdminService.AdminAccountPage percent =
                service.list("%", null, null, null, null, null);
        Assert.assertEquals(1, percent.total());
        Assert.assertEquals("u5", percent.items().get(0).userId());

        UserAccountAdminService.AdminAccountPage underscore =
                service.list("_", null, null, null, null, null);
        Assert.assertEquals(0, underscore.total());

        UserAccountAdminService.AdminAccountPage literal =
                service.list("100%d", null, null, null, null, null);
        Assert.assertEquals(1, literal.total());
        Assert.assertEquals("u5", literal.items().get(0).userId());
    }

    @Test
    public void shouldRejectInvalidFiltersAndPaging() {
        Assert.assertEquals("INVALID_ACCOUNT_ROLE", Assert.assertThrows(AuthValidationException.class,
                () -> service.list(null, "ROOT", null, null, null, null)).getCode());
        Assert.assertEquals("INVALID_ACCOUNT_STATUS", Assert.assertThrows(AuthValidationException.class,
                () -> service.list(null, null, "LOCKED", null, null, null)).getCode());
        Assert.assertEquals("INVALID_PAGE_REQUEST", Assert.assertThrows(AuthValidationException.class,
                () -> service.list(null, null, null, null, 0, null)).getCode());
        Assert.assertEquals("INVALID_PAGE_REQUEST", Assert.assertThrows(AuthValidationException.class,
                () -> service.list(null, null, null, null, 1, 0)).getCode());
        Assert.assertEquals("INVALID_PAGE_REQUEST", Assert.assertThrows(AuthValidationException.class,
                () -> service.list(null, null, null, null, 1, 101)).getCode());
    }

    @Test
    public void shouldHideMissingAccountAsNotFound() {
        ResourceAccessDeniedException missing = Assert.assertThrows(ResourceAccessDeniedException.class,
                () -> service.detail("missing-user"));
        Assert.assertEquals("RESOURCE_NOT_FOUND", missing.getCode());
    }

    // ---------------- 启停 ----------------

    @Test
    public void shouldDisableAndRevokeAllSessionsExactlyOnce() {
        seedStandardAccounts();
        Instant at = NOW.plusSeconds(10);

        UserAccountAdminService.AdminAccountView view =
                service.updateStatus("ops-admin", "u1", "DISABLED", at);

        Assert.assertEquals("DISABLED", view.status());
        UserAccount stored = repository.findByUserId("u1").orElseThrow();
        Assert.assertEquals(UserAccountStatus.DISABLED, stored.getStatus());
        Assert.assertEquals(at, stored.getUpdatedAt());
        Mockito.verify(refreshTokenService).revokeAll("u1", at, null);
        Mockito.verify(refreshTokenService, Mockito.times(1))
                .revokeAll(Mockito.anyString(), Mockito.any(Instant.class), Mockito.any());
    }

    @Test
    public void shouldEnableWithoutRevokingSessions() {
        repository.insert(account("u3", "carol", "Carol", UserRole.USER, UserAccountStatus.DISABLED,
                false, NOW.minusSeconds(10)));

        UserAccountAdminService.AdminAccountView view =
                service.updateStatus("ops-admin", "u3", "ENABLED", NOW);

        Assert.assertEquals("ENABLED", view.status());
        Assert.assertEquals(UserAccountStatus.ENABLED,
                repository.findByUserId("u3").orElseThrow().getStatus());
        Mockito.verifyNoInteractions(refreshTokenService);
    }

    @Test
    public void shouldBeIdempotentForSameStatus() {
        UserAccount same = account("u1", "alice", "Alice", UserRole.USER, UserAccountStatus.ENABLED,
                false, NOW.minusSeconds(10));
        repository.insert(same);

        service.updateStatus("ops-admin", "u1", "ENABLED", NOW);

        Assert.assertEquals(NOW.minusSeconds(10), repository.findByUserId("u1").orElseThrow().getUpdatedAt());
        Mockito.verify(repository, Mockito.never()).update(Mockito.any());
        Mockito.verifyNoInteractions(refreshTokenService);

        UserAccount disabled = account("u3", "carol", "Carol", UserRole.USER, UserAccountStatus.DISABLED,
                false, NOW.minusSeconds(20));
        repository.insert(disabled);
        Instant at = NOW.plusSeconds(5);

        service.updateStatus("ops-admin", "u3", "DISABLED", at);

        Assert.assertEquals(NOW.minusSeconds(20), repository.findByUserId("u3").orElseThrow().getUpdatedAt());
        Mockito.verify(refreshTokenService).revokeAll("u3", at, null);
    }

    // ---------------- 自我保护 / 最后管理员 ----------------

    @Test
    public void shouldForbidSelfActionsWithoutWriteOrRevoke() {
        seedStandardAccounts();

        ConflictException patch = Assert.assertThrows(ConflictException.class,
                () -> service.updateStatus("u1", "u1", "DISABLED", NOW));
        Assert.assertEquals("ACCOUNT_SELF_ACTION_FORBIDDEN", patch.getCode());

        ConflictException delete = Assert.assertThrows(ConflictException.class,
                () -> service.delete("u1", "u1", NOW));
        Assert.assertEquals("ACCOUNT_SELF_ACTION_FORBIDDEN", delete.getCode());

        Mockito.verify(repository, Mockito.never()).update(Mockito.any());
        Mockito.verifyNoInteractions(refreshTokenService);
    }

    @Test
    public void shouldRejectMissingActingIdentity() {
        seedStandardAccounts();

        AuthenticationException missing = Assert.assertThrows(AuthenticationException.class,
                () -> service.updateStatus(null, "u1", "DISABLED", NOW));
        Assert.assertEquals("UNAUTHENTICATED", missing.getCode());

        AuthenticationException blank = Assert.assertThrows(AuthenticationException.class,
                () -> service.delete("   ", "u1", NOW));
        Assert.assertEquals("UNAUTHENTICATED", blank.getCode());

        Mockito.verify(repository, Mockito.never()).update(Mockito.any());
        Mockito.verifyNoInteractions(refreshTokenService);
    }

    @Test
    public void shouldProtectLastEnabledAdmin() {
        repository.insert(account("admin-only", "admin", "Admin", UserRole.ADMIN,
                UserAccountStatus.ENABLED, false, NOW.minusSeconds(10)));

        Assert.assertEquals("LAST_ADMIN_PROTECTED", Assert.assertThrows(ConflictException.class,
                () -> service.updateStatus("ops-admin", "admin-only", "DISABLED", NOW)).getCode());
        Assert.assertEquals("LAST_ADMIN_PROTECTED", Assert.assertThrows(ConflictException.class,
                () -> service.delete("ops-admin", "admin-only", NOW)).getCode());
        Assert.assertTrue(repository.findByUserId("admin-only").orElseThrow().canLogin());
        Mockito.verify(repository, Mockito.never()).update(Mockito.any());
        Mockito.verifyNoInteractions(refreshTokenService);

        repository.insert(account("admin-2", "admin2", "Admin Two", UserRole.ADMIN,
                UserAccountStatus.ENABLED, false, NOW.minusSeconds(5)));

        UserAccountAdminService.AdminAccountView view =
                service.updateStatus("ops-admin", "admin-only", "DISABLED", NOW);
        Assert.assertEquals("DISABLED", view.status());
        Mockito.verify(refreshTokenService).revokeAll("admin-only", NOW, null);
    }

    @Test
    public void shouldAllowDisablingAlreadyDisabledAdminWithoutProtection() {
        repository.insert(account("admin-2", "admin2", "Admin Two", UserRole.ADMIN,
                UserAccountStatus.ENABLED, false, NOW.minusSeconds(5)));
        repository.insert(account("admin-off", "adminoff", "Admin Off", UserRole.ADMIN,
                UserAccountStatus.DISABLED, false, NOW.minusSeconds(10)));

        UserAccountAdminService.AdminAccountView view =
                service.updateStatus("ops-admin", "admin-off", "DISABLED", NOW);

        Assert.assertEquals("DISABLED", view.status());
        Mockito.verify(refreshTokenService).revokeAll("admin-off", NOW, null);
    }

    // ---------------- 注销 ----------------

    @Test
    public void shouldRejectStatusPatchOnDeletedAccount() {
        repository.insert(account("u4", "dave", "Dave", UserRole.USER, UserAccountStatus.DISABLED,
                true, NOW.minusSeconds(10)));

        ConflictException error = Assert.assertThrows(ConflictException.class,
                () -> service.updateStatus("ops-admin", "u4", "ENABLED", NOW));
        Assert.assertEquals("ACCOUNT_DELETED", error.getCode());
        Mockito.verify(repository, Mockito.never()).update(Mockito.any());
        Mockito.verifyNoInteractions(refreshTokenService);
    }

    @Test
    public void shouldSoftDeleteAndKeepDeleteIdempotent() {
        repository.insert(account("u1", "alice", "Alice", UserRole.USER, UserAccountStatus.ENABLED,
                false, NOW.minusSeconds(10)));
        Instant at = NOW.plusSeconds(30);

        UserAccountAdminService.AdminAccountView deleted =
                service.delete("ops-admin", "u1", at);

        Assert.assertTrue(deleted.deleted());
        Assert.assertEquals("DISABLED", deleted.status());
        UserAccount stored = repository.findByUserId("u1").orElseThrow();
        Assert.assertTrue(stored.isDeleted());
        Assert.assertEquals(UserAccountStatus.DISABLED, stored.getStatus());
        Assert.assertEquals(at, stored.getUpdatedAt());
        Mockito.verify(repository, Mockito.times(1)).update(Mockito.any());
        Mockito.verify(refreshTokenService).revokeAll("u1", at, null);

        UserAccountAdminService.AdminAccountView repeated =
                service.delete("ops-admin", "u1", NOW.plusSeconds(60));

        Assert.assertTrue(repeated.deleted());
        Mockito.verify(repository, Mockito.times(1)).update(Mockito.any());
        Mockito.verify(refreshTokenService, Mockito.times(1))
                .revokeAll(Mockito.anyString(), Mockito.any(Instant.class), Mockito.any());
    }

    private void seedStandardAccounts() {
        repository.insert(account("u1", "alice", "Alice", UserRole.USER, UserAccountStatus.ENABLED,
                false, NOW.minusSeconds(50)));
        repository.insert(account("u2", "bob", "Builder", UserRole.ADMIN, UserAccountStatus.ENABLED,
                false, NOW.minusSeconds(40)));
        repository.insert(account("u3", "carol", "Alice Cooper", UserRole.USER, UserAccountStatus.DISABLED,
                false, NOW.minusSeconds(30)));
        repository.insert(account("u4", "dave", "Deleted", UserRole.USER, UserAccountStatus.DISABLED,
                true, NOW.minusSeconds(20)));
    }

    private UserAccount account(String userId, String loginName, String nickname, UserRole role,
                                UserAccountStatus status, boolean deleted, Instant createdAt) {
        return UserAccount.builder()
                .userId(userId)
                .loginName(loginName)
                .passwordHash("hash-" + userId)
                .nickname(nickname)
                .role(role)
                .status(status)
                .deleted(deleted)
                .createdAt(createdAt)
                .updatedAt(createdAt)
                .build();
    }
}
