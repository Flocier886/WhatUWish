package com.flocier.test.auth;

import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.infrastructure.adapter.repository.mysql.RunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.mysql.SessionLedgerRepository;
import com.flocier.test.support.TemporarySchemaContextInitializer;
import com.flocier.test.support.TestSchemaGuard;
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
import org.springframework.core.env.Environment;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit4.SpringRunner;

import javax.sql.DataSource;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * 真实 MySQL 验证会话归属查询与 Run 事实的会话级读取。
 *
 * <p>Run 的用户过滤不属于仓储层职责：运行时读路径由 {@code RuntimeHistoryQueryService}
 * 先校验会话/运行归属（见 {@code HistoryUserScopeTest}），写路径由
 * {@code LedgerRecordingService} 在落库前校验。因此这里不再断言生产运行查询按用户过滤，
 * 只验证会话归属事实与 Run 按会话读取。</p>
 */
@RunWith(SpringRunner.class)
@ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)
@SpringBootTest(classes = LedgerUserOwnershipMysqlTest.MysqlTestConfiguration.class,
        webEnvironment = SpringBootTest.WebEnvironment.NONE)
@ActiveProfiles("dev")
public class LedgerUserOwnershipMysqlTest {

    private static final String PREFIX = "it-owner-";

    @Autowired
    private ISessionLedgerRepository sessionRepository;

    @Autowired
    private IRunLedgerRepository runRepository;

    @Autowired
    private DataSource dataSource;

    @Autowired
    private Environment environment;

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
        jdbcTemplate.update("DELETE FROM run_ledger WHERE session_id LIKE ?", PREFIX + "%");
        jdbcTemplate.update("DELETE FROM session_ledger WHERE session_id LIKE ?", PREFIX + "%");
    }

    @Test
    public void shouldFilterSessionsByOwnerAndReadRunFactsBySession() {
        Instant now = Instant.now();
        String userA = "user-a";
        String userB = "user-b";
        String sessionA = PREFIX + UUID.randomUUID();
        String sessionB = PREFIX + UUID.randomUUID();
        String legacySession = PREFIX + UUID.randomUUID();

        sessionRepository.save(session(sessionA, userA, now));
        sessionRepository.save(session(sessionB, userB, now));
        sessionRepository.save(session(legacySession, null, now));
        runRepository.save(run(PREFIX + UUID.randomUUID(), sessionA, userA, "run-a-1", now));
        runRepository.save(run(PREFIX + UUID.randomUUID(), sessionA, userB, "run-b-1", now));

        List<SessionLedgerEntity> userASessions =
                sessionRepository.findRecentActiveSessionsByUser(userA, 100);
        Assert.assertTrue(userASessions.stream().anyMatch(item -> sessionA.equals(item.getSessionId())));
        Assert.assertTrue(userASessions.stream().noneMatch(item -> sessionB.equals(item.getSessionId())));
        Assert.assertTrue(userASessions.stream().noneMatch(item -> legacySession.equals(item.getSessionId())));

        List<SessionLedgerEntity> legacySessions = sessionRepository.findLegacySessions(100);
        Assert.assertTrue(legacySessions.stream().anyMatch(item -> legacySession.equals(item.getSessionId())));
        Assert.assertTrue(legacySessions.stream().allMatch(item -> item.getUserId() == null || item.getUserId().isBlank()));

        // 仓储层只提供会话级 Run 事实读取；归属过滤由读侧边界（RuntimeHistoryQueryService）
        // 与写侧边界（LedgerRecordingService）负责，仓储层不再保留"看似已按用户过滤"的死查询。
        List<RunLedgerEntity> sessionRuns = runRepository.findBySessionId(sessionA, 100);
        Assert.assertEquals(2, sessionRuns.size());
        Assert.assertTrue(sessionRuns.stream().anyMatch(item -> userA.equals(item.getUserId())));
        Assert.assertTrue(sessionRuns.stream().anyMatch(item -> userB.equals(item.getUserId())));
        Assert.assertTrue(sessionRuns.stream().allMatch(item -> sessionA.equals(item.getSessionId())));
    }

    private SessionLedgerEntity session(String sessionId, String userId, Instant now) {
        return SessionLedgerEntity.builder()
                .sessionId(sessionId)
                .userId(userId)
                .agentId("agent-it")
                .title("ownership-it")
                .status("ACTIVE")
                .runCount(0)
                .finishedRunCount(0)
                .failedRunCount(0)
                .idempotencyKey("session:create:" + sessionId)
                .startedAt(now)
                .lastActiveAt(now)
                .createdAt(now)
                .updatedAt(now)
                .build();
    }

    private RunLedgerEntity run(String runId, String sessionId, String userId, String idempotencyKey, Instant now) {
        return RunLedgerEntity.builder()
                .runId(runId)
                .sessionId(sessionId)
                .requestId(runId)
                .traceId(runId)
                .agentId("agent-it")
                .userId(userId)
                .triggerSource("test")
                .status("RUNNING")
                .queryText("ownership-it")
                .idempotencyKey(idempotencyKey)
                .startedAt(now)
                .createdAt(now)
                .updatedAt(now)
                .build();
    }

    @Configuration
    @MapperScan(basePackages = "com.flocier.infrastructure.dao", sqlSessionFactoryRef = "ownershipSqlSessionFactory")
    static class MysqlTestConfiguration {

        @Bean
        DataSource ownershipDataSource(Environment environment) {
            return DataSourceBuilder.create()
                    .driverClassName(environment.getRequiredProperty("spring.datasource.mysql.driver-class-name"))
                    .url(environment.getRequiredProperty("spring.datasource.mysql.url"))
                    .username(environment.getRequiredProperty("spring.datasource.mysql.username"))
                    .password(environment.getRequiredProperty("spring.datasource.mysql.password"))
                    .build();
        }

        @Bean
        SqlSessionFactory ownershipSqlSessionFactory(DataSource ownershipDataSource) throws Exception {
            SqlSessionFactoryBean factoryBean = new SqlSessionFactoryBean();
            factoryBean.setDataSource(ownershipDataSource);
            factoryBean.setMapperLocations(new PathMatchingResourcePatternResolver()
                    .getResources("classpath:mybatis/mapper/*_mapper.xml"));
            return factoryBean.getObject();
        }

        @Bean
        SessionLedgerRepository mysqlSessionLedgerRepository() {
            return new SessionLedgerRepository();
        }

        @Bean
        RunLedgerRepository mysqlRunLedgerRepository() {
            return new RunLedgerRepository();
        }
    }
}
