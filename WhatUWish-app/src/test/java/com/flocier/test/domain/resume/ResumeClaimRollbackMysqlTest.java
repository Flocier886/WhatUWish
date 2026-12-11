package com.flocier.test.domain.resume;

import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRecord;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlStatuses;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestStatuses;
import com.flocier.infrastructure.adapter.repository.mysql.DesktopControlAdapter;
import com.flocier.infrastructure.adapter.repository.mysql.UserInputRequestAdapter;
import com.flocier.infrastructure.dao.IDesktopControlDao;
import com.flocier.infrastructure.dao.IUserInputRequestDao;
import com.flocier.test.support.TemporarySchemaContextInitializer;
import com.flocier.test.support.TestSchemaGuard;
import jakarta.annotation.Resource;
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
import org.springframework.core.env.Environment;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit4.SpringRunner;

import javax.sql.DataSource;
import java.time.Instant;
import java.util.UUID;

/**
 * 回滚 SQL 的真实 MySQL 行为验证。
 *
 * <p>只允许在临时 schema 上运行：测试启动前由 {@link TestSchemaGuard} 校验 JDBC URL，
 * 并在同一连接上确认 {@code SELECT DATABASE()} 与 URL 数据库名一致。运行方式：
 * {@code SPRING_DATASOURCE_MYSQL_URL=jdbc:mysql://host:port/whatuwish_*_verify_* ...}。</p>
 */
@RunWith(SpringRunner.class)
@ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)
@SpringBootTest(classes = ResumeClaimRollbackMysqlTest.MysqlConfig.class,
        webEnvironment = SpringBootTest.WebEnvironment.NONE)
@ActiveProfiles("dev")
public class ResumeClaimRollbackMysqlTest {

    @Resource
    private UserInputRequestAdapter userInputRepository;

    @Resource
    private DesktopControlAdapter desktopRepository;

    @Resource
    private JdbcTemplate jdbcTemplate;

    @Resource
    private Environment environment;

    private String userInputRequestId;
    private String desktopControlId;

    @Before
    public void requireTemporarySchema() {
        String url = environment.getRequiredProperty("spring.datasource.mysql.url");
        TestSchemaGuard.assertTemporarySchema(url);
        String expectedDatabase = TestSchemaGuard.extractDatabaseName(url);
        String actualDatabase = jdbcTemplate.queryForObject("SELECT DATABASE()", String.class);
        Assert.assertEquals("测试连接必须指向临时 schema", expectedDatabase, actualDatabase);
    }

    @After
    public void cleanup() {
        if (userInputRequestId != null) {
            jdbcTemplate.update("DELETE FROM run_user_input_request WHERE request_id = ?", userInputRequestId);
        }
        if (desktopControlId != null) {
            jdbcTemplate.update("DELETE FROM ai_agent_desktop_control WHERE control_id = ?", desktopControlId);
        }
    }

    @Test
    public void userInputReleaseClearsOnlyMatchingResumeRunAndKeepsAnswered() {
        String suffix = UUID.randomUUID().toString().replace("-", "");
        userInputRequestId = "ui_w8_" + suffix;
        UserInputRequestRecord record = new UserInputRequestRecord();
        record.setRequestId(userInputRequestId);
        record.setRunId("run-w8-source-" + suffix);
        record.setSessionId("session-w8-" + suffix);
        record.setUserId("user-w8");
        record.setToolCallId("call-w8-" + suffix);
        record.setKind("QUESTION");
        record.setQuestion("W8 rollback verify");
        record.setAllowFreeText(true);
        record.setStatus(UserInputRequestStatuses.ANSWERED);
        record.setResumeRequestId("resume_w8_" + suffix);
        record.setCreatedAt(Instant.now());
        record.setAnsweredAt(Instant.now());
        userInputRepository.insert(record);

        Assert.assertTrue(userInputRepository.casClaimResume(userInputRequestId, "run-w8-resume"));
        UserInputRequestRecord claimed = userInputRepository.findByRequestId(userInputRequestId).orElseThrow();
        Assert.assertEquals("run-w8-resume", claimed.getResumeRunId());
        Assert.assertEquals(UserInputRequestStatuses.ANSWERED, claimed.getStatus());

        Assert.assertFalse(userInputRepository.casReleaseResumeClaim(userInputRequestId, "run-w8-other"));
        Assert.assertEquals("run-w8-resume",
                userInputRepository.findByRequestId(userInputRequestId).orElseThrow().getResumeRunId());

        Assert.assertTrue(userInputRepository.casReleaseResumeClaim(userInputRequestId, "run-w8-resume"));
        UserInputRequestRecord released = userInputRepository.findByRequestId(userInputRequestId).orElseThrow();
        Assert.assertNull(released.getResumeRunId());
        Assert.assertEquals(UserInputRequestStatuses.ANSWERED, released.getStatus());
        Assert.assertFalse(userInputRepository.casReleaseResumeClaim(userInputRequestId, "run-w8-resume"));
    }

    @Test
    public void desktopRollbackOnlyChangesResumingToResumePending() {
        String suffix = UUID.randomUUID().toString().replace("-", "");
        desktopControlId = "dc_w8_" + suffix;
        DesktopControlRecord record = new DesktopControlRecord();
        record.setControlId(desktopControlId);
        record.setSessionId("session-w8-" + suffix);
        record.setUserId("user-w8");
        record.setOwnerKey("owner-w8");
        record.setSourceRunId("run-w8-source-" + suffix);
        record.setSourceRequestId("request-w8-" + suffix);
        record.setToolCallId("call-w8-" + suffix);
        record.setReason("W8 rollback verify");
        record.setStreamUrl("http://127.0.0.1/stream");
        record.setHoldUntil(System.currentTimeMillis() / 1000d + 600);
        record.setStatus(DesktopControlStatuses.RESUME_PENDING);
        record.setResumeRequestId("resume_w8_dc_" + suffix);
        record.setResumeRunId("run-w8-desktop");
        record.setAgentId("react");
        record.setMaxStep(10);
        desktopRepository.insert(record);

        Assert.assertTrue(desktopRepository.casClaimResume(record.getResumeRequestId()));
        Assert.assertEquals(DesktopControlStatuses.RESUMING,
                desktopRepository.findByControlId(desktopControlId).orElseThrow().getStatus());

        Assert.assertFalse(desktopRepository.casRollbackResumeClaim("dc_w8_missing"));
        Assert.assertTrue(desktopRepository.casRollbackResumeClaim(desktopControlId));
        DesktopControlRecord rolledBack = desktopRepository.findByControlId(desktopControlId).orElseThrow();
        Assert.assertEquals(DesktopControlStatuses.RESUME_PENDING, rolledBack.getStatus());
        Assert.assertEquals(record.getResumeRequestId(), rolledBack.getResumeRequestId());
        Assert.assertEquals("run-w8-desktop", rolledBack.getResumeRunId());

        // 非 RESUMING 状态不能被回滚语句误改。
        Assert.assertFalse(desktopRepository.casRollbackResumeClaim(desktopControlId));
        Assert.assertEquals(DesktopControlStatuses.RESUME_PENDING,
                desktopRepository.findByControlId(desktopControlId).orElseThrow().getStatus());
    }

    @Configuration
    @MapperScan(basePackages = "com.flocier.infrastructure.dao", sqlSessionFactoryRef = "w8SqlSessionFactory")
    static class MysqlConfig {

        @Bean
        DataSource w8DataSource(Environment environment) {
            return DataSourceBuilder.create()
                    .driverClassName(environment.getRequiredProperty("spring.datasource.mysql.driver-class-name"))
                    .url(environment.getRequiredProperty("spring.datasource.mysql.url"))
                    .username(environment.getRequiredProperty("spring.datasource.mysql.username"))
                    .password(environment.getRequiredProperty("spring.datasource.mysql.password"))
                    .build();
        }

        @Bean
        SqlSessionFactory w8SqlSessionFactory(DataSource w8DataSource) throws Exception {
            SqlSessionFactoryBean factoryBean = new SqlSessionFactoryBean();
            factoryBean.setDataSource(w8DataSource);
            factoryBean.setMapperLocations(new PathMatchingResourcePatternResolver()
                    .getResources("classpath:mybatis/mapper/*_mapper.xml"));
            return factoryBean.getObject();
        }

        @Bean
        JdbcTemplate w8JdbcTemplate(DataSource w8DataSource) {
            return new JdbcTemplate(w8DataSource);
        }

        @Bean
        UserInputRequestAdapter userInputRequestAdapter(IUserInputRequestDao dao) {
            return new UserInputRequestAdapter(dao);
        }

        @Bean
        DesktopControlAdapter desktopControlAdapter(IDesktopControlDao dao) {
            return new DesktopControlAdapter(dao);
        }
    }
}
