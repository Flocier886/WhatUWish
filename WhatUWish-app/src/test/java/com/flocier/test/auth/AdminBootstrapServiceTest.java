package com.flocier.test.auth;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.flocier.application.agent.auth.AdminBootstrapService;
import com.flocier.application.agent.auth.PasswordPolicy;
import com.flocier.domain.user.model.entity.UserAccount;
import com.flocier.test.auth.support.InMemoryUserAccountRepository;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.config.AuthProperties;
import org.junit.Assert;
import org.junit.Test;
import org.slf4j.LoggerFactory;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

public class AdminBootstrapServiceTest {

    private final InMemoryUserAccountRepository accountRepository = new InMemoryUserAccountRepository();
    private final AuthProperties authProperties = new AuthProperties();
    private final PasswordPolicy passwordPolicy = new PasswordPolicy();
    private final AdminBootstrapService service =
            new AdminBootstrapService(accountRepository, passwordPolicy, authProperties);
    private static final Instant NOW = Instant.now();
    private static final Instant EARLIER = NOW.minusSeconds(3600);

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

    @Test
    public void shouldFallbackToDefaultNicknameWhenConfiguredNicknameIsCorrupted() {
        Logger logger = (Logger) LoggerFactory.getLogger(AdminBootstrapService.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        try {
            authProperties.getBootstrap().setAdminLoginName("admin");
            authProperties.getBootstrap().setAdminPassword("admin-secret-123");
            authProperties.getBootstrap().setAdminNickname("管理\uFFFD员");

            Optional<com.flocier.application.agent.auth.AuthApplicationService.AccountView> created =
                    service.initialize(NOW);

            Assert.assertTrue(created.isPresent());
            UserAccount account = accountRepository.findByLoginName("admin").orElseThrow();
            Assert.assertEquals("管理员", account.getNickname());
            Assert.assertFalse(account.getNickname().contains("\uFFFD"));
            Assert.assertEquals("管理员", created.get().nickname());

            List<ILoggingEvent> warnings = appender.list.stream()
                    .filter(event -> event.getLevel() == Level.WARN).toList();
            Assert.assertFalse("损坏昵称配置应记录警告日志", warnings.isEmpty());
            Assert.assertTrue("日志不得包含密码明文",
                    appender.list.stream().noneMatch(event -> event.getFormattedMessage().contains("admin-secret-123")));
        } finally {
            logger.detachAppender(appender);
            appender.stop();
        }
    }

    @Test
    public void shouldFallbackToDefaultNicknameWhenConfiguredNicknameIsBlank() {
        authProperties.getBootstrap().setAdminLoginName("admin");
        authProperties.getBootstrap().setAdminPassword("admin-secret-123");
        authProperties.getBootstrap().setAdminNickname("   ");

        Optional<com.flocier.application.agent.auth.AuthApplicationService.AccountView> created =
                service.initialize(NOW);

        Assert.assertTrue(created.isPresent());
        UserAccount account = accountRepository.findByLoginName("admin").orElseThrow();
        Assert.assertEquals("管理员", account.getNickname());
    }

    @Test
    public void shouldPreserveValidConfiguredNickname() {
        authProperties.getBootstrap().setAdminLoginName("admin");
        authProperties.getBootstrap().setAdminPassword("admin-secret-123");
        authProperties.getBootstrap().setAdminNickname("  超级管理员  ");

        service.initialize(NOW);

        UserAccount account = accountRepository.findByLoginName("admin").orElseThrow();
        Assert.assertEquals("超级管理员", account.getNickname());
    }

    @Test
    public void shouldHealCorruptedNicknameOfExistingBootstrapAdmin() {
        accountRepository.insert(UserAccount.builder()
                .userId("admin-1")
                .loginName("admin")
                .passwordHash("hash")
                .nickname("管理\uFFFD员")
                .role(UserRole.ADMIN)
                .createdAt(EARLIER)
                .updatedAt(EARLIER)
                .build());
        authProperties.getBootstrap().setAdminLoginName("admin");
        authProperties.getBootstrap().setAdminPassword("admin-secret-123");
        authProperties.getBootstrap().setAdminNickname("运维管理员");

        Optional<com.flocier.application.agent.auth.AuthApplicationService.AccountView> created =
                service.initialize(NOW);

        Assert.assertTrue(created.isEmpty());
        UserAccount account = accountRepository.findByLoginName("admin").orElseThrow();
        Assert.assertEquals("运维管理员", account.getNickname());
        Assert.assertEquals(NOW, account.getUpdatedAt());
        Assert.assertEquals(1, accountRepository.countAccounts());
    }

    @Test
    public void shouldHealCorruptedNicknameToDefaultWhenConfiguredNicknameIsAlsoCorrupted() {
        accountRepository.insert(UserAccount.builder()
                .userId("admin-1")
                .loginName("admin")
                .passwordHash("hash")
                .nickname("\uFFFD\uFFFD\uFFFD")
                .role(UserRole.ADMIN)
                .createdAt(EARLIER)
                .updatedAt(EARLIER)
                .build());
        authProperties.getBootstrap().setAdminLoginName("admin");
        authProperties.getBootstrap().setAdminPassword("admin-secret-123");
        authProperties.getBootstrap().setAdminNickname("\uFFFD");

        service.initialize(NOW);

        UserAccount account = accountRepository.findByLoginName("admin").orElseThrow();
        Assert.assertEquals("管理员", account.getNickname());
        Assert.assertEquals(NOW, account.getUpdatedAt());
    }

    @Test
    public void shouldNotOverwriteNormalNicknameOfBootstrapAdmin() {
        accountRepository.insert(UserAccount.builder()
                .userId("admin-1")
                .loginName("admin")
                .passwordHash("hash")
                .nickname("超级管理员")
                .role(UserRole.ADMIN)
                .createdAt(EARLIER)
                .updatedAt(EARLIER)
                .build());
        authProperties.getBootstrap().setAdminLoginName("admin");
        authProperties.getBootstrap().setAdminPassword("admin-secret-123");
        authProperties.getBootstrap().setAdminNickname("另一个名字");

        service.initialize(NOW);

        UserAccount account = accountRepository.findByLoginName("admin").orElseThrow();
        Assert.assertEquals("超级管理员", account.getNickname());
        Assert.assertEquals(EARLIER, account.getUpdatedAt());
    }

    @Test
    public void shouldNotTouchRegularUserWithCorruptedNickname() {
        accountRepository.insert(UserAccount.builder()
                .userId("user-1")
                .loginName("alice")
                .passwordHash("hash")
                .nickname("Ali\uFFFDe")
                .role(UserRole.USER)
                .createdAt(EARLIER)
                .updatedAt(EARLIER)
                .build());
        authProperties.getBootstrap().setAdminLoginName("admin");
        authProperties.getBootstrap().setAdminPassword("admin-secret-123");
        authProperties.getBootstrap().setAdminNickname("管理员");

        service.initialize(NOW);

        UserAccount account = accountRepository.findByLoginName("alice").orElseThrow();
        Assert.assertEquals("Ali\uFFFDe", account.getNickname());
        Assert.assertEquals(EARLIER, account.getUpdatedAt());
        Assert.assertTrue(accountRepository.findByLoginName("admin").isEmpty());
    }

    @Test
    public void shouldNotHealCorruptedNicknameWhenBootstrapLoginNameBelongsToRegularUser() {
        accountRepository.insert(UserAccount.builder()
                .userId("user-1")
                .loginName("admin")
                .passwordHash("hash")
                .nickname("普通\uFFFD用户")
                .role(UserRole.USER)
                .createdAt(EARLIER)
                .updatedAt(EARLIER)
                .build());
        authProperties.getBootstrap().setAdminLoginName("admin");
        authProperties.getBootstrap().setAdminPassword("admin-secret-123");
        authProperties.getBootstrap().setAdminNickname("管理员");

        service.initialize(NOW);

        UserAccount account = accountRepository.findByLoginName("admin").orElseThrow();
        Assert.assertEquals(UserRole.USER, account.getRole());
        Assert.assertEquals("普通\uFFFD用户", account.getNickname());
        Assert.assertEquals(EARLIER, account.getUpdatedAt());
    }
}
