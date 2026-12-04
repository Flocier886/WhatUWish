package com.flocier.test.domain.tool;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.DefaultToolRunner;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.slf4j.LoggerFactory;

import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/** T-51 返工：工具执行主链路日志只记录元数据，不输出参数/observation/异常正文。 */
public class DefaultToolRunnerLogRedactionTest {

    private static final String SENSITIVE_ARGUMENT = "SENSITIVE_ARGUMENT_7a1b";
    private static final String SENSITIVE_OBSERVATION = "SENSITIVE_OBSERVATION_9f3c";
    private static final String SENSITIVE_EXCEPTION = "SENSITIVE_EXCEPTION_4d2e";

    private Logger runnerLogger;
    private ListAppender<ILoggingEvent> appender;
    private Level previousLevel;

    @Before
    public void attachAppender() {
        runnerLogger = (Logger) LoggerFactory.getLogger(DefaultToolRunner.class);
        appender = new ListAppender<>();
        appender.start();
        previousLevel = runnerLogger.getLevel();
        runnerLogger.setLevel(Level.INFO);
        runnerLogger.addAppender(appender);
    }

    @After
    public void detachAppender() {
        runnerLogger.detachAppender(appender);
        runnerLogger.setLevel(previousLevel);
        appender.stop();
    }

    @Test
    public void shouldNotLogToolArgumentsObservationOrExceptionMessage() {
        DefaultToolRunner runner = new DefaultToolRunner();
        ToolCollection tools = new ToolCollection(List.of(successTool(), failingTool()));
        AgentContext context = AgentContext.builder()
                .requestId("request-log-redaction")
                .sessionId("session-log-redaction")
                .query("日志脱敏")
                .task("日志脱敏")
                .maxStep(3)
                .build();
        context.setAttribute("runId", "run-log-redaction");

        runner.run(tools, request("sensitive_success_tool", "call-log-1"), context);
        runner.run(tools, request("sensitive_fail_tool", "call-log-2"), context);

        String messages = appender.list.stream()
                .map(ILoggingEvent::getFormattedMessage)
                .collect(Collectors.joining("\n"));

        Assert.assertFalse("日志不得包含工具参数正文", messages.contains(SENSITIVE_ARGUMENT));
        Assert.assertFalse("日志不得包含 observation 正文", messages.contains(SENSITIVE_OBSERVATION));
        Assert.assertFalse("日志不得包含异常 message 正文", messages.contains(SENSITIVE_EXCEPTION));
        Assert.assertTrue("应记录 observation 长度", messages.contains("observationLength="));
        Assert.assertTrue("应记录异常类型", messages.contains("errorType=IllegalStateException"));
    }

    private ToolInvokeRequest request(String toolName, String toolCallId) {
        return ToolInvokeRequest.builder()
                .toolName(toolName)
                .toolCallId(toolCallId)
                .arguments(Map.of("command", SENSITIVE_ARGUMENT))
                .requestId("request-log-redaction")
                .sessionId("session-log-redaction")
                .step(1)
                .build();
    }

    private BaseTool successTool() {
        return new BaseTool() {
            @Override
            public String name() {
                return "sensitive_success_tool";
            }

            @Override
            public String description() {
                return "returns sensitive observation";
            }

            @Override
            public Object params() {
                return Map.of("command", "string");
            }

            @Override
            public Object execute(Object input, AgentContext context) {
                return ToolResultPayload.success(
                        "tool result " + SENSITIVE_OBSERVATION,
                        "llm observation " + SENSITIVE_OBSERVATION,
                        Map.of("sensitive", SENSITIVE_OBSERVATION));
            }
        };
    }

    private BaseTool failingTool() {
        return new BaseTool() {
            @Override
            public String name() {
                return "sensitive_fail_tool";
            }

            @Override
            public String description() {
                return "throws sensitive exception";
            }

            @Override
            public Object params() {
                return Map.of("command", "string");
            }

            @Override
            public Object execute(Object input, AgentContext context) {
                throw new IllegalStateException(SENSITIVE_EXCEPTION);
            }
        };
    }
}
