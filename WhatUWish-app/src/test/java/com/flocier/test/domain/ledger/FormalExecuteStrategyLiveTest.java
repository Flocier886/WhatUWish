package com.flocier.test.domain.ledger;

import com.flocier.application.agent.execute.AgentExecuteCommand;
import com.flocier.application.agent.execute.IExecuteStrategy;
import com.flocier.application.agent.stream.AgentSessionStream;
import com.flocier.domain.agent.ledger.model.entity.LedgerRunQueryEntity;
import com.flocier.domain.agent.ledger.model.entity.LedgerRunView;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerQueryService;
import com.flocier.test.support.TemporarySchemaContextInitializer;
import com.flocier.test.support.TestSchemaGuard;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.env.Environment;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit4.SpringRunner;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;

@RunWith(SpringRunner.class)
@ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("dev")
public class FormalExecuteStrategyLiveTest {

    @Autowired
    @Qualifier("reactAgentExecuteStrategy")
    private IExecuteStrategy reactExecuteStrategy;

    @Autowired
    private LedgerQueryService ledgerQueryService;

    @Autowired
    private Environment environment;

    /** 本测试通过正式执行入口写 ledger；写库前先证明目标是临时 schema。 */
    @Before
    public void requireTemporarySchema() {
        TestSchemaGuard.assertTemporarySchema(
                environment.getRequiredProperty("spring.datasource.mysql.url"));
    }

    @Test
    public void shouldRunReactFormalEntryAndRecordUnifiedLedger() throws Exception {
        String sessionId = "react-formal-live-" + UUID.randomUUID();
        CapturingStream stream = new CapturingStream();

        reactExecuteStrategy.execute(AgentExecuteCommand.builder()
                .aiAgentId("react-live")
                .sessionId(sessionId)
                .message("Use a tool if needed, then provide one short final answer in Chinese about good weather today.")
                .maxStep(3)
                .build(), stream);

        RunLedgerEntity run = latestRun(sessionId);
        assertFormalRun(sessionId, run, "react");

        LedgerRunView runView = ledgerQueryService.queryRunView(run.getRunId()).orElse(null);
        Assert.assertNotNull(runView);
        Assert.assertNotNull(runView.getRun());
        Assert.assertFalse(runView.getLlmInvocations().isEmpty());
        Assert.assertFalse(runView.getArtifacts().isEmpty());
        Assert.assertTrue(stream.hasEventType("message"));
    }

    @Test
    public void shouldCreateDifferentRunIdsForTwoRequestsInSameSession() throws Exception {
        String sessionId = "react-formal-repeat-" + UUID.randomUUID();

        reactExecuteStrategy.execute(AgentExecuteCommand.builder()
                .aiAgentId("react-live")
                .sessionId(sessionId)
                .message("""
                        先用 workspace_write 将正文 MEMORY_LIVE_MARKER_20260723_21_20 写入
                        outputs/memory-live-check-01.txt，再调用 workspace_register 登记该文件；
                        完成后简短说明文件已保存。
                        """)
                .maxStep(2)
                .build(), new CapturingStream());

        reactExecuteStrategy.execute(AgentExecuteCommand.builder()
                .aiAgentId("react-live")
                .sessionId(sessionId)
                .message("""
                        基于同一会话上一轮的执行历史，找到上一轮写入的 outputs/memory-live-check-01.txt。
                        读取并返回其中的唯一标记内容。
                        不要重新创建文件；读取用 workspace_read。
                        """)
                .maxStep(2)
                .build(), new CapturingStream());

        List<RunLedgerEntity> runs = ledgerQueryService.queryRuns(LedgerRunQueryEntity.builder()
                .sessionId(sessionId)
                .limit(10)
                .build());

        Assert.assertTrue(runs.size() >= 2);
        HashSet<String> runIds = new HashSet<>();
        HashSet<String> requestIds = new HashSet<>();
        for (RunLedgerEntity run : runs) {
            runIds.add(run.getRunId());
            requestIds.add(run.getRequestId());
            Assert.assertEquals(sessionId, run.getSessionId());
        }
        Assert.assertTrue(runIds.size() >= 2);
        Assert.assertTrue(requestIds.size() >= 2);
        Assert.assertFalse(runIds.contains(sessionId));
    }

    private RunLedgerEntity latestRun(String sessionId) {
        List<RunLedgerEntity> runs = ledgerQueryService.queryRuns(LedgerRunQueryEntity.builder()
                .sessionId(sessionId)
                .limit(10)
                .build());
        Assert.assertFalse(runs.isEmpty());
        return runs.get(runs.size() - 1);
    }

    private void assertFormalRun(String sessionId, RunLedgerEntity run, String triggerSource) {
        Assert.assertNotNull(run);
        Assert.assertEquals(sessionId, run.getSessionId());
        Assert.assertNotNull(run.getRunId());
        Assert.assertNotNull(run.getRequestId());
        Assert.assertNotNull(run.getTraceId());
        Assert.assertFalse(run.getRunId().isBlank());
        Assert.assertFalse(run.getRequestId().isBlank());
        Assert.assertFalse(run.getTraceId().isBlank());
        Assert.assertFalse(sessionId.equals(run.getRunId()));
        Assert.assertFalse(sessionId.equals(run.getRequestId()));
        Assert.assertEquals(triggerSource, run.getTriggerSource());
        Assert.assertTrue("COMPLETED".equalsIgnoreCase(run.getStatus()) || "RUNNING".equalsIgnoreCase(run.getStatus()));
    }

    private static class CapturingStream implements AgentSessionStream {
        private final List<String> eventTypes = new ArrayList<>();
        private final List<Object> payloads = new ArrayList<>();

        @Override
        public void send(String eventType, Object payload) {
            eventTypes.add(eventType);
            payloads.add(payload);
        }

        @Override
        public void complete() {
        }

        @Override
        public void error(String message, Throwable throwable) {
            throw new RuntimeException(message, throwable);
        }

        private boolean hasEventType(String eventType) {
            return eventTypes.stream().anyMatch(eventType::equals);
        }
    }
}
