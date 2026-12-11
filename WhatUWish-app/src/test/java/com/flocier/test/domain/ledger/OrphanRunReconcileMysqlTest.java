package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.ledger.reconcile.LedgerReconcilePort;
import com.flocier.domain.agent.ledger.reconcile.OrphanRunReconciler;
import com.flocier.domain.agent.ledger.reconcile.ReconcileReport;
import com.flocier.infrastructure.dao.reconcile.MybatisLedgerReconcileDao;
import com.flocier.test.support.TemporarySchemaContextInitializer;
import org.apache.ibatis.session.SqlSessionFactory;
import org.junit.After;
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
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit4.SpringRunner;

import javax.sql.DataSource;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 真实 MySQL 临时 schema 验证启动对账：
 * RUNNING 孤儿 -> CANCELLED、父 Run 终态工具 -> ERROR、会话计数以 run_ledger 为准、二次执行 0 变更。
 *
 * <p>安全门禁：测试开始先断言 {@code SELECT DATABASE()} 等于 JDBC URL 中的库名，
 * 且库名必须是 {@code whatuwish_w9_verify_*} 临时 schema；否则立即失败，绝不写入共享 dev schema。
 * 本类只插入/清理自己的 {@code t101-*} 前缀行。</p>
 */
@RunWith(SpringRunner.class)
@ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)
@SpringBootTest(classes = {OrphanRunReconcileMysqlTest.Config.class, MybatisLedgerReconcileDao.class},
        webEnvironment = SpringBootTest.WebEnvironment.NONE)
@ActiveProfiles("dev")
public class OrphanRunReconcileMysqlTest {

    private static final Pattern JDBC_SCHEMA = Pattern.compile("jdbc:mysql://[^/]+/([^?]+)");

    @jakarta.annotation.Resource
    private LedgerReconcilePort reconcilePort;

    @jakarta.annotation.Resource
    private DataSource reconcileDataSource;

    @jakarta.annotation.Resource
    private org.springframework.core.env.Environment environment;

    private JdbcTemplate jdbc;
    private String prefix;

    @Before
    public void verifyTemporarySchemaBeforeWriting() {
        jdbc = new JdbcTemplate(reconcileDataSource);
        String selected = jdbc.queryForObject("SELECT DATABASE()", String.class);
        Matcher matcher = JDBC_SCHEMA.matcher(environment.getRequiredProperty("spring.datasource.mysql.url"));
        Assert.assertTrue("JDBC URL must contain a schema name", matcher.find());
        String expected = matcher.group(1);
        Assert.assertTrue("refuse to write non-temporary schema: " + expected,
                expected.startsWith("whatuwish_w9_verify_"));
        Assert.assertEquals("SELECT DATABASE() must equal JDBC URL schema before any write", expected, selected);
        prefix = "t101-" + UUID.randomUUID();
    }

    @After
    public void cleanupOnlyOwnRows() {
        if (jdbc == null || prefix == null) {
            return;
        }
        jdbc.update("DELETE FROM tool_invocation_ledger WHERE tool_invocation_id LIKE ?", prefix + "%");
        jdbc.update("DELETE FROM run_ledger WHERE run_id LIKE ?", prefix + "%");
        jdbc.update("DELETE FROM session_ledger WHERE session_id LIKE ?", prefix + "%");
    }

    @Test
    public void reconcileConvergesOrphansAndIsIdempotent() {
        Instant now = Instant.now();
        String sessionId = prefix + "-session";
        String oldRun = prefix + "-old-run";
        String oldToolRun = prefix + "-old-tool-run";
        String oldTool = prefix + "-old-tool";
        String recentRun = prefix + "-recent-run";
        String terminalRun = prefix + "-terminal-run";
        String terminalTool = prefix + "-terminal-tool";
        String failedRun = prefix + "-failed-run";

        insertSession(sessionId, 9, 9, 9, "FAILED", now.minus(Duration.ofHours(2)));
        insertRun(oldRun, sessionId, "RUNNING", now.minus(Duration.ofMinutes(10)), null);
        insertRun(oldToolRun, sessionId, "RUNNING", now.minus(Duration.ofMinutes(9)), null);
        insertTool(oldTool, oldToolRun, sessionId, now.minus(Duration.ofMinutes(8)));
        insertRun(recentRun, sessionId, "RUNNING", now.minus(Duration.ofMinutes(1)), null);
        insertRun(terminalRun, sessionId, "COMPLETED", now.minus(Duration.ofMinutes(30)), now.minus(Duration.ofMinutes(29)));
        insertTool(terminalTool, terminalRun, sessionId, now.minus(Duration.ofMinutes(28)));
        insertRun(failedRun, sessionId, "FAILED", now.minus(Duration.ofMinutes(20)), now.minus(Duration.ofMinutes(19)));

        OrphanRunReconciler reconciler = new OrphanRunReconciler(reconcilePort, 300, 500, 200);
        ReconcileReport first = reconciler.reconcile(now);

        Assert.assertEquals(2, first.getRunConverged());
        Assert.assertEquals(2, first.getToolConverged());
        Assert.assertTrue("unexpected reconcile errors: " + first.getErrors(), first.getErrors().isEmpty());

        assertRunStatus(oldRun, "CANCELLED", "SERVER_RESTART", "server restarted", true);
        assertRunStatus(oldToolRun, "CANCELLED", "SERVER_RESTART", "server restarted", true);
        assertRunStatus(recentRun, "RUNNING", null, null, false);
        // 历史终态不得被改写。
        assertRunStatus(terminalRun, "COMPLETED", null, null, true);
        assertRunStatus(failedRun, "FAILED", null, null, true);

        assertToolStatus(oldTool, "ERROR", "SERVER_RESTART");
        assertToolStatus(terminalTool, "ERROR", "SERVER_RESTART");

        Assert.assertEquals(5, jdbc.queryForObject(
                "SELECT run_count FROM session_ledger WHERE session_id = ?", Integer.class, sessionId).intValue());
        Assert.assertEquals(1, jdbc.queryForObject(
                "SELECT finished_run_count FROM session_ledger WHERE session_id = ?", Integer.class, sessionId).intValue());
        Assert.assertEquals(1, jdbc.queryForObject(
                "SELECT failed_run_count FROM session_ledger WHERE session_id = ?", Integer.class, sessionId).intValue());
        Assert.assertEquals("ACTIVE", jdbc.queryForObject(
                "SELECT status FROM session_ledger WHERE session_id = ?", String.class, sessionId));
        Assert.assertNotNull("duration must be persisted for orphan run", jdbc.queryForObject(
                "SELECT JSON_EXTRACT(ext_json, '$.reconcileDurationMs') FROM run_ledger WHERE run_id = ?",
                Object.class, oldRun));

        ReconcileReport second = reconciler.reconcile(now);

        Assert.assertEquals(0, second.getRunConverged());
        Assert.assertEquals(0, second.getToolConverged());
        Assert.assertEquals(0, second.getSessionConverged());
        Assert.assertTrue(second.getErrors().isEmpty());
        Assert.assertEquals("RUNNING", runStatus(recentRun));
    }

    private void insertSession(String sessionId, int runCount, int finished, int failed, String status, Instant at) {
        Timestamp ts = Timestamp.from(at);
        jdbc.update("INSERT INTO session_ledger (session_id, user_id, title, status, run_count, "
                        + "finished_run_count, failed_run_count, started_at, last_active_at, create_time, update_time) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                sessionId, prefix + "-user", sessionId, status, runCount, finished, failed, ts, ts, ts, ts);
    }

    private void insertRun(String runId, String sessionId, String status, Instant startedAt, Instant finishedAt) {
        Timestamp started = Timestamp.from(startedAt);
        Timestamp finished = finishedAt == null ? null : Timestamp.from(finishedAt);
        jdbc.update("INSERT INTO run_ledger (run_id, session_id, request_id, agent_id, user_id, status, "
                        + "started_at, finished_at, create_time, update_time) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                runId, sessionId, prefix + "-request-" + UUID.randomUUID(), "react-runtime", prefix + "-user",
                status, started, finished, started, started);
    }

    private void insertTool(String toolInvocationId, String runId, String sessionId, Instant startedAt) {
        Timestamp started = Timestamp.from(startedAt);
        jdbc.update("INSERT INTO tool_invocation_ledger (tool_invocation_id, run_id, session_id, "
                        + "tool_name, status, started_at, create_time, update_time) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                toolInvocationId, runId, sessionId, "workspace_read", "RUNNING", started, started, started);
    }

    private void assertRunStatus(String runId, String status, String errorCode, String errorMessage,
                                 boolean finishedAtRequired) {
        Assert.assertEquals(status, runStatus(runId));
        Assert.assertEquals(errorCode, jdbc.queryForObject(
                "SELECT error_code FROM run_ledger WHERE run_id = ?", String.class, runId));
        Assert.assertEquals(errorMessage, jdbc.queryForObject(
                "SELECT error_message FROM run_ledger WHERE run_id = ?", String.class, runId));
        Timestamp finishedAt = jdbc.queryForObject(
                "SELECT finished_at FROM run_ledger WHERE run_id = ?", Timestamp.class, runId);
        if (finishedAtRequired) {
            Assert.assertNotNull(finishedAt);
        }
    }

    private void assertToolStatus(String toolInvocationId, String status, String errorCode) {
        Assert.assertEquals(status, jdbc.queryForObject(
                "SELECT status FROM tool_invocation_ledger WHERE tool_invocation_id = ?", String.class,
                toolInvocationId));
        Assert.assertEquals(errorCode, jdbc.queryForObject(
                "SELECT error_code FROM tool_invocation_ledger WHERE tool_invocation_id = ?", String.class,
                toolInvocationId));
        Assert.assertNotNull(jdbc.queryForObject(
                "SELECT finished_at FROM tool_invocation_ledger WHERE tool_invocation_id = ?", Timestamp.class,
                toolInvocationId));
    }

    private String runStatus(String runId) {
        return jdbc.queryForObject("SELECT status FROM run_ledger WHERE run_id = ?", String.class, runId);
    }

    @Configuration
    @MapperScan(basePackages = "com.flocier.infrastructure.dao", sqlSessionFactoryRef = "reconcileSqlSessionFactory")
    static class Config {

        @Bean
        DataSource reconcileDataSource(org.springframework.core.env.Environment environment) {
            return DataSourceBuilder.create()
                    .driverClassName(environment.getRequiredProperty("spring.datasource.mysql.driver-class-name"))
                    .url(environment.getRequiredProperty("spring.datasource.mysql.url"))
                    .username(environment.getRequiredProperty("spring.datasource.mysql.username"))
                    .password(environment.getRequiredProperty("spring.datasource.mysql.password"))
                    .build();
        }

        @Bean
        SqlSessionFactory reconcileSqlSessionFactory(DataSource reconcileDataSource) throws Exception {
            SqlSessionFactoryBean factoryBean = new SqlSessionFactoryBean();
            factoryBean.setDataSource(reconcileDataSource);
            PathMatchingResourcePatternResolver resolver = new PathMatchingResourcePatternResolver();
            List<Resource> locations = new ArrayList<>();
            locations.addAll(List.of(resolver.getResources("classpath:mybatis/mapper/run_ledger_mapper.xml")));
            locations.addAll(List.of(resolver.getResources("classpath:mybatis/mapper/tool_invocation_ledger_mapper.xml")));
            locations.addAll(List.of(resolver.getResources("classpath:mybatis/mapper/session_ledger_mapper.xml")));
            factoryBean.setMapperLocations(locations.toArray(new Resource[0]));
            return factoryBean.getObject();
        }
    }
}
