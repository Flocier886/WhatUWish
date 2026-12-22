package com.flocier.test.application.execute;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.flocier.application.agent.execute.AgentExecuteCommand;
import com.flocier.application.agent.execute.cancel.RunCancellationRegistry;
import com.flocier.application.agent.execute.react.ReactAgentExecuteStrategy;
import com.flocier.application.agent.stream.AgentSessionStream;
import com.flocier.domain.agent.execute.react.ReactAgentWorkflowExecuteStrategy;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.inject.RunInjectRegistry;
import com.flocier.domain.agent.runtime.config.ReactorConfig;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.mockito.Mockito;
import org.slf4j.LoggerFactory;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.stream.Collectors;

/** T-57 P1-3：成功日志只记录 resultLength，不输出 resultPreview 正文。 */
public class ReactAgentExecuteStrategyLogRedactionTest {

    private static final String SENSITIVE_RESULT = "SENSITIVE_FINAL_ANSWER_31d7";

    private Logger strategyLogger;
    private ListAppender<ILoggingEvent> appender;
    private Level previousLevel;

    @Before
    public void attachAppender() {
        strategyLogger = (Logger) LoggerFactory.getLogger(ReactAgentExecuteStrategy.class);
        appender = new ListAppender<>();
        appender.start();
        previousLevel = strategyLogger.getLevel();
        strategyLogger.setLevel(Level.INFO);
        strategyLogger.addAppender(appender);
    }

    @After
    public void detachAppender() {
        strategyLogger.detachAppender(appender);
        strategyLogger.setLevel(previousLevel);
        appender.stop();
    }

    @Test
    public void shouldLogResultLengthNotFinalAnswerBody() throws Exception {
        ReactAgentExecuteStrategy strategy = new ReactAgentExecuteStrategy();
        ReactAgentWorkflowExecuteStrategy workflow = Mockito.mock(ReactAgentWorkflowExecuteStrategy.class);
        Mockito.doAnswer(invocation -> {
            AgentContext context = invocation.getArgument(1);
            context.setResult(SENSITIVE_RESULT);
            return null;
        }).when(workflow).execute(Mockito.any(), Mockito.any());
        ReflectionTestUtils.setField(strategy, "reactAgentWorkflowExecuteStrategy", workflow);
        ReflectionTestUtils.setField(strategy, "runtimeEventPublisher", Mockito.mock(RuntimeEventPublisher.class));
        ReflectionTestUtils.setField(strategy, "runCancellationRegistry", new RunCancellationRegistry());
        ReflectionTestUtils.setField(strategy, "runLedgerRepository", Mockito.mock(IRunLedgerRepository.class));
        ReflectionTestUtils.setField(strategy, "runInjectRegistry", new RunInjectRegistry());
        ReactorConfig reactorConfig = new ReactorConfig();
        ReflectionTestUtils.setField(reactorConfig, "reactMaxSteps", 400);
        ReflectionTestUtils.setField(strategy, "reactorConfig", reactorConfig);

        strategy.execute(AgentExecuteCommand.builder()
                .aiAgentId("agent-log")
                .sessionId("session-log")
                .userId("user-log")
                .requestId("request-log")
                .runId("run-log")
                .message("hi")
                .maxStep(2)
                .build(), Mockito.mock(AgentSessionStream.class));

        String messages = appender.list.stream()
                .map(ILoggingEvent::getFormattedMessage)
                .collect(Collectors.joining("\n"));
        Assert.assertFalse("日志不得包含最终回答正文", messages.contains(SENSITIVE_RESULT));
        Assert.assertTrue("应记录结果长度", messages.contains("resultLength=" + SENSITIVE_RESULT.length()));
    }
}
