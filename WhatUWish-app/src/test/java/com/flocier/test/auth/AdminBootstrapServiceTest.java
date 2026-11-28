package com.flocier.test.auth;

import com.flocier.application.agent.auth.AdminBootstrapService;
import com.flocier.application.agent.auth.PasswordPolicy;
import com.flocier.domain.user.model.entity.UserAccount;
import com.flocier.test.auth.support.InMemoryUserAccountRepository;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.config.AuthProperties;
import org.junit.Assert;
import org.junit.Test;

import java.time.Instant;
import java.util.Optional;

public class AdminBootstrapServiceTest {

    private final InMemoryUserAccountRepository accountRepository = new InMemoryUserAccountRepository();
    private final AuthProperties authProperties = new AuthProperties();
    private final PasswordPolicy passwordPolicy = new PasswordPolicy();
    private final AdminBootstrapService service =
            new AdminBootstrapService(accountRepository, passwordPolicy, authProperties);
    private static final Instant NOW = Instant.now();

    @Test
    public void shouldCreateAdminWhenTableEmptyAndConfigured() {
        authProperties.getBootstrap().setAdminLoginName(" Admin ");
        authProperties.getBootstrap().setAdminPassword("admin-secret-123");

        Optional<com.flocier.application.agent.auth.AuthApplicationService.AccountView> created =
                service.initialize(NOW);

        Assert.assertTrue(created.isPresent());
        UserAccount account = accountRepository.findByLoginName("admin").orElseThrow();
        Assert.assertEquals(UserRole.ADMIN, account.getRole());
        Assert.assertTrue(account.canLogin());
        Assert.assertNotEquals("admin-secret-123", account.getPasswordHash());
        Assert.assertTrue(passwordPolicy.matches("admin-secret-123", account.getPasswordHash()));
        Assert.assertEquals("管理员", account.getNickname());
        Assert.assertEquals(1, accountRepository.countAccounts());
    }

    @Test
    public void shouldDoNothingWhenNotConfigured() {
        Optional<com.flocier.application.agent.auth.AuthApplicationService.AccountView> created =
                service.initialize(NOW);

        Assert.assertTrue(created.isEmpty());
        Assert.assertEquals(0, accountRepository.countAccounts());
    }

    @Test
    public void shouldDoNothingWhenAccountsAlreadyExist() {
        accountRepository.insert(UserAccount.builder()
                .userId("existing")
                .loginName("alice")
                .passwordHash("hash")
                .nickname("Alice")
                .role(UserRole.USER)
                .createdAt(NOW)
                .updatedAt(NOW)
                .build());
        authProperties.getBootstrap().setAdminLoginName("admin");
        authProperties.getBootstrap().setAdminPassword("admin-secret-123");

        Optional<com.flocier.application.agent.auth.AuthApplicationService.AccountView> created =
                service.initialize(NOW);

        Assert.assertTrue(created.isEmpty());
        Assert.assertEquals(1, accountRepository.countAccounts());
        Assert.assertTrue(accountRepository.findByLoginName("admin").isEmpty());
    }
}
