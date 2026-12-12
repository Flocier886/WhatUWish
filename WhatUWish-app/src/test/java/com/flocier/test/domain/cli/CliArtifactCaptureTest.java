package com.flocier.test.domain.cli;

import com.flocier.domain.agent.adapter.port.cli.CliExecutionPort;
import com.flocier.domain.agent.adapter.port.cli.CliInvocation;
import com.flocier.domain.agent.adapter.port.cli.CliResult;
import com.flocier.domain.agent.artifact.content.ArtifactContentStore;
import com.flocier.domain.agent.file.ConversationFileRepository;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.cli.CliArtifactCaptureLimits;
import com.flocier.domain.agent.runtime.agent.tool.cli.HostCliTool;
import com.flocier.domain.agent.runtime.config.ReactorConfig;
import com.flocier.domain.agent.runtime.workspace.RunWorkspaceService;
import com.flocier.domain.agent.runtime.workspace.WorkspaceArtifactRegistrationService;
import com.flocier.types.agent.config.HostCliProperties;
import org.junit.After;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.mockito.ArgumentCaptor;

import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/** T-20261212-147：capture plan / lease / 上限 / 失败分类的集成用例（临时目录，不访问外网）。 */
public class CliArtifactCaptureTest {
    @Rule public TemporaryFolder temporary = new TemporaryFolder();

    private Fixture fixture;

    @After
    public void tearDown() {
        if (fixture != null) fixture.workspace.finish(fixture.context);
    }

    @Test
    public void rejectsOutputOutsideWorkspaceBeforeExecution() throws Exception {
        fixture = fixture(limits(65, 65, 21, 4, 200));
        Path outside = temporary.newFolder("outside-root").toPath();

        ToolResultPayload relative = fixture.run(List.of("--out-dir", "../escape"));
        ToolResultPayload absolute = fixture.run(List.of("--out-dir", outside.toString()));

        assertEquals("CAPTURE_OUTSIDE_WORKSPACE", relative.getErrorCode());
        assertEquals("CAPTURE_OUTSIDE_WORKSPACE", absolute.getErrorCode());
        verify(fixture.cli, never()).exec(any());
        assertFalse(relative.getToolResult().contains(outside.toString()));
    }

    @Test
    public void twentyTwoFilesAreNotRegisteredAndReachSkippedList() throws Exception {
        fixture = fixture(limits(65_536, 1_000_000, 21, 4, 200));
        Path output = fixture.output("outputs/capture");
        when(fixture.cli.exec(any())).thenAnswer(call -> {
            Files.createDirectories(output);
            for (int index = 0; index < 22; index++) {
                Files.writeString(output.resolve("f" + index + ".txt"), "x");
            }
            return ok();
        });

        ToolResultPayload result = fixture.run(List.of("--out-dir", "outputs/capture"));

        assertTrue(result.isSuccess());
        assertTrue(result.getArtifactRefs().isEmpty());
        List<?> skipped = skipped(result);
        assertEquals(22, skipped.size());
        assertTrue(skipped.stream().allMatch(item -> "CAPTURE_TOO_MANY_FILES".equals(map(item).get("reason"))));
        assertNoAbsolutePath(result, fixture);
        verify(fixture.registration, never()).registerHostCliOutput(any(), any(), anyString());
    }

    @Test
    public void singleFileOverSixtyFiveMegabytesIsSkippedButSmallFileRegisters() throws Exception {
        fixture = fixture(limits(65L * 1024L * 1024L, 256L * 1024L * 1024L, 21, 4, 200));
        Path output = fixture.output("outputs/capture");
        stubRegistration();
        when(fixture.cli.exec(any())).thenAnswer(call -> {
            Files.createDirectories(output);
            sparse(output.resolve("huge.bin"), 66L * 1024L * 1024L);
            Files.writeString(output.resolve("small.txt"), "ok");
            return ok();
        });

        ToolResultPayload result = fixture.run(List.of("--out-dir", "outputs/capture"));

        assertTrue(result.isSuccess());
        assertEquals(1, result.getArtifactRefs().size());
        assertTrue(skipped(result).stream().anyMatch(item -> "huge.bin".equals(map(item).get("name"))
                && "CAPTURE_FILE_TOO_LARGE".equals(map(item).get("reason"))));
        assertNoAbsolutePath(result, fixture);
    }

    @Test
    public void totalOverBudgetSkipsEveryFileWithoutRegistration() throws Exception {
        fixture = fixture(limits(65L * 1024L * 1024L, 256L * 1024L * 1024L, 21, 4, 200));
        Path output = fixture.output("outputs/capture");
        when(fixture.cli.exec(any())).thenAnswer(call -> {
            Files.createDirectories(output);
            for (int index = 0; index < 5; index++) {
                sparse(output.resolve("part" + index + ".bin"), 60L * 1024L * 1024L);
            }
            return ok();
        });

        ToolResultPayload result = fixture.run(List.of("--out-dir", "outputs/capture"));

        assertTrue(result.isSuccess());
        assertTrue(result.getArtifactRefs().isEmpty());
        assertEquals(5, skipped(result).size());
        assertTrue(skipped(result).stream().allMatch(item -> "CAPTURE_TOTAL_TOO_LARGE".equals(map(item).get("reason"))));
        verify(fixture.registration, never()).registerHostCliOutput(any(), any(), anyString());
        assertNoAbsolutePath(result, fixture);
    }

    @Test
    public void symbolicLinkOutputRootIsRejectedBeforeExecution() throws Exception {
        fixture = fixture(limits(65, 65, 21, 4, 200));
        Path link = fixture.output("outputs/link-out");
        Files.createDirectories(link.getParent());
        Path outside = temporary.newFolder("link-target").toPath();
        try {
            Files.createSymbolicLink(link, outside);
        } catch (UnsupportedOperationException | java.io.IOException | SecurityException unsupported) {
            org.junit.Assume.assumeNoException("当前文件系统不允许创建符号链接", unsupported);
        }

        ToolResultPayload result = fixture.run(List.of("--out-dir", "outputs/link-out"));

        assertEquals("CAPTURE_SYMLINK_REJECTED", result.getErrorCode());
        assertFalse(result.getToolResult().contains(outside.toString()));
        verify(fixture.cli, never()).exec(any());
    }

    @Test
    public void concurrentCallSameCaptureRootReturnsBusyInsteadOfCrossCapture() throws Exception {
        fixture = fixture(limits(65_536, 10_000_000, 21, 4, 200));
        Path output = fixture.output("outputs/shared");
        stubRegistration();
        CountDownLatch entered = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        when(fixture.cli.exec(any())).thenAnswer(call -> {
            Files.createDirectories(output);
            Files.writeString(output.resolve("one.txt"), "one");
            entered.countDown();
            if (!release.await(5, TimeUnit.SECONDS)) throw new IllegalStateException("test timeout");
            return ok();
        });

        AtomicReference<ToolResultPayload> first = new AtomicReference<>();
        Thread owner = new Thread(() -> first.set(fixture.run(List.of("--out-dir", "outputs/shared"))));
        owner.start();
        assertTrue("first CLI did not start", entered.await(5, TimeUnit.SECONDS));

        ToolResultPayload busy = fixture.run(List.of("--out-dir", "outputs/shared"));
        release.countDown();
        owner.join(5_000);

        assertNotNull(first.get());
        assertTrue(first.get().isSuccess());
        assertEquals(1, first.get().getArtifactRefs().size());
        assertEquals("CAPTURE_BUSY", busy.getErrorCode());
        assertTrue(busy.getArtifactRefs().isEmpty());
        assertNoAbsolutePath(first.get(), fixture);
        assertNoAbsolutePath(busy, fixture);
    }

    @Test
    public void normalDeclaredRootRegistersRelativePathAndRewritesArgument() throws Exception {
        fixture = fixture(limits(65_536, 10_000_000, 21, 4, 200));
        stubRegistration();
        when(fixture.cli.exec(any())).thenAnswer(call -> {
            CliInvocation invocation = call.getArgument(0);
            String rewritten = invocation.getArgs().get(0);
            assertTrue(rewritten.startsWith("--out-dir="));
            Path directory = Path.of(rewritten.substring("--out-dir=".length()));
            // 命令实际写到重写后的目标，而不是测试自己猜的原目录。
            assertEquals(fixture.output("outputs/normal").toRealPath(), directory.toRealPath());
            Files.writeString(directory.resolve("report.txt"), "report");
            return ok();
        });

        ToolResultPayload result = fixture.run(List.of("--out-dir=outputs/normal"));

        assertTrue(result.isSuccess());
        assertEquals(1, result.getArtifactRefs().size());
        ArgumentCaptor<CliInvocation> captured = ArgumentCaptor.forClass(CliInvocation.class);
        verify(fixture.cli).exec(captured.capture());
        assertTrue(captured.getValue().getArgs().get(0).startsWith("--out-dir="));
        assertFalse(captured.getValue().getArgs().get(0).contains("../"));
        assertTrue(result.getLlmObservation().contains("outputs/normal/report.txt"));
        assertNoAbsolutePath(result, fixture);
    }

    @Test
    public void fileOutputFlagsKeepFileNameAndTemplateInsideCaptureRoot() throws Exception {
        fixture = fixture(limits(65_536, 10_000_000, 21, 4, 200));
        stubRegistration();

        assertFileFlagRewritten("-o", List.of("-o", "result.json"), "result.json");
        assertFileFlagRewritten("--output", List.of("--output=outputs/report.pdf"), "report.pdf");
        assertFileFlagRewritten("-o", List.of("-o", "/tmp/x"), "x");
        assertFileFlagRewritten("-O", List.of("-O", "%(title)s.%(ext)s"), "%(title)s.%(ext)s");
    }

    @Test
    public void fileBetweenCaptureAndRegistrationLimitIsTooLargeInsteadOfRegistrationFailure() throws Exception {
        fixture = fixture(limits(65L * 1024L * 1024L, 256L * 1024L * 1024L, 21, 4, 200),
                32L * 1024L * 1024L);
        Path output = fixture.output("outputs/capture");
        when(fixture.cli.exec(any())).thenAnswer(call -> {
            Files.createDirectories(output);
            sparse(output.resolve("middle.bin"), 33L * 1024L * 1024L);
            return ok();
        });

        ToolResultPayload result = fixture.run(List.of("--out-dir", "outputs/capture"));

        assertTrue(result.isSuccess());
        assertTrue(result.getArtifactRefs().isEmpty());
        assertTrue(skipped(result).stream().anyMatch(item -> "middle.bin".equals(map(item).get("name"))
                && "CAPTURE_FILE_TOO_LARGE".equals(map(item).get("reason"))));
        verify(fixture.registration, never()).registerHostCliOutput(any(), any(), anyString());
    }

    @Test
    public void fileWithinRegistrationLimitRegisters() throws Exception {
        fixture = fixture(limits(65L * 1024L * 1024L, 256L * 1024L * 1024L, 21, 4, 200),
                32L * 1024L * 1024L);
        stubRegistration();
        Path output = fixture.output("outputs/capture");
        when(fixture.cli.exec(any())).thenAnswer(call -> {
            Files.createDirectories(output);
            sparse(output.resolve("allowed.bin"), 31L * 1024L * 1024L);
            return ok();
        });

        ToolResultPayload result = fixture.run(List.of("--out-dir", "outputs/capture"));

        assertTrue(result.isSuccess());
        assertEquals(1, result.getArtifactRefs().size());
        assertTrue(skipped(result).isEmpty());
    }

    @Test
    public void oldCommandWithoutOutputKeepsWorkspaceDiffCompatibility() throws Exception {
        fixture = fixture(limits(65_536, 10_000_000, 21, 4, 200));
        stubRegistration();
        when(fixture.cli.exec(any())).thenAnswer(call -> {
            Files.writeString(fixture.workspace.writable(fixture.context, "outputs/legacy.txt"), "legacy");
            return ok();
        });

        ToolResultPayload result = fixture.run(List.of("search", "news"));

        assertTrue(result.isSuccess());
        assertEquals(1, result.getArtifactRefs().size());
        assertTrue(result.getLlmObservation().contains("outputs/legacy.txt"));
        assertNoAbsolutePath(result, fixture);
    }

    private void assertFileFlagRewritten(String flag, List<String> args, String expectedName) throws Exception {
        AtomicReference<Path> target = new AtomicReference<>();
        // 多次重写同一 mock 时用 doAnswer，避免 when(...) 触发上一轮 answer。
        doAnswer(call -> {
            CliInvocation invocation = call.getArgument(0);
            Path rewritten = rewrittenFileTarget(invocation, flag);
            target.set(rewritten);
            Files.createDirectories(rewritten.getParent());
            Files.writeString(rewritten, "payload");
            return ok();
        }).when(fixture.cli).exec(any());

        ToolResultPayload result = fixture.run(args);

        assertTrue(result.isSuccess());
        assertNotNull(target.get());
        assertEquals(expectedName, target.get().getFileName().toString());
        assertTrue(target.get().toRealPath()
                .startsWith(fixture.output("outputs/generated").toRealPath()));
        assertEquals(1, result.getArtifactRefs().size());
        assertNoAbsolutePath(result, fixture);
    }

    private static Path rewrittenFileTarget(CliInvocation invocation, String flag) {
        List<String> args = invocation.getArgs();
        for (int index = 0; index < args.size(); index++) {
            if (flag.equals(args.get(index)) && index + 1 < args.size()) {
                return Path.of(args.get(index + 1));
            }
            if (flag.startsWith("--") && args.get(index).startsWith(flag + "=")) {
                return Path.of(args.get(index).substring(flag.length() + 1));
            }
        }
        throw new AssertionError("missing rewritten " + flag + " in " + args);
    }

    private void stubRegistration() throws Exception {
        when(fixture.registration.registerHostCliOutput(any(), any(Path.class), eq("call")))
                .thenAnswer(call -> {
                    Path path = call.getArgument(1);
                    return Map.of("path", fixture.workspace.relative(fixture.context, path),
                            "artifactId", "artifact-" + path.getFileName(),
                            "name", path.getFileName().toString(),
                            "bytes", Files.size(path));
                });
    }

    private Fixture fixture(CliArtifactCaptureLimits limits) throws Exception {
        return fixture(limits, 0L);
    }

    private Fixture fixture(CliArtifactCaptureLimits limits, long registrationMaxBytes) throws Exception {
        Path base = temporary.newFolder("run-workspaces").toPath();
        RunWorkspaceService workspace = new RunWorkspaceService(
                mock(ArtifactContentStore.class), mock(ConversationFileRepository.class),
                base.toString());
        AgentContext context = AgentContext.builder().sessionId("session").requestId("request").build();
        context.setAttribute("runId", "run");
        workspace.prepare(context, List.of());
        CliExecutionPort cli = mock(CliExecutionPort.class);
        when(cli.isResolvable(anyString())).thenReturn(true);
        WorkspaceArtifactRegistrationService registration = mock(WorkspaceArtifactRegistrationService.class);
        if (registrationMaxBytes > 0) {
            when(registration.getMaxFileBytes()).thenReturn(registrationMaxBytes);
        }
        HostCliProperties properties = new HostCliProperties();
        HostCliTool tool = new HostCliTool(List.of("cli"), cli, properties, new ReactorConfig(),
                workspace, registration, limits);
        return new Fixture(tool, cli, registration, workspace, context, limits);
    }

    private static CliResult ok() {
        return CliResult.builder().ok(true).tool("cli").exitCode(0).stdout("done")
                .stderr("").durationMs(1).build();
    }

    private static void sparse(Path path, long bytes) throws Exception {
        try (RandomAccessFile file = new RandomAccessFile(path.toFile(), "rw")) {
            file.setLength(bytes);
        }
    }

    private static CliArtifactCaptureLimits limits(long maxFile, long total, int files, int depth, long lease) {
        return new CliArtifactCaptureLimits(maxFile, total, files, depth, lease);
    }

    private static List<?> skipped(ToolResultPayload payload) {
        Map<?, ?> structured = (Map<?, ?>) payload.getStructuredOutput();
        Object skipped = structured.get("skipped");
        return skipped instanceof List<?> list ? list : List.of();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object value) {
        return value instanceof Map<?, ?> map ? (Map<String, Object>) map : Map.of();
    }

    private static void assertNoAbsolutePath(ToolResultPayload payload, Fixture fixture) throws Exception {
        String root = fixture.workspace.root(fixture.context).toAbsolutePath().toString();
        String result = String.valueOf(payload.getToolResult());
        String observation = String.valueOf(payload.getLlmObservation());
        // 工作区 root 自身就是绝对路径前缀；只断言不出现 "盘符:\SessionRoot" 的拼接结果。
        assertFalse(result.contains(root + "\\"));
        assertFalse(result.contains(root + "/"));
        assertFalse(observation.contains(root + "\\"));
        assertFalse(observation.contains(root + "/"));
    }

    private record Fixture(HostCliTool tool, CliExecutionPort cli,
                           WorkspaceArtifactRegistrationService registration,
                           RunWorkspaceService workspace, AgentContext context,
                           CliArtifactCaptureLimits limits) {
        private Path output(String relative) {
            return workspace.root(context).resolve(relative);
        }

        private ToolResultPayload run(List<String> args) {
            return (ToolResultPayload) tool.execute(ToolInvokeRequest.builder()
                    .toolName("host_cli").toolCallId("call")
                    .arguments(Map.of("tool", "cli", "args", new ArrayList<>(args))).build(), context);
        }
    }
}
