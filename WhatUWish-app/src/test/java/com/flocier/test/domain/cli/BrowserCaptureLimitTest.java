package com.flocier.test.domain.cli;

import com.flocier.domain.agent.adapter.port.AgentBrowserSessionPort;
import com.flocier.domain.agent.adapter.port.BrowserRelaySocketPort;
import com.flocier.domain.agent.adapter.port.cli.CliExecutionPort;
import com.flocier.domain.agent.adapter.port.cli.CliInvocation;
import com.flocier.domain.agent.adapter.port.cli.CliResult;
import com.flocier.domain.agent.browser.LocalBrowserOwner;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.cli.CliArtifactCaptureLimits;
import com.flocier.domain.agent.runtime.agent.tool.cli.CliArtifactLease;
import com.flocier.domain.agent.runtime.agent.tool.cli.OpenCliBrowserTool;
import com.flocier.domain.agent.runtime.workspace.RunWorkspaceService;
import com.flocier.domain.agent.runtime.workspace.WorkspaceArtifactRegistrationService;
import com.flocier.types.agent.config.BrowserRelayProperties;
import com.flocier.types.agent.config.OpenCliProperties;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.mockito.ArgumentCaptor;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/** T-20261212-147：browser 截图接入 lease/上限/失败分类。 */
public class BrowserCaptureLimitTest {
    @Rule public TemporaryFolder temporary = new TemporaryFolder();

    @Test
    public void base64ScreenshotOverFileLimitIsNotRegisteredAndKeepsStructuredReason() throws Exception {
        Fixture fixture = fixture(limits(64, 1024, 200));
        byte[] image = png(100);
        when(fixture.cli.exec(any())).thenReturn(CliResult.builder().ok(true).exitCode(0)
                .stdout("{\"data\":{\"imageBase64\":\"" + Base64.getEncoder().encodeToString(image)
                        + "\"}}").durationMs(1).build());

        ToolResultPayload payload = fixture.run(List.of("browser", "screenshot"));

        assertTrue(payload.getArtifactRefs().isEmpty());
        Map<?, ?> structured = (Map<?, ?>) payload.getStructuredOutput();
        assertEquals("CAPTURE_FILE_TOO_LARGE", structured.get("screenshot_error_code"));
        assertTrue(payload.getLlmObservation().contains("CAPTURE_FILE_TOO_LARGE"));
        assertFalse(payload.getLlmObservation().contains(fixture.root.toAbsolutePath().toString()));
        verify(fixture.artifacts, never()).registerBrowserScreenshot(any(), any(), anyString(), anyString());
    }

    @Test
    public void workspaceScreenshotOverLimitIsNotRegistered() throws Exception {
        Fixture fixture = fixture(limits(64, 1024, 200));
        Path screenshot = fixture.root.resolve("outputs/big.png");

        when(fixture.cli.exec(any())).thenAnswer(call -> {
            Files.createDirectories(screenshot.getParent());
            Files.write(screenshot, png(100));
            return CliResult.builder().ok(true).exitCode(0).stdout("saved").durationMs(1).build();
        });

        ToolResultPayload payload = fixture.run(List.of("browser", "session", "screenshot", "outputs/big.png"));

        assertTrue(payload.getArtifactRefs().isEmpty());
        Map<?, ?> structured = (Map<?, ?>) payload.getStructuredOutput();
        assertEquals("CAPTURE_FILE_TOO_LARGE", structured.get("screenshot_error_code"));
        verify(fixture.artifacts, never()).registerBrowserScreenshot(any(), any(), anyString(), anyString());
    }

    @Test
    public void workspaceTotalBudgetCountsHistoricalOutputsAndExplainsScope() throws Exception {
        // D027：总量预算按工作区 outputs/ 全量累计，历史文件也占额度；文案明确不是“本次生成”。
        Fixture fixture = fixture(limits(1024, 1024, 200));
        Path historical = fixture.root.resolve("outputs/history.bin");
        Files.createDirectories(historical.getParent());
        Files.write(historical, new byte[950]);
        Path fresh = fixture.root.resolve("outputs/fresh.png");
        when(fixture.cli.exec(any())).thenAnswer(call -> {
            Files.createDirectories(fresh.getParent());
            Files.write(fresh, png(100));
            return CliResult.builder().ok(true).exitCode(0).stdout("saved").durationMs(1).build();
        });

        ToolResultPayload payload = fixture.run(List.of("browser", "session", "screenshot", "outputs/fresh.png"));

        assertTrue(payload.getArtifactRefs().isEmpty());
        Map<?, ?> structured = (Map<?, ?>) payload.getStructuredOutput();
        assertEquals("CAPTURE_TOTAL_TOO_LARGE", structured.get("screenshot_error_code"));
        String message = String.valueOf(structured.get("screenshot_error"));
        assertTrue(message.contains("工作区 outputs 总量"));
        assertTrue(message.contains("历史文件"));
        assertTrue(payload.getLlmObservation().contains("CAPTURE_TOTAL_TOO_LARGE"));
        assertTrue(payload.getLlmObservation().contains("历史文件"));
        verify(fixture.artifacts, never()).registerBrowserScreenshot(any(), any(), anyString(), anyString());
    }

    @Test
    public void screenshotPathEscapeIsRejectedBeforeExecutionWithoutLeakingRoot() throws Exception {
        Fixture fixture = fixture(limits(65_536, 1_000_000, 200));
        when(fixture.workspace.writable(eq(fixture.context), anyString()))
                .thenThrow(new IllegalArgumentException("escape"));
        when(fixture.cli.exec(any())).thenReturn(CliResult.builder().ok(true).exitCode(0).stdout("saved").build());

        ToolResultPayload payload = fixture.run(List.of("browser", "session", "screenshot", "../escape.png"));

        assertEquals("CAPTURE_OUTSIDE_WORKSPACE", payload.getErrorCode());
        verify(fixture.cli, never()).exec(any());
        assertFalse(payload.getToolResult().contains(fixture.root.toAbsolutePath().toString()));
        assertFalse(payload.getLlmObservation().contains(fixture.root.toAbsolutePath().toString()));
    }

    @Test
    public void nonScreenshotActionDoesNotTakeCaptureLeaseButScreenshotDoes() throws Exception {
        Fixture fixture = fixture(limits(65_536, 1_000_000, 30));
        when(fixture.cli.exec(any())).thenReturn(CliResult.builder().ok(true).exitCode(0)
                .stdout("{\"data\":[]}").durationMs(1).build());
        CliArtifactLease held = CliArtifactLease.acquire(fixture.root, 0);
        try {
            ToolResultPayload navigation = fixture.run(List.of("reddit", "search", "java"));
            assertTrue(navigation.isSuccess());
            verify(fixture.cli, times(1)).exec(any());

            // ReentrantLock 同线程可重入，必须从锁持有者之外的线程调用截图。
            java.util.concurrent.atomic.AtomicReference<ToolResultPayload> screenshot =
                    new java.util.concurrent.atomic.AtomicReference<>();
            Thread worker = new Thread(() -> screenshot.set(fixture.run(
                    List.of("browser", "session", "screenshot", "outputs/x.png"))));
            worker.start();
            worker.join(5_000);
            assertNotNull(screenshot.get());
            assertEquals("CAPTURE_BUSY", screenshot.get().getErrorCode());
            verify(fixture.cli, times(1)).exec(any());
        } finally {
            held.close();
        }
    }

    @Test
    public void screenshotRegistrationFailureKeepsStructuredReasonWithoutFakeArtifactId() throws Exception {
        Fixture fixture = fixture(limits(65_536, 1_000_000, 200));
        when(fixture.cli.exec(any())).thenAnswer(call -> {
            Path screenshot = fixture.root.resolve("outputs/ok.png");
            Files.createDirectories(screenshot.getParent());
            Files.write(screenshot, png(9));
            return CliResult.builder().ok(true).exitCode(0).stdout("saved").durationMs(1).build();
        });
        when(fixture.artifacts.registerBrowserScreenshot(any(), any(Path.class), anyString(), anyString()))
                .thenThrow(new IllegalStateException("store unavailable"));

        ToolResultPayload payload = fixture.run(List.of("browser", "session", "screenshot", "outputs/ok.png"));

        assertTrue(payload.getArtifactRefs().isEmpty());
        Map<?, ?> structured = (Map<?, ?>) payload.getStructuredOutput();
        assertEquals("CAPTURE_REGISTRATION_FAILED", structured.get("screenshot_error_code"));
        assertTrue(payload.getLlmObservation().contains("screenshot_error"));
        assertFalse(payload.getLlmObservation().contains("store unavailable"));
    }

    private Fixture fixture(CliArtifactCaptureLimits limits) throws Exception {
        CliExecutionPort cli = mock(CliExecutionPort.class);
        when(cli.isResolvable(anyString())).thenReturn(true);
        BrowserRelaySocketPort relay = mock(BrowserRelaySocketPort.class);
        when(relay.isOnline("local-developer")).thenReturn(true);
        AgentBrowserSessionPort sessions = mock(AgentBrowserSessionPort.class);
        RunWorkspaceService workspace = mock(RunWorkspaceService.class);
        WorkspaceArtifactRegistrationService artifacts = mock(WorkspaceArtifactRegistrationService.class);
        Path root = temporary.newFolder("workspace").toPath();
        AgentContext context = AgentContext.builder().sessionId("session").userId("local-developer").build();
        when(workspace.root(context)).thenReturn(root);
        when(workspace.writable(eq(context), anyString())).thenAnswer(call -> {
            Path path = root.resolve(call.getArgument(1, String.class));
            Files.createDirectories(path.getParent());
            return path;
        });
        OpenCliProperties opencli = new OpenCliProperties();
        opencli.setEnabled(true);
        BrowserRelayProperties relayProperties = new BrowserRelayProperties();
        OpenCliBrowserTool tool = new OpenCliBrowserTool(false, cli, opencli, relayProperties, relay,
                sessions, new LocalBrowserOwner(relayProperties), workspace, artifacts,
                "http://127.0.0.1:8100/internal/browser/rpc", limits);
        return new Fixture(tool, cli, artifacts, workspace, context, root);
    }

    private static byte[] png(int length) {
        byte[] bytes = new byte[Math.max(8, length)];
        System.arraycopy(new byte[]{(byte) 0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10}, 0, bytes, 0, 8);
        return bytes;
    }

    private static CliArtifactCaptureLimits limits(long maxFile, long total, long lease) {
        return new CliArtifactCaptureLimits(maxFile, total, 21, 4, lease);
    }

    private record Fixture(OpenCliBrowserTool tool, CliExecutionPort cli,
                           WorkspaceArtifactRegistrationService artifacts,
                           RunWorkspaceService workspace, AgentContext context, Path root) {
        private ToolResultPayload run(List<String> args) {
            return (ToolResultPayload) tool.execute(ToolInvokeRequest.builder()
                    .toolName(tool.name()).toolCallId("call")
                    .arguments(Map.of("args", args)).build(), context);
        }
    }
}
