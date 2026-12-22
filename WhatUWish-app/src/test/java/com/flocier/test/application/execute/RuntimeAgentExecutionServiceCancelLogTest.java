package com.flocier.test.application.execute;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.flocier.application.agent.catalog.RuntimeAgentCatalog;
import com.flocier.application.agent.catalog.RuntimeAgentDescriptor;
import com.flocier.application.agent.desktopcontrol.DesktopControlApplicationService;
import com.flocier.application.agent.execute.AgentExecuteCommand;
import com.flocier.application.agent.execute.RuntimeAgentExecutionService;
import com.flocier.application.agent.execute.cancel.RunCancellationRegistry;
import com.flocier.application.agent.execute.react.ReactAgentExecuteStrategy;
import com.flocier.domain.agent.runtime.agent.RunCancelledException;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.mockito.Mockito;
import org.slf4j.LoggerFactory;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.stream.Collectors;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * T-20261216-285 C6 CANCEL-LOG：用户主动取消是正常终态，入口不得再打 ERROR；
 * 真实执行异常仍必须保留 ERROR 以便告警。
 */
public class RuntimeAgentExecutionServiceCancelLogTest {

    private static final String AGENT_ID = "react-runtime";
    private static final String SESSION_ID = "session-cancel-log";

    private final RuntimeAgentCatalog catalog = Mockito.mock(RuntimeAgentCatalog.class);
    private final ReactAgentExecuteStrategy strategy = Mockito.mock(ReactAgentExecuteStrategy.class);
    private final DesktopControlApplicationService desktop = Mockito.mock(DesktopControlApplicationService.class);
    private final ThreadPoolExecutor executor = Mockito.mock(ThreadPoolExecutor.class);
    private final RunCancellationRegistry registry = new RunCancellationRegistry();
    private final RuntimeAgentExecutionService service = new RuntimeAgentExecutionService();

    private Logger serviceLogger;
    private ListAppender<ILoggingEvent> appender;
    private Level previousLevel;

    @Before
    public void setUp() {
        when(catalog.requireAvailableAgent(AGENT_ID))
                .thenReturn(new RuntimeAgentDescriptor(AGENT_ID, "ReAct", "runtime", "REACT", true));
        ReflectionTestUtils.setField(service, "runtimeAgentCatalog", catalog);
        ReflectionTestUtils.setField(service, "reactAgentExecuteStrategy", strategy);
        ReflectionTestUtils.setField(service, "desktopControlApplicationService", desktop);
        ReflectionTestUtils.setField(service, "threadPoolExecutor", executor);
        ReflectionTestUtils.setField(service, "runCancellationRegistry", registry);
        doAnswer(invocation -> {
            ((Runnable) invocation.getArgument(0)).run();
            return null;
        }).when(executor).execute(any(Runnable.class));

        serviceLogger = (Logger) LoggerFactory.getLogger(RuntimeAgentExecutionService.class);
        appender = new ListAppender<>();
        appender.start();
        previousLevel = serviceLogger.getLevel();
        serviceLogger.setLevel(Level.INFO);
        serviceLogger.addAppender(appender);
    }

    @After
    public void tearDown() {
        serviceLogger.detachAppender(appender);
        serviceLogger.setLevel(previousLevel);
        appender.stop();
    }

    @Test
    public void userCancellationLogsInfoWithoutErrorAndReleasesGate() throws Exception {
        doThrow(new RunCancelledException()).when(strategy).execute(any(), any());

        service.dispatch(command("run-cancel"));

        List<ILoggingEvent> events = appender.list;
        Assert.assertTrue("取消路径不得产生 ERROR 日志，实际=" + levels(events),
                events.stream().noneMatch(event -> event.getLevel() == Level.ERROR));
        ILoggingEvent cancelled = events.stream()
                .filter(event -> event.getFormattedMessage().contains("runtime agent execute cancelled"))
                .findFirst()
                .orElseThrow(() -> new AssertionError("取消路径应记录 INFO 日志，实际=" + messages(events)));
        Assert.assertEquals(Level.INFO, cancelled.getLevel());
        Assert.assertNull("取消日志不应附带异常堆栈", cancelled.getThrowableProxy());
        Assert.assertFalse("取消后会话门应释放", registry.find("run-cancel").isPresent());
    }

    @Test
    public void realExecutionFailureStillLogsError() throws Exception {
        IllegalStateException boom = new IllegalStateException("boom");
        doThrow(boom).when(strategy).execute(any(), any());

        service.dispatch(command("run-fail"));

        List<ILoggingEvent> events = appender.list;
        ILoggingEvent failed = events.stream()
                .filter(event -> event.getLevel() == Level.ERROR)
                .filter(event -> event.getFormattedMessage().contains("runtime agent execute failed"))
                .findFirst()
                .orElseThrow(() -> new AssertionError("真实失败应保留 ERROR 日志，实际=" + messages(events)));
        Assert.assertNotNull("ERROR 日志应保留异常对象", failed.getThrowableProxy());
        Assert.assertEquals(IllegalStateException.class.getName(), failed.getThrowableProxy().getClassName());
        Assert.assertFalse("失败后取消令牌仍应释放", registry.find("run-fail").isPresent());
    }

    @Test
    public void resumeCancellationLogsInfoWithoutErrorAndStillFinishesDesktopControl() throws Exception {
        doThrow(new RunCancelledException()).when(strategy).execute(any(), any());

        service.dispatchResume(resumeCommand("resume-cancel"));

        List<ILoggingEvent> events = appender.list;
        Assert.assertTrue("续跑取消不得产生 ERROR 日志，实际=" + levels(events),
                events.stream().noneMatch(event -> event.getLevel() == Level.ERROR));
        Assert.assertTrue("续跑取消应记录 INFO 日志，实际=" + messages(events),
                events.stream().anyMatch(event -> event.getLevel() == Level.INFO
                        && event.getFormattedMessage().contains("resume cancelled")));
        verify(desktop).finish("control-1", false);
        Assert.assertFalse("续跑取消后会话门应释放", registry.find("resume-cancel").isPresent());
    }

    private AgentExecuteCommand command(String runId) {
        return AgentExecuteCommand.builder()
                .aiAgentId(AGENT_ID)
                .message("hi")
                .sessionId(SESSION_ID)
                .userId("user-a")
                .requestId("req-" + runId)
                .runId(runId)
                .build();
    }

    private AgentExecuteCommand resumeCommand(String runId) {
        return AgentExecuteCommand.builder()
                .aiAgentId(AGENT_ID)
                .message("hi")
                .sessionId(SESSION_ID)
                .userId("user-a")
                .requestId("req-" + runId)
                .runId(runId)
                .resumeControlId("control-1")
                .build();
    }

    private String levels(List<ILoggingEvent> events) {
        return events.stream().map(event -> event.getLevel().toString()).collect(Collectors.joining(","));
    }

    private String messages(List<ILoggingEvent> events) {
        return events.stream().map(ILoggingEvent::getFormattedMessage).collect(Collectors.joining(" | "));
    }
}
