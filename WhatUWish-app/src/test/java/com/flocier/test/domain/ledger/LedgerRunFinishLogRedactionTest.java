package com.flocier.test.domain.ledger;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.slf4j.LoggerFactory;

import java.util.stream.Collectors;

/** T-20261205-02 P1-1：run 结束日志只记 summary 长度，不输出最终回答正文。 */
public class LedgerRunFinishLogRedactionTest {

    private static final String FINAL_ANSWER_BODY =
            "最终回答正文 SENSITIVE_ANSWER_5f3c：echo t58-load-secret-command && cat C:\\Users\\private\\note.txt";

    private ListAppender<ILoggingEvent> appender;
    private Logger logger;
    private Level previousLevel;

    @Before
    public void attachAppender() {
        appender = new ListAppender<>();
        appender.start();
        logger = (Logger) LoggerFactory.getLogger(LedgerRecordingService.class);
        previousLevel = logger.getLevel();
        logger.setLevel(Level.INFO);
        logger.addAppender(appender);
    }

    @After
    public void detachAppender() {
        logger.detachAppender(appender);
        logger.setLevel(previousLevel);
        appender.stop();
    }

    @Test
    public void shouldLogSummaryLengthNotFinalAnswerBody() {
        LedgerRecordingService service = new LedgerRecordingService(
                new InMemorySessionLedgerRepository(),
                new InMemoryRunLedgerRepository(),
                new InMemoryLlmInvocationLedgerRepository(),
                new InMemoryToolInvocationLedgerRepository(),
                new InMemoryArtifactLedgerRepository());
        AgentContext context = AgentContext.builder()
                .requestId("request-log-redaction")
                .sessionId("session-log-redaction")
                .traceId("trace-log-redaction")
                .build();
        context.setAttribute("runId", "run-log-redaction");
        context.setAttribute("agentId", "react-agent");

        service.recordRunFinished(context, "COMPLETED", FINAL_ANSWER_BODY, null, null);

        String messages = appender.list.stream()
                .map(ILoggingEvent::getFormattedMessage)
                .collect(Collectors.joining("\n"));
        Assert.assertTrue("应记录 summary 长度", messages.contains("summaryLength=" + FINAL_ANSWER_BODY.length()));
        Assert.assertFalse("日志不得包含最终回答正文", messages.contains("SENSITIVE_ANSWER_5f3c"));
        Assert.assertFalse("日志不得包含工具命令", messages.contains("t58-load-secret-command"));
        Assert.assertFalse("日志不得包含内部绝对路径", messages.contains("C:\\Users\\private"));
        Assert.assertFalse("不得再输出 summaryPreview", messages.contains("summaryPreview="));
    }
}
