package com.flocier.test.domain.userinput;

import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestStatuses;
import com.flocier.infrastructure.adapter.repository.mysql.UserInputRequestAdapter;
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
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * questions_json / answers_json 的真实 MySQL 读写验证。
 *
 * <p>只允许在临时 schema 上运行：测试启动前由 {@link TestSchemaGuard} 校验 JDBC URL，
 * 并在同一连接上确认 {@code SELECT DATABASE()} 与 URL 数据库名一致。
 * 运行前需在临时 schema 执行 docs/sql/hitl-user-input-multi.sql。</p>
 */
@RunWith(SpringRunner.class)
@ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)
@SpringBootTest(classes = UserInputMultiMysqlTest.MysqlConfig.class,
        webEnvironment = SpringBootTest.WebEnvironment.NONE)
@ActiveProfiles("dev")
public class UserInputMultiMysqlTest {

    private static final String QUESTIONS_JSON =
            "[{\"id\":\"q1\",\"header\":\"范围\",\"question\":\"覆盖哪些来源？\","
                    + "\"options\":[{\"id\":\"official\",\"label\":\"仅官方文档\"}],"
                    + "\"multiSelect\":false,\"allowOther\":false},"
                    + "{\"id\":\"q2\",\"question\":\"统计近多久？\",\"options\":[],"
                    + "\"multiSelect\":false,\"allowOther\":true},"
                    + "{\"id\":\"q3\",\"question\":\"要哪些格式？\","
                    + "\"options\":[{\"id\":\"md\",\"label\":\"Markdown\"},"
                    + "{\"id\":\"html\",\"label\":\"HTML\"}],"
                    + "\"multiSelect\":true,\"allowOther\":true}]";
    private static final String ANSWERS_JSON =
            "[{\"questionId\":\"q1\",\"optionIds\":[\"official\"]},"
                    + "{\"questionId\":\"q2\",\"text\":\"近 30 天\"},"
                    + "{\"questionId\":\"q3\",\"optionIds\":[\"md\",\"html\"],\"text\":\"都可\"}]";

    @Resource
    private UserInputRequestAdapter userInputRepository;

    @Resource
    private JdbcTemplate jdbcTemplate;

    @Resource
    private Environment environment;

    private final List<String> requestIds = new ArrayList<>();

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
        for (String requestId : requestIds) {
            jdbcTemplate.update("DELETE FROM run_user_input_request WHERE request_id = ?", requestId);
        }
    }

    @Test
    public void questionsAndAnswersJsonRoundTripWithLegacyFirstSummary() {
        UserInputRequestRecord record = pending();
        record.setAnswersJson(ANSWERS_JSON);
        userInputRepository.insert(record);

        UserInputRequestRecord stored = userInputRepository.findByRequestId(record.getRequestId()).orElseThrow();

        Assert.assertEquals(QUESTIONS_JSON, stored.getQuestionsJson());
        Assert.assertEquals(ANSWERS_JSON, stored.getAnswersJson());
        Assert.assertEquals("覆盖哪些来源？", stored.getQuestion());
        Assert.assertEquals("[{\"id\":\"official\",\"label\":\"仅官方文档\"}]", stored.getOptionsJson());
        Assert.assertEquals(Boolean.FALSE, stored.getAllowFreeText());
    }

    @Test
    public void casAnswerPendingWritesAnswersJsonAndLegacyProjection() {
        UserInputRequestRecord record = pending();
        userInputRepository.insert(record);

        Assert.assertTrue(userInputRepository.casAnswerPending(record.getRequestId(),
                "official", "近 30 天", ANSWERS_JSON, "resume_w2_" + suffix(), Instant.now()));

        UserInputRequestRecord stored = userInputRepository.findByRequestId(record.getRequestId()).orElseThrow();
        Assert.assertEquals(UserInputRequestStatuses.ANSWERED, stored.getStatus());
        Assert.assertEquals(ANSWERS_JSON, stored.getAnswersJson());
        Assert.assertEquals("official", stored.getAnswerOptionId());
        Assert.assertEquals("近 30 天", stored.getAnswerText());
        Assert.assertNotNull(stored.getResumeRequestId());
    }

    @Test
    public void legacyRecordCanLeaveNewColumnsNull() {
        UserInputRequestRecord record = pending();
        record.setQuestionsJson(null);
        userInputRepository.insert(record);

        UserInputRequestRecord stored = userInputRepository.findByRequestId(record.getRequestId()).orElseThrow();
        Assert.assertNull(stored.getQuestionsJson());
        Assert.assertNull(stored.getAnswersJson());
        Assert.assertEquals("覆盖哪些来源？", stored.getQuestion());
    }

    private UserInputRequestRecord pending() {
        String suffix = suffix();
        UserInputRequestRecord record = new UserInputRequestRecord();
        record.setRequestId("ui_w2_" + suffix);
        record.setRunId("run-w2-" + suffix);
        record.setSessionId("session-w2-" + suffix);
        record.setUserId("user-w2");
        record.setToolCallId("call-w2-" + suffix);
        record.setKind("QUESTION");
        record.setQuestion("覆盖哪些来源？");
        record.setOptionsJson("[{\"id\":\"official\",\"label\":\"仅官方文档\"}]");
        record.setQuestionsJson(QUESTIONS_JSON);
        record.setAllowFreeText(false);
        record.setStatus(UserInputRequestStatuses.PENDING);
        record.setCreatedAt(Instant.now());
        requestIds.add(record.getRequestId());
        return record;
    }

    private String suffix() {
        return UUID.randomUUID().toString().replace("-", "");
    }

    @Configuration
    @MapperScan(basePackages = "com.flocier.infrastructure.dao", sqlSessionFactoryRef = "w2SqlSessionFactory")
    static class MysqlConfig {

        @Bean
        DataSource w2DataSource(Environment environment) {
            return DataSourceBuilder.create()
                    .driverClassName(environment.getRequiredProperty("spring.datasource.mysql.driver-class-name"))
                    .url(environment.getRequiredProperty("spring.datasource.mysql.url"))
                    .username(environment.getRequiredProperty("spring.datasource.mysql.username"))
                    .password(environment.getRequiredProperty("spring.datasource.mysql.password"))
                    .build();
        }

        @Bean
        SqlSessionFactory w2SqlSessionFactory(DataSource w2DataSource) throws Exception {
            SqlSessionFactoryBean factoryBean = new SqlSessionFactoryBean();
            factoryBean.setDataSource(w2DataSource);
            factoryBean.setMapperLocations(new PathMatchingResourcePatternResolver()
                    .getResources("classpath:mybatis/mapper/*_mapper.xml"));
            return factoryBean.getObject();
        }

        @Bean
        JdbcTemplate w2JdbcTemplate(DataSource w2DataSource) {
            return new JdbcTemplate(w2DataSource);
        }

        @Bean
        UserInputRequestAdapter userInputRequestAdapter(IUserInputRequestDao dao) {
            return new UserInputRequestAdapter(dao);
        }
    }
}
