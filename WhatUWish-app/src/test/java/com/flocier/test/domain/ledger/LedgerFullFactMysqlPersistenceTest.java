package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.LlmRequest;
import com.flocier.domain.agent.runtime.llm.LlmResponse;
import com.flocier.domain.agent.ledger.model.entity.LedgerRunView;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ILlmInvocationLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IToolInvocationLedgerRepository;
import com.flocier.domain.agent.ledger.service.LedgerQueryService;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.infrastructure.adapter.repository.mysql.ArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.mysql.LlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.mysql.RunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.mysql.SessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.mysql.ToolInvocationLedgerRepository;
import com.flocier.test.support.TemporarySchemaContextInitializer;
import com.flocier.test.support.TestSchemaGuard;
import jakarta.annotation.Resource;
import org.apache.ibatis.session.SqlSessionFactory;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.jdbc.DataSourceBuilder;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.annotation.MapperScan;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit4.SpringRunner;

import javax.sql.DataSource;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@RunWith(SpringRunner.class)
@ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)
@SpringBootTest(classes = LedgerFullFactMysqlPersistenceTest.LedgerMysqlTestConfiguration.class,
        webEnvironment = SpringBootTest.WebEnvironment.NONE)
@ActiveProfiles("dev")
public class LedgerFullFactMysqlPersistenceTest {

    @Resource
    private LedgerRecordingService ledgerRecordingService;

    @Resource
    private LedgerQueryService ledgerQueryService;

    @Resource(name = "ledgerDataSource")
    private DataSource dataSource;

    @Resource
    private Environment environment;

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
    }

    @Test
    public void shouldPersistAndReadBackFullPayloadThroughMysqlMapper() {
        String suffix = UUID.randomUUID().toString();
        String runId = "mysql-full-fact-run-" + suffix;
        String requestId = "mysql-full-fact-request-" + suffix;
        String sessionId = "mysql-full-fact-session-" + suffix;
        String traceId = "mysql-full-fact-trace-" + suffix;
        String llmTail = "MYSQL_LLM_TAIL_" + suffix;
        String toolTail = "MYSQL_TOOL_TAIL_" + suffix;
        AgentContext context = AgentContext.builder()
                .requestId(requestId)
                .sessionId(sessionId)
                .traceId(traceId)
                .currentStep(1)
                .maxStep(400)
                .build();
        context.setAttribute("runId", runId);

        ledgerRecordingService.recordRunStarted(context, "mysql-full-fact-test", "test");
        ledgerRecordingService.recordLlmCall(LlmRequest.builder()
                        .model("mysql-full-fact-model")
                        .messages(List.of(LlmMessage.builder()
                                .role(LlmMessageRole.USER)
                                .content("l".repeat(350) + llmTail)
                                .build()))
                        .attributes(Map.of(
                                "runId", runId,
                                "requestId", requestId,
                                "sessionId", sessionId,
                                "traceId", traceId,
                                "scene", "mysql_test",
                                "step", 1
                        ))
                        .build(),
                LlmResponse.builder()
                        .provider("mysql-test-provider")
                        .model("mysql-full-fact-model")
                        .text("r".repeat(350) + llmTail)
                        .finishReason("stop")
                        .build());
        ledgerRecordingService.recordToolCall(context,
                ToolInvokeRequest.builder()
                        .toolName("mysql_full_fact_tool")
                        .toolCallId("mysql-call-" + suffix)
                        .arguments(Map.of("content", "a".repeat(350) + toolTail))
                        .requestId(requestId)
                        .sessionId(sessionId)
                        .step(1)
                        .build(),
                ToolExecutionResult.builder()
                        .toolName("mysql_full_fact_tool")
                        .toolCallId("mysql-call-" + suffix)
                        .sourceType("test")
                        .success(true)
                        .status("success")
                        .outputText("o".repeat(350) + toolTail)
                        .llmObservation("v".repeat(350) + toolTail)
                        .structuredOutput(Map.of("tail", toolTail))
                        .startedAt(Instant.now())
                        .finishedAt(Instant.now())
                        .durationMs(1L)
                        .build());

        LedgerRunView runView = ledgerQueryService.queryRunView(runId).orElse(null);
        Assert.assertNotNull(runView);
        Assert.assertEquals(400, ((Number) runView.getRun().getExt()
                .get(RunLedgerEntity.EXT_MAX_STEP)).intValue());
        Assert.assertEquals(1, runView.getLlmInvocations().size());
        Assert.assertEquals(1, runView.getToolInvocations().size());
        Assert.assertTrue(runView.getLlmInvocations().get(0).getRequestPayloadJson().contains(llmTail));
        Assert.assertTrue(runView.getLlmInvocations().get(0).getResponsePayloadJson().contains(llmTail));
        Assert.assertTrue(runView.getToolInvocations().get(0).getRequestPayloadJson().contains(toolTail));
        Assert.assertTrue(runView.getToolInvocations().get(0).getResponsePayloadJson().contains(toolTail));
    }

    @Configuration
    @MapperScan(basePackages = "com.flocier.infrastructure.dao", sqlSessionFactoryRef = "ledgerSqlSessionFactory")
    static class LedgerMysqlTestConfiguration {

        @Bean
        DataSource ledgerDataSource(org.springframework.core.env.Environment environment) {
            return DataSourceBuilder.create()
                    .driverClassName(environment.getRequiredProperty("spring.datasource.mysql.driver-class-name"))
                    .url(environment.getRequiredProperty("spring.datasource.mysql.url"))
                    .username(environment.getRequiredProperty("spring.datasource.mysql.username"))
                    .password(environment.getRequiredProperty("spring.datasource.mysql.password"))
                    .build();
        }

        @Bean
        SqlSessionFactory ledgerSqlSessionFactory(DataSource ledgerDataSource) throws Exception {
            SqlSessionFactoryBean factoryBean = new SqlSessionFactoryBean();
            factoryBean.setDataSource(ledgerDataSource);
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

        @Bean
        LlmInvocationLedgerRepository mysqlLlmInvocationLedgerRepository() {
            return new LlmInvocationLedgerRepository();
        }

        @Bean
        ToolInvocationLedgerRepository mysqlToolInvocationLedgerRepository() {
            return new ToolInvocationLedgerRepository();
        }

        @Bean
        ArtifactLedgerRepository mysqlArtifactLedgerRepository() {
            return new ArtifactLedgerRepository();
        }

        @Bean
        LedgerRecordingService ledgerRecordingService(ISessionLedgerRepository sessionLedgerRepository,
                                                      IRunLedgerRepository runLedgerRepository,
                                                      ILlmInvocationLedgerRepository llmInvocationLedgerRepository,
                                                      IToolInvocationLedgerRepository toolInvocationLedgerRepository,
                                                      IArtifactLedgerRepository artifactLedgerRepository) {
            return new LedgerRecordingService(
                    sessionLedgerRepository,
                    runLedgerRepository,
                    llmInvocationLedgerRepository,
                    toolInvocationLedgerRepository,
                    artifactLedgerRepository
            );
        }

        @Bean
        LedgerQueryService ledgerQueryService(ISessionLedgerRepository sessionLedgerRepository,
                                              IRunLedgerRepository runLedgerRepository,
                                              ILlmInvocationLedgerRepository llmInvocationLedgerRepository,
                                              IToolInvocationLedgerRepository toolInvocationLedgerRepository,
                                              IArtifactLedgerRepository artifactLedgerRepository) {
            return new LedgerQueryService(
                    sessionLedgerRepository,
                    runLedgerRepository,
                    llmInvocationLedgerRepository,
                    toolInvocationLedgerRepository,
                    artifactLedgerRepository
            );
        }
    }
}
