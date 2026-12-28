package com.flocier.test.auth;

import com.flocier.application.agent.auth.AuthApplicationService;
import com.flocier.application.agent.auth.JwtTokenService;
import com.flocier.application.agent.auth.PasswordPolicy;
import com.flocier.application.agent.auth.RefreshTokenRevocationService;
import com.flocier.application.agent.auth.RefreshTokenService;
import com.flocier.domain.user.adapter.repository.IUserAccountRepository;
import com.flocier.domain.user.adapter.repository.IUserAuthSessionRepository;
import com.flocier.domain.user.model.entity.UserAccount;
import com.flocier.domain.user.model.entity.UserAuthSession;
import com.flocier.infrastructure.adapter.repository.mysql.UserAccountRepository;
import com.flocier.infrastructure.adapter.repository.mysql.UserAuthSessionRepository;
import com.flocier.infrastructure.dao.IUserAccountDao;
import com.flocier.infrastructure.dao.IUserAuthSessionDao;
import com.flocier.test.support.TemporarySchemaContextInitializer;
import com.flocier.test.support.TestSchemaGuard;
import com.flocier.types.auth.config.AuthProperties;
import com.flocier.types.auth.exception.AuthenticationException;
import org.apache.ibatis.session.SqlSessionFactory;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.annotation.MapperScan;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.jdbc.DataSourceBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import org.springframework.core.env.Environment;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit4.SpringRunner;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import org.springframework.transaction.support.TransactionTemplate;

import javax.sql.DataSource;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * 真实 MySQL 验证刷新令牌重放吊销：
 * 条件轮换失败与账号不可用分支的吊销必须在独立事务中提交，且只影响目标 session。
 *
 * <p>写入前由 {@link TemporarySchemaContextInitializer} 与 {@link #requireTemporarySchema()}
 * 双重确认目标 schema 是 {@code *_verify_*} 临时库；共享 dev schema 只读。</p>
 */
@RunWith(SpringRunner.class)
@ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)
@SpringBootTest(classes = RefreshTokenRevocationMysqlTest.MysqlTestConfiguration.class,
        webEnvironment = SpringBootTest.WebEnvironment.NONE)
@ActiveProfiles("dev")
public class RefreshTokenRevocationMysqlTest {

    private static final String LOGIN_PREFIX = "it-t172-";
    private static final String PASSWORD = "correct-horse-1";
    private static final String JWT_SECRET = "test-only-t172-secret-0123456789-abcdefghijklmnopqrstuvwxyz";

    @Autowired
    private IUserAccountRepository accountRepository;

    @Autowired
    private IUserAuthSessionRepository sessionRepository;

    @Autowired
    private ToggleableSessionRepository refreshSessionRepository;

    @Autowired
    private RefreshTokenRevocationService revocationService;

    @Autowired
    private RefreshTokenService refreshTokenService;

    @Autowired
    private AuthApplicationService authApplicationService;

    @Autowired
    private JwtTokenService jwtTokenService;

    @Autowired
    private DataSource dataSource;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @Autowired
    private Environment environment;

    private boolean temporarySchemaVerified;
    private JdbcTemplate jdbcTemplate;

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
        jdbcTemplate = new JdbcTemplate(dataSource);
        temporarySchemaVerified = true;
    }

    @After
    public void cleanup() {
        if (!temporarySchemaVerified) {
            return;
        }
        jdbcTemplate.update("DELETE FROM user_auth_session WHERE user_id IN "
                + "(SELECT user_id FROM user_account WHERE login_name LIKE ?)", LOGIN_PREFIX + "%");
        jdbcTemplate.update("DELETE FROM user_account WHERE login_name LIKE ?", LOGIN_PREFIX + "%");
    }

    @Test
    public void shouldRotateNormallyAndRecordPreviousHash() {
        Registration registration = register();
        Instant next = registration.now().plusSeconds(1);

        AuthApplicationService.AuthTokenResult refreshed =
                authApplicationService.refresh(registration.refreshToken(), client(), next);

        Assert.assertNotEquals(registration.refreshToken(), refreshed.refreshToken());
        Assert.assertNull("正常轮换不得吊销会话", revokedAt(registration.sessionId()));
        Map<String, Object> hashes = jdbcTemplate.queryForMap(
                "SELECT refresh_token_hash, previous_refresh_token_hash "
                        + "FROM user_auth_session WHERE session_id = ?", registration.sessionId());
        Assert.assertEquals("当前摘要更新为新令牌",
                refreshTokenService.hash(refreshed.refreshToken()), hashes.get("refresh_token_hash"));
        Assert.assertEquals("上一代摘要原子写入旧令牌",
                refreshTokenService.hash(registration.refreshToken()),
                hashes.get("previous_refresh_token_hash"));
    }

    @Test
    public void shouldRevokeSessionChainWhenPreviousTokenIsReplayed() {
        Registration firstDevice = register();
        Registration secondDevice = login(firstDevice.loginName(), firstDevice.now());
        Registration otherUser = register();
        Instant rotateAt = firstDevice.now().plusSeconds(1);

        AuthApplicationService.AuthTokenResult rotated = authApplicationService.refresh(
                firstDevice.refreshToken(), client(), rotateAt);
        Assert.assertNull("正常轮换不吊销", revokedAt(firstDevice.sessionId()));

        // 顺序重放：攻击者先用旧令牌换到新令牌，合法用户随后再次提交旧令牌。
        AuthenticationException replay = Assert.assertThrows(AuthenticationException.class,
                () -> authApplicationService.refresh(firstDevice.refreshToken(), client(),
                        rotateAt.plusSeconds(1)));
        Assert.assertEquals("REFRESH_TOKEN_REUSED", replay.getCode());
        Assert.assertNotNull("上一代重放必须在独立事务中提交吊销",
                revokedAt(firstDevice.sessionId()));

        // 攻击者手里的新令牌随会话链一并失效。
        Assert.assertEquals("SESSION_REVOKED", Assert.assertThrows(AuthenticationException.class,
                () -> authApplicationService.refresh(rotated.refreshToken(), client(),
                        rotateAt.plusSeconds(2))).getCode());

        Assert.assertNull("同用户其他设备不受影响", revokedAt(secondDevice.sessionId()));
        Assert.assertNull("其他用户不受影响", revokedAt(otherUser.sessionId()));
        Assert.assertNotNull("同用户其他设备仍可刷新", authApplicationService.refresh(
                secondDevice.refreshToken(), client(), rotateAt.plusSeconds(3)).refreshToken());
        Assert.assertNotNull("其他用户仍可刷新", authApplicationService.refresh(
                otherUser.refreshToken(), client(), rotateAt.plusSeconds(3)).refreshToken());
    }

    @Test
    public void shouldCommitChainRevocationWhenConditionalRotationFails() {
        Registration registration = register();
        // 模拟并发失败方：条件更新返回 0，会话行仍能被 sessionId 定位。
        refreshSessionRepository.failNextRotate = true;

        AuthenticationException error = Assert.assertThrows(AuthenticationException.class,
                () -> authApplicationService.refresh(registration.refreshToken(), client(),
                        registration.now().plusSeconds(1)));

        Assert.assertEquals("REFRESH_TOKEN_REUSED", error.getCode());
        Assert.assertNotNull("重放后吊销必须在独立事务中提交",
                revokedAt(registration.sessionId()));
    }

    @Test
    public void shouldRejectWinnersNextTokenAfterReplayRevocation() {
        Registration registration = register();
        refreshSessionRepository.failNextRotate = true;
        Assert.assertEquals("REFRESH_TOKEN_REUSED", Assert.assertThrows(AuthenticationException.class,
                () -> authApplicationService.refresh(registration.refreshToken(), client(),
                        registration.now().plusSeconds(1))).getCode());

        // 并发成功方已提交的新刷新令牌；会话链吊销后它也必须立即失效。
        String winnerToken = "t172-winner-" + UUID.randomUUID();
        jdbcTemplate.update("UPDATE user_auth_session SET refresh_token_hash = ? WHERE session_id = ?",
                refreshTokenService.hash(winnerToken), registration.sessionId());

        AuthenticationException error = Assert.assertThrows(AuthenticationException.class,
                () -> authApplicationService.refresh(winnerToken, client(),
                        registration.now().plusSeconds(2)));
        Assert.assertEquals("SESSION_REVOKED", error.getCode());
    }

    @Test
    public void shouldNotRevokeOtherSessionsOrUsers() {
        Registration firstDevice = register();
        // 使用不晚于真实时钟的时间签发访问令牌，避免 Auth0 java-jwt 拒绝未来 iat。
        Registration secondDevice = login(firstDevice.loginName(), firstDevice.now());
        Registration otherUser = register();
        refreshSessionRepository.failNextRotate = true;

        Assert.assertEquals("REFRESH_TOKEN_REUSED", Assert.assertThrows(AuthenticationException.class,
                () -> authApplicationService.refresh(firstDevice.refreshToken(), client(),
                        firstDevice.now().plusSeconds(2))).getCode());

        Assert.assertNotNull(revokedAt(firstDevice.sessionId()));
        Assert.assertNull("同一用户其他设备不受影响", revokedAt(secondDevice.sessionId()));
        Assert.assertNull("其他用户不受影响", revokedAt(otherUser.sessionId()));
        Assert.assertNotNull("同用户其他设备仍可刷新", authApplicationService.refresh(
                secondDevice.refreshToken(), client(), firstDevice.now().plusSeconds(3)).refreshToken());
        Assert.assertNotNull("其他用户仍可刷新", authApplicationService.refresh(
                otherUser.refreshToken(), client(), firstDevice.now().plusSeconds(3)).refreshToken());
    }

    @Test
    public void shouldCommitRevocationWhenAccountUnavailableAtRefresh() {
        Registration registration = register();
        UserAccount account = accountRepository.findByUserId(registration.userId()).orElseThrow();
        account.disable(registration.now().plusSeconds(10));
        accountRepository.update(account);

        AuthenticationException error = Assert.assertThrows(AuthenticationException.class,
                () -> authApplicationService.refresh(registration.refreshToken(), client(),
                        registration.now().plusSeconds(20)));

        Assert.assertEquals("SESSION_REVOKED", error.getCode());
        Assert.assertNotNull("账号不可用分支的吊销不得被外层异常回滚",
                revokedAt(registration.sessionId()));
    }

    @Test
    public void shouldRevokeOnlyTargetRowAndBeIdempotent() {
        Registration firstDevice = register();
        Registration secondDevice = login(firstDevice.loginName(), firstDevice.now());
        Registration otherUser = register();
        Instant revokeAt = firstDevice.now().plusSeconds(5);

        Assert.assertEquals(1, revocationService.revokeSession(firstDevice.sessionId(), revokeAt));
        Assert.assertEquals("重复吊销幂等", 0,
                revocationService.revokeSession(firstDevice.sessionId(), revokeAt.plusSeconds(1)));

        Assert.assertNotNull(revokedAt(firstDevice.sessionId()));
        Assert.assertNull("按 sessionId 只更新目标行", revokedAt(secondDevice.sessionId()));
        Assert.assertNull("不越权更新其他用户", revokedAt(otherUser.sessionId()));
    }

    @Test
    public void shouldCommitRevocationDespiteOuterTransactionRollback() {
        Registration registration = register();

        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            revocationService.revokeSession(registration.sessionId(),
                    registration.now().plusSeconds(1));
            status.setRollbackOnly();
        });

        Assert.assertNotNull("REQUIRES_NEW 的吊销必须在外层回滚后仍已提交",
                revokedAt(registration.sessionId()));
    }

    private Registration register() {
        Instant now = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        String loginName = LOGIN_PREFIX + UUID.randomUUID().toString().substring(0, 8);
        AuthApplicationService.AuthTokenResult result =
                authApplicationService.register(loginName, PASSWORD, "IT", client(), now);
        return new Registration(loginName, result.account().userId(), result.refreshToken(),
                jwtTokenService.verify(result.accessToken()).getSessionId(), now);
    }

    private Registration login(String loginName, Instant now) {
        AuthApplicationService.AuthTokenResult result =
                authApplicationService.login(loginName, PASSWORD, client(), now);
        return new Registration(loginName, result.account().userId(), result.refreshToken(),
                jwtTokenService.verify(result.accessToken()).getSessionId(), now);
    }

    /** 非空即表示吊销已提交；只断言存在性，不依赖驱动的日期类型。 */
    private Object revokedAt(String sessionId) {
        Map<String, Object> row = jdbcTemplate.queryForMap(
                "SELECT revoked_at FROM user_auth_session WHERE session_id = ?", sessionId);
        return row.get("revoked_at");
    }

    private AuthApplicationService.ClientInfo client() {
        return new AuthApplicationService.ClientInfo("JUnit", "127.0.0.1", "test-agent");
    }

    private record Registration(String loginName, String userId, String refreshToken,
                                String sessionId, Instant now) { }

    /**
     * 包装真实仓储，仅用于确定性地模拟并发轮换失败（条件更新返回 0），
     * 其余读写全部委托给 MySQL 实现。
     */
    static class ToggleableSessionRepository implements IUserAuthSessionRepository {

        private final IUserAuthSessionRepository delegate;
        private volatile boolean failNextRotate;

        ToggleableSessionRepository(IUserAuthSessionRepository delegate) {
            this.delegate = delegate;
        }

        @Override
        public void insert(UserAuthSession session) {
            delegate.insert(session);
        }

        @Override
        public Optional<UserAuthSession> findByRefreshTokenHash(String refreshTokenHash) {
            return delegate.findByRefreshTokenHash(refreshTokenHash);
        }

        @Override
        public Optional<UserAuthSession> findByPreviousRefreshTokenHash(String previousRefreshTokenHash) {
            return delegate.findByPreviousRefreshTokenHash(previousRefreshTokenHash);
        }

        @Override
        public Optional<UserAuthSession> findBySessionId(String sessionId) {
            return delegate.findBySessionId(sessionId);
        }

        @Override
        public void update(UserAuthSession session) {
            delegate.update(session);
        }

        @Override
        public boolean rotate(String sessionId, String currentRefreshTokenHash, String newRefreshTokenHash,
                              Instant lastSeenAt, Instant expiresAt) {
            if (failNextRotate) {
                failNextRotate = false;
                return false;
            }
            return delegate.rotate(sessionId, currentRefreshTokenHash, newRefreshTokenHash,
                    lastSeenAt, expiresAt);
        }

        @Override
        public int revokeBySessionId(String sessionId, Instant revokedAt) {
            return delegate.revokeBySessionId(sessionId, revokedAt);
        }

        @Override
        public int revokeByRefreshTokenHash(String refreshTokenHash, Instant revokedAt) {
            return delegate.revokeByRefreshTokenHash(refreshTokenHash, revokedAt);
        }

        @Override
        public int revokeAllByUserId(String userId, Instant revokedAt, String exceptSessionId) {
            return delegate.revokeAllByUserId(userId, revokedAt, exceptSessionId);
        }
    }

    @Configuration
    @EnableTransactionManagement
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

        @Bean
        PlatformTransactionManager transactionManager(DataSource authDataSource) {
            return new DataSourceTransactionManager(authDataSource);
        }

        @Bean
        IUserAccountRepository userAccountRepository(IUserAccountDao dao) {
            return new UserAccountRepository(dao);
        }

        @Bean
        @Primary
        IUserAuthSessionRepository userAuthSessionRepository(IUserAuthSessionDao dao) {
            return new UserAuthSessionRepository(dao);
        }

        @Bean
        ToggleableSessionRepository refreshSessionRepository(IUserAuthSessionRepository userAuthSessionRepository) {
            return new ToggleableSessionRepository(userAuthSessionRepository);
        }

        @Bean
        AuthProperties authProperties() {
            AuthProperties properties = new AuthProperties();
            properties.getJwt().setSecret(JWT_SECRET);
            return properties;
        }

        @Bean
        JwtTokenService jwtTokenService(AuthProperties properties) {
            return new JwtTokenService(properties);
        }

        @Bean
        PasswordPolicy passwordPolicy() {
            return new PasswordPolicy();
        }

        @Bean
        RefreshTokenRevocationService refreshTokenRevocationService(IUserAuthSessionRepository repository) {
            return new RefreshTokenRevocationService(repository);
        }

        @Bean
        RefreshTokenService refreshTokenService(ToggleableSessionRepository repository,
                                                AuthProperties properties,
                                                RefreshTokenRevocationService revocationService) {
            return new RefreshTokenService(repository, properties, revocationService);
        }

        @Bean
        AuthApplicationService authApplicationService(IUserAccountRepository accounts,
                                                      IUserAuthSessionRepository sessions,
                                                      RefreshTokenService refreshTokenService,
                                                      JwtTokenService jwtTokenService,
                                                      PasswordPolicy passwordPolicy,
                                                      AuthProperties properties) {
            return new AuthApplicationService(accounts, sessions, refreshTokenService,
                    jwtTokenService, passwordPolicy, properties);
        }
    }
}
