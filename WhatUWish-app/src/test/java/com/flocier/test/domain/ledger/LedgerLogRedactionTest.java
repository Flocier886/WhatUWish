package com.flocier.test.domain.ledger;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.flocier.domain.agent.ledger.model.entity.LlmInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerFactService;
import com.flocier.domain.agent.ledger.service.LedgerQueryService;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeLedgerRecorder;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeRegistry;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskRequest;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskResponse;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.mockito.Mockito;
import org.slf4j.LoggerFactory;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/** T-57 P1-3：ledger/artifact 失败日志只记录 errorType，不输出异常 message 或堆栈。 */
public class LedgerLogRedactionTest {

    private static final String SENSITIVE_FAILURE = "SENSITIVE_LEDGER_BODY_6d1a";

    private ListAppender<ILoggingEvent> appender;
    private Logger factLogger;
    private Logger artifactLogger;
    private Level factLevel;
    private Level artifactLevel;

    @Before
    public void attachAppenders() {
        appender = new ListAppender<>();
        appender.start();
        factLogger = (Logger) LoggerFactory.getLogger(LedgerFactService.class);
        artifactLogger = (Logger) LoggerFactory.getLogger(ArtifactRuntimeLedgerRecorder.class);
        factLevel = factLogger.getLevel();
        artifactLevel = artifactLogger.getLevel();
        factLogger.setLevel(Level.INFO);
        artifactLogger.setLevel(Level.INFO);
        factLogger.addAppender(appender);
        artifactLogger.addAppender(appender);
    }

    @After
    public void detachAppenders() {
        factLogger.detachAppender(appender);
        artifactLogger.detachAppender(appender);
        factLogger.setLevel(factLevel);
        artifactLogger.setLevel(artifactLevel);
        appender.stop();
    }

    @Test
    public void shouldLogLedgerEventPublishFailureTypeNotMessage() {
        LedgerRecordingService recording = Mockito.mock(LedgerRecordingService.class);
        Mockito.when(recording.recordToolAsk(Mockito.any(), Mockito.any()))
                .thenReturn(LlmInvocationLedgerEntity.builder()
                        .llmInvocationId("llm-log")
                        .runId("run-log")
                        .sessionId("session-log")
                        .requestId("request-log")
                        .finishedAt(Instant.now())
                        .inputTokens(12)
                        .outputTokens(4)
                        .ext(Map.of("agentId", "agent-log"))
                        .build());
        LedgerFactService service = new LedgerFactService(
                recording,
                Mockito.mock(LedgerQueryService.class),
                new RuntimeEventMapper(),
                draft -> {
                    throw new IllegalStateException(SENSITIVE_FAILURE);
                });

        // 只有携带 token 用量的调用才会投影 CONTEXT_USAGE；空用量不发布事件，也就测不到发布失败日志。
        service.recordToolAsk(ToolAskRequest.builder().build(), ToolAskResponse.builder().build());

        String messages = messages();
        Assert.assertFalse("日志不得包含异常 message", messages.contains(SENSITIVE_FAILURE));
        Assert.assertTrue("应记录异常类型", messages.contains("errorType=IllegalStateException"));
    }

    @Test
    public void shouldLogArtifactRecordFailureTypeNotMessage() {
        ArtifactRuntimeRegistry registry = Mockito.mock(ArtifactRuntimeRegistry.class);
        Mockito.when(registry.findByToolCallId(Mockito.any())).thenThrow(new IllegalStateException(SENSITIVE_FAILURE));
        AgentContext context = Mockito.mock(AgentContext.class);
        Mockito.when(context.requireArtifactRuntimeRegistry()).thenReturn(registry);
        ArtifactRuntimeLedgerRecorder recorder = new ArtifactRuntimeLedgerRecorder(
                Mockito.mock(LedgerRecordingService.class), new RuntimeEventMapper(),
                draft -> {
                    throw new IllegalStateException(SENSITIVE_FAILURE);
                });

        ToolInvocationLedgerEntity invocation = ToolInvocationLedgerEntity.builder()
                .toolInvocationId("tool-invocation-log")
                .toolCallId("tool-call-log")
                .toolName("tool_log")
                .runId("run-log")
                .sessionId("session-log")
                .requestId("request-log")
                .build();
        ToolExecutionResult result = ToolExecutionResult.builder()
                .toolName("tool_log")
                .success(true)
                .status("success")
                .ledgerFacts(List.of())
                .artifactRefs(List.of())
                .build();

        recorder.recordToolArtifacts(context, ToolInvokeRequest.builder()
                .toolName("tool_log")
                .toolCallId("tool-call-log")
                .arguments(Map.of())
                .build(), result, invocation);

        String messages = messages();
        Assert.assertFalse("日志不得包含异常 message", messages.contains(SENSITIVE_FAILURE));
        Assert.assertTrue("应记录异常类型", messages.contains("errorType=IllegalStateException"));
    }

    private String messages() {
        return appender.list.stream()
                .map(ILoggingEvent::getFormattedMessage)
                .collect(Collectors.joining("\n"));
    }
}
