package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.infrastructure.adapter.repository.mysql.RunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.mysql.SessionLedgerRepository;
import com.flocier.test.support.TemporarySchemaContextInitializer;
import com.flocier.test.support.TestSchemaGuard;
import org.apache.ibatis.session.SqlSessionFactory;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.annotation.MapperScan;
import org.springframework.boot.jdbc.DataSourceBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit4.SpringRunner;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.EnableTransactionManagement;

import javax.sql.DataSource;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** 使用真实 MySQL 验证会话与 Run 的键集分页：同时间戳、连续翻页与顺序稳定。 */
@RunWith(SpringRunner.class)
@ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)
@SpringBootTest(classes = {RuntimeHistoryPaginationMysqlTest.Config.class, SessionLedgerRepository.class,
        RunLedgerRepository.class}, webEnvironment = SpringBootTest.WebEnvironment.NONE)
@ActiveProfiles("dev")
public class RuntimeHistoryPaginationMysqlTest {

    @jakarta.annotation.Resource private ISessionLedgerRepository sessionRepository;
    @jakarta.annotation.Resource private IRunLedgerRepository runRepository;
    @jakarta.annotation.Resource private DataSource paginationDataSource;

    @jakarta.annotation.Resource private Environment environment;

    /** 自定义 DataSource 直接读取该配置；同时校验实际连接 URL，防止配置被覆盖后误写共享 schema。 */
    @Before
    public void requireTemporarySchema() {
        String configuredUrl = environment.getRequiredProperty("spring.datasource.mysql.url");
        TestSchemaGuard.assertTemporarySchema(configuredUrl);
        try (java.sql.Connection connection = paginationDataSource.getConnection()) {
            String actualUrl = connection.getMetaData().getURL();
            TestSchemaGuard.assertTemporarySchema(actualUrl);
            Assert.assertEquals("自定义 DataSource 实际连接库必须与配置一致",
                    TestSchemaGuard.extractDatabaseName(configuredUrl),
                    TestSchemaGuard.extractDatabaseName(actualUrl));
        } catch (java.sql.SQLException e) {
            throw new IllegalStateException("无法校验测试数据源 URL: " + e.getClass().getSimpleName());
        }
    }

    @Test
    public void sessionCursorPagesCoverAllRowsWithoutRepeat() {
        String suffix = UUID.randomUUID().toString();
        String userId = "paginate-user-" + suffix;
        String session = "paginate-session-" + suffix;
        JdbcTemplate jdbc = new JdbcTemplate(paginationDataSource);
        try {
            // 同一 last_active_at 的两条记录用于验证会话标识倒序的稳定边界。
            insertSession(jdbc, session + "-d", userId, "2026-01-01 11:00:00");
            insertSession(jdbc, session + "-b", userId, "2026-01-01 10:00:00");
            insertSession(jdbc, session + "-a", userId, "2026-01-01 10:00:00");
            insertSession(jdbc, session + "-c", userId, "2026-01-01 09:00:00");
            insertSession(jdbc, session + "-e", userId, "2026-01-01 08:00:00");

            List<String> seen = new ArrayList<>();
            Instant cursorAt = null;
            String cursorId = null;
            int pageSize = 2;
            while (true) {
                List<SessionLedgerEntity> fetched = sessionRepository.findRecentActiveSessionsByUser(userId,
                        cursorAt, cursorId, pageSize + 1);
                if (fetched.isEmpty()) break;
                boolean hasMore = fetched.size() > pageSize;
                List<SessionLedgerEntity> page = fetched.subList(0, Math.min(pageSize, fetched.size()));
                page.forEach(item -> seen.add(item.getSessionId()));
                if (!hasMore) break;
                SessionLedgerEntity last = page.get(page.size() - 1);
                cursorAt = last.getLastActiveAt();
                cursorId = last.getSessionId();
            }

            Assert.assertEquals(List.of(session + "-d", session + "-b", session + "-a", session + "-c",
                    session + "-e"), seen);
        } finally {
            jdbc.update("DELETE FROM session_ledger WHERE user_id = ?", userId);
        }
    }

    @Test
    public void runCursorPagesCoverAllRowsWithoutRepeat() {
        String suffix = UUID.randomUUID().toString();
        String userId = "paginate-run-user-" + suffix;
        String session = "paginate-run-session-" + suffix;
        JdbcTemplate jdbc = new JdbcTemplate(paginationDataSource);
        try {
            insertSession(jdbc, session, userId, "2026-02-01 12:00:00");
            insertRun(jdbc, session + "-3", session, userId, "2026-02-01 11:00:00");
            insertRun(jdbc, session + "-2", session, userId, "2026-02-01 10:00:00");
            insertRun(jdbc, session + "-1", session, userId, "2026-02-01 09:00:00");

            List<String> seen = new ArrayList<>();
            Instant cursorAt = null;
            String cursorId = null;
            int pageSize = 1;
            while (true) {
                List<RunLedgerEntity> fetched = runRepository.findBySessionId(session, cursorAt, cursorId,
                        pageSize + 1);
                if (fetched.isEmpty()) break;
                boolean hasMore = fetched.size() > pageSize;
                List<RunLedgerEntity> page = fetched.subList(0, Math.min(pageSize, fetched.size()));
                page.forEach(item -> seen.add(item.getRunId()));
                if (!hasMore) break;
                RunLedgerEntity last = page.get(page.size() - 1);
                cursorAt = last.getStartedAt();
                cursorId = last.getRunId();
            }

            Assert.assertEquals(List.of(session + "-3", session + "-2", session + "-1"), seen);
        } finally {
            jdbc.update("DELETE FROM run_ledger WHERE session_id = ?", session);
            jdbc.update("DELETE FROM session_ledger WHERE session_id = ?", session);
        }
    }

    private void insertSession(JdbcTemplate jdbc, String sessionId, String userId, String lastActiveAt) {
        jdbc.update("INSERT INTO session_ledger (session_id, user_id, title, status, started_at, last_active_at, "
                        + "create_time, update_time) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                sessionId, userId, sessionId, "COMPLETED", Timestamp.valueOf(lastActiveAt),
                Timestamp.valueOf(lastActiveAt), Timestamp.valueOf(lastActiveAt), Timestamp.valueOf(lastActiveAt));
    }

    private void insertRun(JdbcTemplate jdbc, String runId, String sessionId, String userId, String startedAt) {
        jdbc.update("INSERT INTO run_ledger (run_id, session_id, request_id, agent_id, user_id, status, started_at, "
                        + "create_time, update_time) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                runId, sessionId, "request-" + runId, "react-runtime", userId, "COMPLETED",
                Timestamp.valueOf(startedAt), Timestamp.valueOf(startedAt), Timestamp.valueOf(startedAt));
    }

    @Configuration
    @EnableTransactionManagement
    @MapperScan(basePackages = "com.flocier.infrastructure.dao", sqlSessionFactoryRef = "paginationSqlSessionFactory")
    static class Config {
        @Bean DataSource paginationDataSource(org.springframework.core.env.Environment environment) {
            return DataSourceBuilder.create()
                    .driverClassName(environment.getRequiredProperty("spring.datasource.mysql.driver-class-name"))
                    .url(environment.getRequiredProperty("spring.datasource.mysql.url"))
                    .username(environment.getRequiredProperty("spring.datasource.mysql.username"))
                    .password(environment.getRequiredProperty("spring.datasource.mysql.password"))
                    .build();
        }

        @Bean SqlSessionFactory paginationSqlSessionFactory(DataSource paginationDataSource) throws Exception {
            SqlSessionFactoryBean bean = new SqlSessionFactoryBean();
            bean.setDataSource(paginationDataSource);
            PathMatchingResourcePatternResolver resolver = new PathMatchingResourcePatternResolver();
            List<Resource> locations = new ArrayList<>();
            locations.addAll(List.of(resolver.getResources("classpath:mybatis/mapper/session_ledger_mapper.xml")));
            locations.addAll(List.of(resolver.getResources("classpath:mybatis/mapper/run_ledger_mapper.xml")));
            bean.setMapperLocations(locations.toArray(new Resource[0]));
            return bean.getObject();
        }

        @Bean PlatformTransactionManager transactionManager(DataSource paginationDataSource) {
            return new DataSourceTransactionManager(paginationDataSource);
        }
    }
}
