package com.flocier.test.auth;

import com.flocier.application.agent.auth.RefreshTokenService;
import com.flocier.application.agent.auth.UserAccountAdminService;
import com.flocier.domain.user.model.entity.UserAccount;
import com.flocier.domain.user.model.entity.UserAuthSession;
import com.flocier.domain.user.model.enums.UserAccountStatus;
import com.flocier.domain.user.model.query.UserAccountQuery;
import com.flocier.infrastructure.adapter.repository.mysql.UserAccountRepository;
import com.flocier.infrastructure.adapter.repository.mysql.UserAuthSessionRepository;
import com.flocier.infrastructure.dao.IUserAccountDao;
import com.flocier.infrastructure.dao.IUserAuthSessionDao;
import com.flocier.test.support.TemporarySchemaContextInitializer;
import com.flocier.test.support.TestSchemaGuard;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.exception.AuthValidationException;
import org.apache.ibatis.session.SqlSessionFactory;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.Mockito;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.annotation.MapperScan;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.jdbc.DataSourceBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit4.SpringRunner;

import javax.sql.DataSource;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/** 真实 MySQL 验证账号与刷新会话仓储的写入、唯一键、条件轮换与吊销。 */
@RunWith(SpringRunner.class)
@ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)
@SpringBootTest(classes = UserAccountRepositoryMysqlTest.MysqlTestConfiguration.class,
        webEnvironment = SpringBootTest.WebEnvironment.NONE)
@ActiveProfiles("dev")
public class UserAccountRepositoryMysqlTest {

    private static final String LOGIN_PREFIX = "it-user-";

    @Autowired
    private IUserAccountDao accountDao;

    @Autowired
    private IUserAuthSessionDao sessionDao;

    @Autowired
    private DataSource dataSource;

    @Autowired
    private Environment environment;

    private UserAccountRepository accountRepository;
    private UserAuthSessionRepository sessionRepository;
    private boolean temporarySchemaVerified;

    /** 自定义 DataSource 直接读取该配置；同时校验实际连接 URL，防止配置被覆盖后误写共享 schema。 */
    @Before
    public void requireTemporarySchema() {
        String configuredUrl = environment.getRequiredProperty("spring.datasource.mysql.url");
        TestSchemaGuard.assertTemporarySchema(configuredUrl);
        try (java.sql.Connection connection = dataSource.getConnection()) {
            String actualUrl = connection.getMetaData().getURL();
            TestSchemaGuard.assertTemporarySchema(actualUrl);
            Assert.assertEquals("自定义 DataSource 实际连接库必须与配置一致",
                    TestSchemaGuard.extractDatabaseName(configuredUrl),
                    TestSchemaGuard.extractDatabaseName(actualUrl));
        } catch (java.sql.SQLException e) {
            throw new IllegalStateException("无法校验测试数据源 URL: " + e.getClass().getSimpleName());
        }
        temporarySchemaVerified = true;
    }

    @After
    public void cleanup() {
        // @Before 失败时 JUnit 仍会执行 @After；未通过守卫时不得清理，避免误删共享 schema。
        if (!temporarySchemaVerified) {
            return;
        }
        JdbcTemplate jdbcTemplate = new JdbcTemplate(dataSource);
        jdbcTemplate.update("DELETE FROM user_auth_session WHERE user_id IN "
                + "(SELECT user_id FROM user_account WHERE login_name LIKE ?)", LOGIN_PREFIX + "%");
        jdbcTemplate.update("DELETE FROM user_account WHERE login_name LIKE ?", LOGIN_PREFIX + "%");
    }

    @Test
    public void shouldPersistAccountAndEnforceUniqueLoginName() {
        accountRepository = new UserAccountRepository(accountDao);
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        String loginName = LOGIN_PREFIX + suffix;
        Instant now = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
        UserAccount account = UserAccount.builder()
                .userId(UUID.randomUUID().toString())
                .loginName(loginName)
                .passwordHash("hash-1")
                .nickname("IT")
                .role(UserRole.USER)
                .status(UserAccountStatus.ENABLED)
                .deleted(false)
                .createdAt(now)
                .updatedAt(now)
                .build();

        accountRepository.insert(account);

        UserAccount loaded = accountRepository.findByLoginName(loginName).orElseThrow();
        Assert.assertEquals(account.getUserId(), loaded.getUserId());
        Assert.assertTrue(accountRepository.existsByLoginName(loginName));
        Assert.assertTrue(accountRepository.countAccounts() >= 1);

        AuthValidationException duplicate = Assert.assertThrows(AuthValidationException.class,
                () -> accountRepository.insert(account));
        Assert.assertEquals("LOGIN_NAME_EXISTS", duplicate.getCode());

        loaded.changePassword("hash-2", now.plusSeconds(5));
        loaded.recordLogin(now.plusSeconds(6));
        accountRepository.update(loaded);
        accountRepository.updateLastLogin(loaded.getUserId(), now.plusSeconds(7));

        UserAccount updated = accountRepository.findByUserId(loaded.getUserId()).orElseThrow();
        Assert.assertEquals("hash-2", updated.getPasswordHash());
        Assert.assertEquals(now.plusSeconds(7), updated.getLastLoginAt());
    }

    @Test
    public void shouldConditionallyRotateAndRevokeSessions() {
        sessionRepository = new UserAuthSessionRepository(sessionDao);
        String userId = UUID.randomUUID().toString();
        Instant now = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
        UserAuthSession session = UserAuthSession.builder()
                .sessionId(UUID.randomUUID().toString())
                .userId(userId)
                .refreshTokenHash("hash-old-" + userId)
                .deviceName("JUnit")
                .ip("127.0.0.1")
                .userAgent("test-agent")
                .createdAt(now)
                .lastSeenAt(now)
                .expiresAt(now.plus(Duration.ofDays(30)))
                .absoluteExpiresAt(now.plus(Duration.ofDays(365)))
                .build();

        sessionRepository.insert(session);
        Assert.assertTrue(sessionRepository.findByRefreshTokenHash(session.getRefreshTokenHash()).isPresent());

        String newHash = "hash-new-" + userId;
        Assert.assertTrue(sessionRepository.rotate(session.getSessionId(), session.getRefreshTokenHash(),
                newHash, now.plusSeconds(10), now.plus(Duration.ofDays(30)).plusSeconds(10)));
        Assert.assertTrue(sessionRepository.findByRefreshTokenHash(session.getRefreshTokenHash()).isEmpty());
        UserAuthSession rotated = sessionRepository.findByRefreshTokenHash(newHash).orElseThrow();
        Assert.assertEquals(now.plus(Duration.ofDays(30)).plusSeconds(10), rotated.getExpiresAt());

        // 重放旧摘要必须失败。
        Assert.assertFalse(sessionRepository.rotate(session.getSessionId(), session.getRefreshTokenHash(),
                "hash-replay", now.plusSeconds(20), now.plus(Duration.ofDays(31))));

        Assert.assertEquals(1, sessionRepository.revokeAllByUserId(userId, now.plusSeconds(30), null));
        Assert.assertTrue(sessionRepository.findBySessionId(session.getSessionId()).orElseThrow().isRevoked());
    }

    @Test
    public void shouldPageFilterAndEscapeLikeInSql() {
        accountRepository = new UserAccountRepository(accountDao);
        String prefix = LOGIN_PREFIX + "page-" + UUID.randomUUID().toString().substring(0, 8) + "-";
        Instant base = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
        UserAccount oldest = insertAccount(prefix + "oldest", "Alpha", UserRole.USER,
                UserAccountStatus.ENABLED, base.minusSeconds(30));
        UserAccount newest = insertAccount(prefix + "newest", "100%done", UserRole.USER,
                UserAccountStatus.ENABLED, base.minusSeconds(10));
        insertAccount(prefix + "disabled", "Carol", UserRole.USER,
                UserAccountStatus.DISABLED, base.minusSeconds(20));

        UserAccountQuery pageQuery = UserAccountQuery.builder()
                .q(prefix)
                .deleted(false)
                .limit(10)
                .offset(0)
                .build();
        List<UserAccount> page = accountRepository.findPage(pageQuery);
        // create_time DESC：newest(-10s) → disabled(-20s) → oldest(-30s)。
        Assert.assertEquals(3, page.size());
        Assert.assertEquals(newest.getUserId(), page.get(0).getUserId());
        Assert.assertEquals(oldest.getUserId(), page.get(2).getUserId());
        Assert.assertEquals(3, accountRepository.count(pageQuery));

        UserAccountQuery statusQuery = UserAccountQuery.builder()
                .q(prefix)
                .status(UserAccountStatus.DISABLED)
                .deleted(false)
                .limit(10)
                .offset(0)
                .build();
        Assert.assertEquals(1, accountRepository.count(statusQuery));
        Assert.assertEquals(1, accountRepository.findPage(statusQuery).size());

        // q 传入已转义文本 "100!%done"，SQL 必须按字面量 % 匹配而不是通配。
        UserAccountQuery escapedQuery = UserAccountQuery.builder()
                .q("100!%done")
                .deleted(false)
                .limit(10)
                .offset(0)
                .build();
        List<UserAccount> escaped = accountRepository.findPage(escapedQuery);
        Assert.assertEquals(1, escaped.size());
        Assert.assertEquals(newest.getUserId(), escaped.get(0).getUserId());
    }

    @Test
    public void shouldBreakCreateTimeTieByUserIdDescendingInSql() {
        accountRepository = new UserAccountRepository(accountDao);
        String prefix = LOGIN_PREFIX + "tie-" + UUID.randomUUID().toString().substring(0, 8) + "-";
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        // 同一 create_time；user_id 字典序 a < b，SQL 必须按 user_id DESC 输出 b → a。
        String smallerId = "it-tie-" + suffix + "-a";
        String largerId = "it-tie-" + suffix + "-b";
        Instant sameTime = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
        insertAccountWithId(smallerId, prefix + "a", "Tie A", UserRole.USER,
                UserAccountStatus.ENABLED, sameTime);
        insertAccountWithId(largerId, prefix + "b", "Tie B", UserRole.USER,
                UserAccountStatus.ENABLED, sameTime);

        UserAccountQuery query = UserAccountQuery.builder()
                .q(prefix)
                .deleted(false)
                .limit(10)
                .offset(0)
                .build();
        List<UserAccount> page = accountRepository.findPage(query);

        Assert.assertEquals(2, page.size());
        Assert.assertEquals(largerId, page.get(0).getUserId());
        Assert.assertEquals(smallerId, page.get(1).getUserId());
        Assert.assertEquals(2, accountRepository.count(query));
    }

    @Test
    public void shouldEscapeLikeFromServiceThroughMysql() {
        accountRepository = new UserAccountRepository(accountDao);
        UserAccountAdminService adminService =
                new UserAccountAdminService(accountRepository, Mockito.mock(RefreshTokenService.class));
        String prefix = LOGIN_PREFIX + "svc-" + UUID.randomUUID().toString().substring(0, 8) + "-";
        Instant base = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
        UserAccount percent = insertAccount(prefix + "percent", "100%done", UserRole.USER,
                UserAccountStatus.ENABLED, base.minusSeconds(30));
        insertAccount(prefix + "x", "100Xdone", UserRole.USER,
                UserAccountStatus.ENABLED, base.minusSeconds(20));
        UserAccount underscore = insertAccount(prefix + "under", "a_b", UserRole.USER,
                UserAccountStatus.ENABLED, base.minusSeconds(10));
        insertAccount(prefix + "dash", "aXb", UserRole.USER,
                UserAccountStatus.ENABLED, base.minusSeconds(5));

        // 服务层接收原始通配符 "%"：必须转义为字面量，仅命中昵称含 "%" 的账号而不是全部账号。
        UserAccountAdminService.AdminAccountPage percentPage =
                adminService.list("%", null, null, false, 1, 10);
        Assert.assertEquals(1, percentPage.total());
        Assert.assertEquals(percent.getUserId(), percentPage.items().get(0).userId());

        // 服务层接收 "_"：仅命中昵称含字面量下划线的账号。
        UserAccountAdminService.AdminAccountPage underscorePage =
                adminService.list("_", null, null, false, 1, 10);
        Assert.assertEquals(1, underscorePage.total());
        Assert.assertEquals(underscore.getUserId(), underscorePage.items().get(0).userId());

        // 服务层接收组合文本 "100%d"：转义 % 后仍按字面量匹配。
        UserAccountAdminService.AdminAccountPage combinedPage =
                adminService.list("100%d", null, null, false, 1, 10);
        Assert.assertEquals(1, combinedPage.total());
        Assert.assertEquals(percent.getUserId(), combinedPage.items().get(0).userId());
    }

    @Test
    public void shouldLockEnabledAdminsAndPersistSoftDelete() {
        accountRepository = new UserAccountRepository(accountDao);
        String prefix = LOGIN_PREFIX + "admin-" + UUID.randomUUID().toString().substring(0, 8) + "-";
        Instant base = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
        UserAccount enabledAdmin = insertAccount(prefix + "on", "Admin On", UserRole.ADMIN,
                UserAccountStatus.ENABLED, base.minusSeconds(30));
        UserAccount disabledAdmin = insertAccount(prefix + "off", "Admin Off", UserRole.ADMIN,
                UserAccountStatus.DISABLED, base.minusSeconds(20));
        UserAccount deletedAdmin = insertAccount(prefix + "gone", "Admin Gone", UserRole.ADMIN,
                UserAccountStatus.ENABLED, base.minusSeconds(10));
        deletedAdmin.softDelete(base);
        accountRepository.update(deletedAdmin);

        List<String> enabledAdminIds = accountRepository.findEnabledAdminsForUpdate().stream()
                .map(UserAccount::getUserId)
                .toList();
        Assert.assertTrue(enabledAdminIds.contains(enabledAdmin.getUserId()));
        Assert.assertFalse(enabledAdminIds.contains(disabledAdmin.getUserId()));
        Assert.assertFalse(enabledAdminIds.contains(deletedAdmin.getUserId()));

        UserAccount reloaded = accountRepository.findByUserId(deletedAdmin.getUserId()).orElseThrow();
        Assert.assertTrue(reloaded.isDeleted());
        Assert.assertEquals(UserAccountStatus.DISABLED, reloaded.getStatus());
        Assert.assertEquals(base, reloaded.getUpdatedAt());
    }

    private UserAccount insertAccount(String loginName, String nickname, UserRole role,
                                      UserAccountStatus status, Instant createdAt) {
        return insertAccountWithId(UUID.randomUUID().toString(), loginName, nickname, role, status, createdAt);
    }

    private UserAccount insertAccountWithId(String userId, String loginName, String nickname, UserRole role,
                                            UserAccountStatus status, Instant createdAt) {
        UserAccount account = UserAccount.builder()
                .userId(userId)
                .loginName(loginName)
                .passwordHash("hash-" + loginName)
                .nickname(nickname)
                .role(role)
                .status(status)
                .deleted(false)
                .createdAt(createdAt)
                .updatedAt(createdAt)
                .build();
        accountRepository.insert(account);
        return account;
    }

    @Configuration
    @MapperScan(basePackages = "com.flocier.infrastructure.dao", sqlSessionFactoryRef = "authSqlSessionFactory")
    static class MysqlTestConfiguration {

        @Bean
        DataSource authDataSource(Environment environment) {
            return DataSourceBuilder.create()
                    .driverClassName(environment.getRequiredProperty("spring.datasource.mysql.driver-class-name"))
                    .url(environment.getRequiredProperty("spring.datasource.mysql.url"))
                    .username(environment.getRequiredProperty("spring.datasource.mysql.username"))
                    .password(environment.getRequiredProperty("spring.datasource.mysql.password"))
                    .build();
        }

        @Bean
        SqlSessionFactory authSqlSessionFactory(DataSource authDataSource) throws Exception {
            SqlSessionFactoryBean factoryBean = new SqlSessionFactoryBean();
            factoryBean.setDataSource(authDataSource);
            factoryBean.setMapperLocations(new PathMatchingResourcePatternResolver()
                    .getResources("classpath:mybatis/mapper/*_mapper.xml"));
            return factoryBean.getObject();
        }
    }
}
