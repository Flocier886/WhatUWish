package com.flocier.test.domain.tool;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.python.PythonToolClient;
import com.flocier.domain.agent.runtime.agent.tool.python.PythonToolResponseEntity;
import com.flocier.domain.agent.runtime.workspace.MaterialFileAccessResolver;
import com.sun.net.httpserver.HttpServer;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.slf4j.LoggerFactory;
import org.springframework.test.util.ReflectionTestUtils;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.stream.Collectors;

/** T-51 返工：Python 非 2xx 响应体只进内部 metadata，不写日志。 */
public class PythonToolClientLogRedactionTest {

    private static final String SENSITIVE_BODY = "SENSITIVE_PYTHON_BODY_5c8d";

    private Logger clientLogger;
    private ListAppender<ILoggingEvent> appender;
    private Level previousLevel;

    @Before
    public void attachAppender() {
        clientLogger = (Logger) LoggerFactory.getLogger(PythonToolClient.class);
        appender = new ListAppender<>();
        appender.start();
        previousLevel = clientLogger.getLevel();
        clientLogger.setLevel(Level.INFO);
        clientLogger.addAppender(appender);
    }

    @After
    public void detachAppender() {
        clientLogger.detachAppender(appender);
        clientLogger.setLevel(previousLevel);
        appender.stop();
    }

    @Test
    public void shouldLogBodyLengthNotResponseBodyOnNon2xx() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/v1/tools/execute", exchange -> {
            byte[] body = SENSITIVE_BODY.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(500, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
        try {
            PythonToolClient client = new PythonToolClient();
            PythonToolResponseEntity response = client.execute(
                    "http://127.0.0.1:" + server.getAddress().getPort(),
                    "/api/v1/tools/execute",
                    "log_test_tool",
                    ToolInvokeRequest.builder()
                            .toolName("log_test_tool")
                            .toolCallId("call-python-log")
                            .arguments(Map.of("path", "sensitive-input"))
                            .requestId("request-python-log")
                            .sessionId("session-python-log")
                            .step(1)
                            .build(),
                    AgentContext.builder().requestId("request-python-log").build());

            Assert.assertFalse(response.isSuccess());
            Assert.assertEquals("python_tool_http_error", response.getErrorCode());
            Assert.assertEquals(SENSITIVE_BODY, response.getMetadata().get("responseBody"));

            String messages = appender.list.stream()
                    .map(ILoggingEvent::getFormattedMessage)
                    .collect(Collectors.joining("\n"));
            Assert.assertFalse("日志不得包含 Python 响应体", messages.contains(SENSITIVE_BODY));
            Assert.assertTrue("应记录响应体长度", messages.contains("bodyLength="));
        } finally {
            server.stop(0);
        }
    }

    @Test
    public void shouldNotLogMaterialFailureBodyOrExceptionMessage() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/v1/material/execute", exchange -> {
            byte[] body = ("{\"broken\":" + SENSITIVE_BODY).getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
        try {
            PythonToolClient client = new PythonToolClient();
            ReflectionTestUtils.setField(client, "materialBridgeToken", "test-bridge-token");
            PythonToolResponseEntity response = client.executeMaterial(
                    "http://127.0.0.1:" + server.getAddress().getPort(),
                    "pdf_reader",
                    ToolInvokeRequest.builder()
                            .toolName("pdf_reader")
                            .toolCallId("call-material-log")
                            .arguments(Map.of("file_path", "SENSITIVE_INPUT_PATH"))
                            .requestId("request-material-log")
                            .sessionId("session-material-log")
                            .step(1)
                            .build(),
                    AgentContext.builder().requestId("request-material-log").build(),
                    new MaterialFileAccessResolver.Prepared(
                            Map.of("file_path", "SENSITIVE_INPUT_PATH"), java.util.List.of(), "/tmp/workspace"));

            Assert.assertFalse(response.isSuccess());
            Assert.assertEquals("material_transport_error", response.getErrorCode());
            String messages = appender.list.stream()
                    .map(ILoggingEvent::getFormattedMessage)
                    .collect(Collectors.joining("\n"));
            Assert.assertFalse("日志不得包含材料响应正文", messages.contains(SENSITIVE_BODY));
            Assert.assertFalse("日志不得包含工具参数正文", messages.contains("SENSITIVE_INPUT_PATH"));
            Assert.assertTrue("应记录异常类型", messages.contains("errorType="));
        } finally {
            server.stop(0);
        }
    }
}
