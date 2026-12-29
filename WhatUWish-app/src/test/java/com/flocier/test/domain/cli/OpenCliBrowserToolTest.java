package com.flocier.test.domain.cli;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.flocier.domain.agent.adapter.port.AgentBrowserSession;
import com.flocier.domain.agent.adapter.port.AgentBrowserSessionPort;
import com.flocier.domain.agent.adapter.port.BrowserRelaySocketPort;
import com.flocier.domain.agent.adapter.port.cli.CliExecutionPort;
import com.flocier.domain.agent.adapter.port.cli.CliInvocation;
import com.flocier.domain.agent.adapter.port.cli.CliResult;
import com.flocier.domain.agent.browser.LocalBrowserOwner;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.cli.OpenCliBrowserTool;
import com.flocier.domain.agent.runtime.workspace.RunWorkspaceService;
import com.flocier.domain.agent.runtime.workspace.WorkspaceArtifactRegistrationService;
import com.flocier.types.agent.config.BrowserRelayProperties;
import com.flocier.types.agent.config.OpenCliProperties;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.mockito.ArgumentCaptor;
import org.slf4j.LoggerFactory;

import java.nio.file.Path;
import java.nio.file.Files;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import static org.junit.Assert.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

public class OpenCliBrowserToolTest {
    @Rule public TemporaryFolder temp = new TemporaryFolder();

    @Test public void bothBrowserEntrypointsDescribeScalableCommandDiscovery() throws Exception {
        for (boolean remote : List.of(false, true)) {
            Fixture f = new Fixture(remote);
            String params = f.tool.params().toString();
            assertTrue(params.contains("[--help] 看站点索引"));
            assertTrue(params.contains("[<site>, <command>, --help, -f, yaml]"));
            assertTrue(params.contains("list 输出全部站点详细说明，可能被截断"));
        }
    }

    @Test public void localBrowserKeepsCliFailureFactsAndRelayIdentity() throws Exception {
        Fixture f = new Fixture(false);
        when(f.relay.isOnline("local-developer")).thenReturn(true);
        when(f.cli.exec(any())).thenReturn(CliResult.builder().ok(false).tool("opencli").exitCode(2)
                .stderr("login required").stdout("").durationMs(12).build());
        ToolResultPayload payload = f.run(List.of("reddit", "search", "java"));
        assertFalse(payload.isSuccess());
        assertTrue(payload.getLlmObservation().contains("login required"));
        assertTrue(payload.getLlmObservation().contains("\"exit_code\":2"));
        ArgumentCaptor<CliInvocation> captured = ArgumentCaptor.forClass(CliInvocation.class);
        verify(f.cli).exec(captured.capture());
        assertEquals("local-developer", captured.getValue().getEnv().get("OPENCLI_RELAY_VISITOR_ID"));
        assertEquals("http://127.0.0.1:8100/internal/browser/rpc", captured.getValue().getEnv().get("OPENCLI_RELAY_URL"));
        assertEquals("relay-secret", captured.getValue().getEnv().get("OPENCLI_RELAY_SECRET"));
        assertEquals(List.of("reddit", "search", "java", "-f", "json"), captured.getValue().getArgs());
        assertFalse(captured.getValue().getArgs().contains("opencli"));
        assertFalse(captured.getValue().getEnv().containsKey("KERNEL_API_KEY"));
        assertTrue(captured.getValue().getUnsetEnv().isEmpty());
    }

    @Test public void loginRequiredExit77KeepsAuthFactAndNeverSucceeds() throws Exception {
        Fixture f = new Fixture(false);
        when(f.relay.isOnline("local-developer")).thenReturn(true);
        when(f.cli.exec(any())).thenReturn(CliResult.builder().ok(false).tool("opencli").exitCode(77)
                .stdout("").stderr("login required: please sign in to the site").durationMs(8).build());

        ToolResultPayload payload = f.run(List.of("browser", "session", "state"));

        assertFalse(payload.isSuccess());
        // OM-05：exit 77 稳定映射 login_required，不再退化成笼统 opencli_execution_failed。
        assertEquals("login_required", payload.getErrorCode());
        assertEquals("需要登录站点后再试", payload.getErrorMessage());
        assertTrue(payload.getLlmObservation().contains("login required"));
        assertTrue(payload.getLlmObservation().contains("\"exit_code\":77"));
        assertFalse(payload.getLlmObservation().contains("\"ok\":true"));
        assertFalse("错误码不泄露内部细节", payload.getErrorCode().contains("exit"));
        assertFalse("错误文案不泄露内部细节", payload.getErrorMessage().contains("77"));
    }

    @Test public void failedCliKeepsExitStdoutStderrDurationAndTimeoutFacts() throws Exception {
        Fixture f = new Fixture(false);
        when(f.relay.isOnline("local-developer")).thenReturn(true);
        when(f.cli.exec(any())).thenReturn(CliResult.builder().ok(false).tool("opencli").exitCode(2)
                .stdout("partial stdout").stderr("boom stderr").durationMs(12).timedOut(true).build());

        ToolResultPayload payload = f.run(List.of("reddit", "search", "java"));

        assertFalse(payload.isSuccess());
        assertTrue(payload.getLlmObservation().contains("\"exit_code\":2"));
        assertTrue(payload.getLlmObservation().contains("partial stdout"));
        assertTrue(payload.getLlmObservation().contains("boom stderr"));
        assertTrue(payload.getLlmObservation().contains("\"duration_ms\":12"));
        assertTrue(payload.getLlmObservation().contains("\"timed_out\":true"));
    }

    @Test public void screenshotRegistrationFailureDoesNotFakeArtifactId() throws Exception {
        Fixture f = new Fixture(false);
        when(f.relay.isOnline("local-developer")).thenReturn(true);
        String image = Base64.getEncoder().encodeToString(new byte[] {(byte) 0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 1});
        when(f.cli.exec(any())).thenReturn(CliResult.builder().ok(true).tool("opencli").exitCode(0)
                .stdout("{\"data\":{\"imageBase64\":\"" + image + "\"}}").durationMs(3).build());
        when(f.workspace.writable(eq(f.context), anyString())).thenAnswer(call -> {
            Path path = f.workspace.root(f.context).resolve(call.getArgument(1, String.class));
            Files.createDirectories(path.getParent());
            return path;
        });
        when(f.artifacts.registerBrowserScreenshot(eq(f.context), any(Path.class), eq("call"), eq("browser")))
                .thenThrow(new IllegalStateException("artifact store unavailable"));

        ToolResultPayload payload = f.run(List.of("browser", "screenshot"));

        assertTrue(payload.getArtifactRefs().isEmpty());
        assertTrue(payload.getLlmObservation().contains("screenshot_error"));
        assertFalse(payload.getLlmObservation().contains("artifactId"));
    }

    @Test public void remoteBrowserDoesNotPersistCdpOrSensitiveOutput() throws Exception {
        Fixture f = new Fixture(true);
        when(f.sessions.isConfigured()).thenReturn(true);
        when(f.sessions.resolveForUser("local-developer")).thenReturn(AgentBrowserSession.builder()
                .cdpWsUrl("wss://secret.example/cdp").reconstructed(true).build());
        when(f.cli.exec(any())).thenReturn(CliResult.builder().ok(true).tool("opencli").exitCode(0)
                .stdout("cookie-value wss://secret.example/cdp").durationMs(2).build());
        ToolResultPayload payload = f.run(List.of("browser", "cookies"));
        assertTrue(payload.isSuccess());
        assertFalse(payload.getToolResult().contains("cookie-value"));
        assertFalse(payload.getLlmObservation().contains("wss://secret.example/cdp"));
        assertTrue(payload.getToolResult().contains("redacted"));
        ArgumentCaptor<CliInvocation> captured = ArgumentCaptor.forClass(CliInvocation.class);
        verify(f.cli).exec(captured.capture());
        assertEquals("wss://secret.example/cdp", captured.getValue().getEnv().get("OPENCLI_CDP_ENDPOINT"));
        assertTrue(captured.getValue().getUnsetEnv().contains("KERNEL_API_KEY"));
    }

    @Test public void offlineBrowserDoesNotExecuteCli() throws Exception {
        Fixture f = new Fixture(false);
        ToolResultPayload payload = f.run(List.of("list"));
        assertEquals("browser_offline", payload.getErrorCode());
        verify(f.cli, never()).exec(any());
    }

    @Test public void screenshotIsRegisteredWithoutPersistingBase64() throws Exception {
        Fixture f = new Fixture(false);
        when(f.relay.isOnline("local-developer")).thenReturn(true);
        String image = Base64.getEncoder().encodeToString(new byte[] {(byte) 0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 1});
        when(f.cli.exec(any())).thenReturn(CliResult.builder().ok(true).tool("opencli").exitCode(0)
                .stdout("{\"data\":{\"tree\":\"page tree\",\"imageBase64\":\"" + image + "\"}}")
                .durationMs(3).build());
        when(f.workspace.writable(eq(f.context), anyString())).thenAnswer(call -> {
            Path path = f.workspace.root(f.context).resolve(call.getArgument(1, String.class));
            Files.createDirectories(path.getParent());
            return path;
        });
        when(f.artifacts.registerBrowserScreenshot(eq(f.context), any(Path.class), eq("call"), eq("browser")))
                .thenReturn(Map.of("artifactId", "image-1", "name", "screenshot.png"));
        ToolResultPayload payload = f.run(List.of("browser", "screenshot"));
        assertEquals(List.of("image-1"), payload.getArtifactRefs());
        assertTrue(payload.getLlmObservation().contains("page tree"));
        assertFalse(payload.getToolResult().contains(image));
    }

    @Test public void browserScreenshotUsesWorkspaceFileReturnedByOpenCli() throws Exception {
        Fixture f = new Fixture(false);
        when(f.relay.isOnline("local-developer")).thenReturn(true);
        when(f.workspace.writable(eq(f.context), anyString())).thenAnswer(call ->
                f.workspace.root(f.context).resolve(call.getArgument(1, String.class)));
        when(f.cli.exec(any())).thenAnswer(call -> {
            CliInvocation invocation = call.getArgument(0);
            String relative = invocation.getArgs().get(invocation.getArgs().size() - 1);
            assertTrue(relative.startsWith("outputs/browser-"));
            assertTrue(relative.endsWith(".png"));
            Files.write(f.workspace.root(f.context).resolve(relative),
                    new byte[] {(byte) 0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 1});
            return CliResult.builder().ok(true).tool("opencli").exitCode(0)
                    .stdout("Screenshot saved to: " + relative).durationMs(3).build();
        });
        when(f.artifacts.registerBrowserScreenshot(eq(f.context), any(Path.class), eq("call"), eq("browser")))
                .thenReturn(Map.of("artifactId", "image-2", "name", "browser.png"));

        ToolResultPayload payload = f.run(List.of("browser", "session", "screenshot"));
        assertEquals(List.of("image-2"), payload.getArtifactRefs());
        assertTrue(payload.getLlmObservation().contains("image-2"));
        assertFalse(payload.getLlmObservation().contains("imageBase64"));
    }

    @Test public void browserScreenshotHelpDoesNotAttemptArtifactRegistration() throws Exception {
        Fixture f = new Fixture(false);
        when(f.relay.isOnline("local-developer")).thenReturn(true);
        when(f.cli.exec(any())).thenReturn(CliResult.builder().ok(true).tool("opencli").exitCode(0)
                .stdout("Usage: opencli browser <session> screenshot [path]").build());
        ToolResultPayload payload = f.run(List.of("browser", "session", "screenshot", "--help"));
        assertTrue(payload.isSuccess());
        assertFalse(payload.getLlmObservation().contains("screenshot_error"));
        verify(f.artifacts, never()).registerBrowserScreenshot(any(), any(), any(), any());
    }

    @Test public void searchArrayDataRemainsAValidCliResult() throws Exception {
        Fixture f = new Fixture(false);
        when(f.relay.isOnline("local-developer")).thenReturn(true);
        when(f.cli.exec(any())).thenReturn(CliResult.builder().ok(true).tool("opencli").exitCode(0)
                .stdout("{\"data\":[{\"title\":\"result\"}]}").durationMs(2).build());
        ToolResultPayload payload = f.run(List.of("reddit", "search", "test"));
        assertTrue(payload.isSuccess());
        assertTrue(payload.getLlmObservation().contains("result"));
    }

    @Test public void stdoutErrorEnvelopeBecomesReadableErrorMessageObservationAndLog() throws Exception {
        Fixture f = new Fixture(false);
        when(f.relay.isOnline("local-developer")).thenReturn(true);
        String stdout = "{\"ok\":false,\"error\":{\"code\":\"COMMAND_EXEC\","
                + "\"message\":\"Pre-navigation to https://www.bilibili.com failed: Navigation rejected\","
                + "\"help\":\"Check the site session and retry\",\"exitCode\":1}}";
        when(f.cli.exec(any())).thenReturn(CliResult.builder().ok(false).tool("opencli").exitCode(1)
                .stdout(stdout).stderr("").durationMs(2000).build());

        Logger logger = (Logger) LoggerFactory.getLogger(OpenCliBrowserTool.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        try {
            ToolResultPayload payload = f.run(List.of("bilibili", "search", "Java 虚拟线程"));

            assertFalse(payload.isSuccess());
            assertEquals("opencli_execution_failed", payload.getErrorCode());
            assertTrue(payload.getErrorMessage(),
                    payload.getErrorMessage().startsWith("OpenCLI 退出码 1：COMMAND_EXEC — "));
            assertTrue(payload.getErrorMessage().contains(
                    "Pre-navigation to https://www.bilibili.com failed: Navigation rejected"));
            assertTrue(payload.getErrorMessage().contains("Check the site session and retry"));
            assertTrue(payload.getLlmObservation(),
                    payload.getLlmObservation().contains("错误：COMMAND_EXEC — Pre-navigation to https://www.bilibili.com failed: Navigation rejected"));
            assertTrue(payload.getLlmObservation().contains("提示：Check the site session and retry"));
            assertFalse(payload.getLlmObservation().contains("对象（"));
            assertTrue(payload.getLlmObservation().contains("\"exit_code\":1"));

            String logs = logs(appender);
            assertTrue(logs, logs.contains("opencli tool failed"));
            assertTrue(logs, logs.contains("tool=browser"));
            assertTrue(logs, logs.contains("exitCode=1"));
            assertTrue(logs, logs.contains("errorCode=opencli_execution_failed"));
            assertTrue(logs, logs.contains("COMMAND_EXEC"));
            assertFalse("日志不得打印命令参数正文", logs.contains("Java 虚拟线程"));
        } finally {
            logger.detachAppender(appender);
            appender.stop();
        }
    }

    @Test public void stderrOnlyFailureUsesLastNoiseFreeLineAndRedactsSensitiveValues() throws Exception {
        Fixture f = new Fixture(false);
        when(f.relay.isOnline("local-developer")).thenReturn(true);
        String stderr = "⚠  Plugin .plugin-a/cmd.js: cli is not defined\n"
                + "Update available: v1.8.8 → v2.0.3\n"
                + "Navigation failed token=TOK123 at https://www.bilibili.com/search?keyword=secret&token=TOK123 cookie=SIDCOOKIE";
        when(f.cli.exec(any())).thenReturn(CliResult.builder().ok(false).tool("opencli").exitCode(1)
                .stdout("").stderr(stderr).durationMs(15).build());

        Logger logger = (Logger) LoggerFactory.getLogger(OpenCliBrowserTool.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        try {
            ToolResultPayload payload = f.run(List.of("bilibili", "search", "java"));

            assertFalse(payload.isSuccess());
            assertEquals("opencli_execution_failed", payload.getErrorCode());
            assertTrue(payload.getErrorMessage(), payload.getErrorMessage().startsWith("OpenCLI 退出码 1："));
            assertTrue(payload.getErrorMessage().contains("Navigation failed"));
            assertFalse(payload.getErrorMessage().contains("TOK123"));
            assertFalse(payload.getErrorMessage().contains("keyword=secret"));
            assertFalse(payload.getErrorMessage().contains("SIDCOOKIE"));
            assertFalse(payload.getLlmObservation().contains("TOK123"));
            assertFalse(payload.getLlmObservation().contains("SIDCOOKIE"));
            assertFalse(payload.getLlmObservation().contains("cmd.js: cli is not defined"));
            String logs = logs(appender);
            assertTrue(logs, logs.contains("tool=browser"));
            assertTrue(logs, logs.contains("exitCode=1"));
            assertTrue(logs, logs.contains("Navigation failed"));
            assertFalse(logs.contains("TOK123"));
            assertFalse(logs.contains("keyword=secret"));
            assertFalse(logs.contains("SIDCOOKIE"));
        } finally {
            logger.detachAppender(appender);
            appender.stop();
        }
    }

    @Test public void stdoutErrorEnvelopeRedactsSecretsAndQueryBeforeMessageObservationAndLog() throws Exception {
        Fixture f = new Fixture(false);
        when(f.relay.isOnline("local-developer")).thenReturn(true);
        String stdout = "{\"ok\":false,\"error\":{\"code\":\"COMMAND_EXEC\","
                + "\"message\":\"failed token=ENV_TOKEN cookie=ENV_COOKIE at https://site.test/a?token=ENV_QUERY\"}}";
        when(f.cli.exec(any())).thenReturn(CliResult.builder().ok(false).tool("opencli").exitCode(1)
                .stdout(stdout).stderr("").durationMs(9).build());

        Logger logger = (Logger) LoggerFactory.getLogger(OpenCliBrowserTool.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        try {
            ToolResultPayload payload = f.run(List.of("bilibili", "search", "java"));

            assertFalse(payload.isSuccess());
            assertEquals("opencli_execution_failed", payload.getErrorCode());
            assertTrue(payload.getErrorMessage(), payload.getErrorMessage().contains("COMMAND_EXEC — failed"));
            assertFalse(payload.getErrorMessage().contains("ENV_TOKEN"));
            assertFalse(payload.getErrorMessage().contains("ENV_COOKIE"));
            assertFalse(payload.getErrorMessage().contains("ENV_QUERY"));
            assertFalse(payload.getLlmObservation().contains("ENV_TOKEN"));
            assertFalse(payload.getLlmObservation().contains("ENV_COOKIE"));
            assertFalse(payload.getLlmObservation().contains("ENV_QUERY"));
            String logs = logs(appender);
            assertTrue(logs, logs.contains("COMMAND_EXEC"));
            assertFalse(logs.contains("ENV_TOKEN"));
            assertFalse(logs.contains("ENV_COOKIE"));
            assertFalse(logs.contains("ENV_QUERY"));
        } finally {
            logger.detachAppender(appender);
            appender.stop();
        }
    }

    @Test public void sensitiveCommandFailureDoesNotLeakOutputBodyIntoMessageObservationOrLog() throws Exception {
        Fixture f = new Fixture(false);
        when(f.relay.isOnline("local-developer")).thenReturn(true);
        String stdout = "{\"ok\":false,\"error\":{\"code\":\"COMMAND_EXEC\",\"message\":\"failed for cookie=COOKIE_SECRET at https://site.test/x?token=QUERY_SECRET\"}}";
        when(f.cli.exec(any())).thenReturn(CliResult.builder().ok(false).tool("opencli").exitCode(1)
                .stdout(stdout).stderr("stderr cookie=STDERR_COOKIE").durationMs(5).build());

        Logger logger = (Logger) LoggerFactory.getLogger(OpenCliBrowserTool.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        try {
            ToolResultPayload payload = f.run(List.of("browser", "cookies"));

            assertFalse(payload.isSuccess());
            assertEquals("opencli_execution_failed", payload.getErrorCode());
            assertEquals("OpenCLI 退出码为 1", payload.getErrorMessage());
            assertFalse(payload.getToolResult().contains("COOKIE_SECRET"));
            assertFalse(payload.getToolResult().contains("STDERR_COOKIE"));
            assertFalse(payload.getToolResult().contains("QUERY_SECRET"));
            assertFalse(payload.getLlmObservation().contains("COOKIE_SECRET"));
            assertFalse(payload.getLlmObservation().contains("QUERY_SECRET"));
            assertTrue(payload.getToolResult().contains("redacted"));
            String logs = logs(appender);
            assertTrue(logs, logs.contains("opencli tool failed"));
            assertFalse(logs.contains("COOKIE_SECRET"));
            assertFalse(logs.contains("STDERR_COOKIE"));
            assertFalse(logs.contains("QUERY_SECRET"));
        } finally {
            logger.detachAppender(appender);
            appender.stop();
        }
    }

    @Test public void successfulRunDoesNotWriteFailureWarnLog() throws Exception {
        Fixture f = new Fixture(false);
        when(f.relay.isOnline("local-developer")).thenReturn(true);
        when(f.cli.exec(any())).thenReturn(CliResult.builder().ok(true).tool("opencli").exitCode(0)
                .stdout("{\"data\":[{\"title\":\"ok\"}]}").durationMs(2).build());

        Logger logger = (Logger) LoggerFactory.getLogger(OpenCliBrowserTool.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        try {
            ToolResultPayload payload = f.run(List.of("reddit", "search", "test"));
            assertTrue(payload.isSuccess());
            assertTrue(logs(appender).isEmpty());
        } finally {
            logger.detachAppender(appender);
            appender.stop();
        }
    }

    private static String logs(ListAppender<ILoggingEvent> appender) {
        return appender.list.stream().map(ILoggingEvent::getFormattedMessage).collect(Collectors.joining("\n"));
    }

    private final class Fixture {
        final CliExecutionPort cli = mock(CliExecutionPort.class);
        final BrowserRelaySocketPort relay = mock(BrowserRelaySocketPort.class);
        final AgentBrowserSessionPort sessions = mock(AgentBrowserSessionPort.class);
        final RunWorkspaceService workspace = mock(RunWorkspaceService.class);
        final WorkspaceArtifactRegistrationService artifacts = mock(WorkspaceArtifactRegistrationService.class);
        final AgentContext context = AgentContext.builder().sessionId("session").build();
        final OpenCliBrowserTool tool;

        Fixture(boolean remote) throws Exception {
            OpenCliProperties opencli = new OpenCliProperties();
            opencli.setEnabled(true);
            BrowserRelayProperties relayProperties = new BrowserRelayProperties();
            relayProperties.setInternalRpcSecret("relay-secret");
            Path root = temp.newFolder().toPath();
            when(workspace.root(context)).thenReturn(root);
            when(cli.isResolvable("opencli")).thenReturn(true);
            tool = new OpenCliBrowserTool(remote, cli, opencli, relayProperties, relay, sessions,
                    new LocalBrowserOwner(relayProperties), workspace, artifacts,
                    "http://127.0.0.1:8100/internal/browser/rpc");
        }

        ToolResultPayload run(List<String> args) {
            return (ToolResultPayload) tool.execute(ToolInvokeRequest.builder()
                    .toolName(tool.name()).toolCallId("call").arguments(Map.of("args", args)).build(), context);
        }
    }
}
