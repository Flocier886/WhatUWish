package com.flocier.test.domain.cli;

import com.flocier.domain.agent.adapter.port.cli.CliExecutionPort;
import com.flocier.domain.agent.adapter.port.cli.CliResult;
import com.flocier.domain.agent.artifact.content.ArtifactContentStore;
import com.flocier.domain.agent.file.ConversationFileRepository;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolObservationBudget;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.builtin.WorkspaceFileTool;
import com.flocier.domain.agent.runtime.agent.tool.cli.CliArtifactCaptureLimits;
import com.flocier.domain.agent.runtime.agent.tool.cli.CliArtifactLease;
import com.flocier.domain.agent.runtime.agent.tool.cli.CliCaptureException;
import com.flocier.domain.agent.runtime.agent.tool.cli.HostCliTool;
import com.flocier.domain.agent.runtime.config.ReactorConfig;
import com.flocier.domain.agent.runtime.workspace.RunWorkspaceService;
import com.flocier.domain.agent.runtime.workspace.WorkspaceArtifactRegistrationService;
import com.flocier.types.agent.config.HostCliProperties;
import org.junit.After;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * T-20261217-295（OM-07 / OM-08）：lease 锁表有界回收与并行工作区写入归属隔离。
 * 全部使用临时目录与 mock，不访问网络/数据库。
 */
public class CliArtifactOwnershipTest {
    @Rule public TemporaryFolder temporary = new TemporaryFolder();

    private Fixture fixture;

    @After
    public void tearDown() {
        if (fixture != null) fixture.workspace.finish(fixture.context);
    }

    // ---------- OM-07：锁表引用计数与清理 ----------

    @Test
    public void leaseEntryIsRemovedAfterLastReleaseAndRepeatedCyclesDoNotAccumulate() throws Exception {
        int rootsBefore = CliArtifactLease.trackedRootCount();
        int activeBefore = CliArtifactLease.activeLeaseCount();
        Path root = temporary.newFolder("om07-single").toPath();

        CliArtifactLease lease = CliArtifactLease.acquire(root, 100);
        assertEquals(rootsBefore + 1, CliArtifactLease.trackedRootCount());
        assertEquals(activeBefore + 1, CliArtifactLease.activeLeaseCount());
        lease.close();
        lease.close(); // 幂等关闭不重复扣减
        assertEquals(rootsBefore, CliArtifactLease.trackedRootCount());
        assertEquals(activeBefore, CliArtifactLease.activeLeaseCount());

        for (int index = 0; index < 60; index++) {
            Path cycleRoot = temporary.newFolder("om07-cycle-" + index).toPath();
            CliArtifactLease.acquire(cycleRoot, 100).close();
        }
        assertEquals(rootsBefore, CliArtifactLease.trackedRootCount());
        assertEquals(activeBefore, CliArtifactLease.activeLeaseCount());
    }

    @Test
    public void waitingAcquirerKeepsEntryAliveAndReceivesLockAfterOwnerReleases() throws Exception {
        int rootsBefore = CliArtifactLease.trackedRootCount();
        Path root = temporary.newFolder("om07-waiter").toPath();
        CliArtifactLease owner = CliArtifactLease.acquire(root, 100);

        AtomicReference<CliArtifactLease> waiterLease = new AtomicReference<>();
        AtomicReference<Throwable> waiterFailure = new AtomicReference<>();
        CountDownLatch acquired = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        Thread waiter = new Thread(() -> {
            try {
                CliArtifactLease lease = CliArtifactLease.acquire(root, 5_000);
                waiterLease.set(lease);
                acquired.countDown();
                release.await(5, TimeUnit.SECONDS);
                lease.close();
            } catch (Throwable failure) {
                waiterFailure.set(failure);
                acquired.countDown();
            }
        });
        waiter.start();
        Thread.sleep(150);
        // 等待者已计入引用，条目不得被提前淘汰。
        assertEquals(rootsBefore + 1, CliArtifactLease.trackedRootCount());
        assertNull(waiterLease.get());

        owner.close();
        assertTrue("owner 释放后等待者应获得同一目录锁", acquired.await(5, TimeUnit.SECONDS));
        assertNull("等待者应获得锁而不是失败", waiterFailure.get());
        assertNotNull(waiterLease.get());

        // 第二个持有者仍互斥：另一线程非阻塞获取应得到 CAPTURE_BUSY。
        AtomicReference<CliCaptureException> busy = new AtomicReference<>();
        Thread competitor = new Thread(() -> {
            try {
                CliArtifactLease.acquire(root, 0).close();
            } catch (CliCaptureException failure) {
                busy.set(failure);
            }
        });
        competitor.start();
        competitor.join(5_000);
        assertNotNull(busy.get());
        assertEquals("CAPTURE_BUSY", busy.get().code());

        release.countDown();
        waiter.join(5_000);
        assertNull(waiterFailure.get());
        assertEquals(rootsBefore, CliArtifactLease.trackedRootCount());
    }

    @Test
    public void failedAcquireReleasesReferenceAndDoesNotLeakEntry() throws Exception {
        int rootsBefore = CliArtifactLease.trackedRootCount();
        Path root = temporary.newFolder("om07-busy").toPath();
        CliArtifactLease holder = CliArtifactLease.acquire(root, 100);
        try {
            AtomicReference<CliCaptureException> busy = new AtomicReference<>();
            Thread contender = new Thread(() -> {
                try {
                    CliArtifactLease.acquire(root, 20).close();
                } catch (CliCaptureException failure) {
                    busy.set(failure);
                }
            });
            contender.start();
            contender.join(5_000);
            assertNotNull(busy.get());
            assertEquals("CAPTURE_BUSY", busy.get().code());
        } finally {
            holder.close();
        }
        assertEquals(rootsBefore, CliArtifactLease.trackedRootCount());
    }

    @Test
    public void concurrentAcquireReleaseCyclesStayMutuallyExclusiveAndCleanUp() throws Exception {
        int rootsBefore = CliArtifactLease.trackedRootCount();
        Path root = temporary.newFolder("om07-contention").toPath();
        AtomicInteger inside = new AtomicInteger();
        AtomicInteger maxInside = new AtomicInteger();
        AtomicInteger failures = new AtomicInteger();
        int threads = 4;
        int iterations = 25;
        CountDownLatch start = new CountDownLatch(1);
        List<Thread> workers = new ArrayList<>();
        for (int worker = 0; worker < threads; worker++) {
            Thread thread = new Thread(() -> {
                try {
                    start.await(2, TimeUnit.SECONDS);
                    for (int index = 0; index < iterations; index++) {
                        try (CliArtifactLease lease = CliArtifactLease.acquire(root, 5_000)) {
                            int current = inside.incrementAndGet();
                            maxInside.accumulateAndGet(current, Math::max);
                            Thread.sleep(2);
                            inside.decrementAndGet();
                        }
                    }
                } catch (Exception failure) {
                    failures.incrementAndGet();
                }
            });
            workers.add(thread);
            thread.start();
        }
        start.countDown();
        for (Thread thread : workers) thread.join(20_000);

        assertEquals("并发获取不应失败（等待超时足够）", 0, failures.get());
        assertEquals("同一目录锁必须互斥", 1, maxInside.get());
        assertEquals(rootsBefore, CliArtifactLease.trackedRootCount());
        assertEquals(0, CliArtifactLease.activeLeaseCount());
    }

    // ---------- OM-08：并行工作区写入不误归属 ----------

    @Test
    public void parallelWorkspaceWriteDuringWorkspaceDiffIsNotAttributedToCli() throws Exception {
        fixture = fixture(limits());
        when(fixture.cli.exec(any())).thenAnswer(call -> {
            Files.writeString(fixture.workspace.writable(fixture.context, "outputs/cli.txt"), "cli-output");
            ToolResultPayload write = fixture.workspaceWrite("outputs/agent.txt", "agent-output");
            assertTrue(write.isSuccess());
            return ok();
        });

        ToolResultPayload result = fixture.runCli(List.of("search", "news"));

        assertTrue(result.isSuccess());
        assertEquals(List.of("artifact-cli.txt"), result.getArtifactRefs());
        assertEquals(List.of("cli.txt"), fixture.registeredNames);
        assertTrue(fixture.output("outputs/agent.txt").toFile().isFile());
        assertTrue(result.getLlmObservation().contains("outputs/cli.txt"));
        assertFalse("并行 workspace_write 文件不得出现在 CLI 产物/observation 中",
                result.getLlmObservation().contains("outputs/agent.txt"));
    }

    @Test
    public void parallelWorkspaceWriteDuringDeclaredCaptureIsNotAttributedToCli() throws Exception {
        fixture = fixture(limits());
        when(fixture.cli.exec(any())).thenAnswer(call -> {
            Path shared = fixture.output("outputs/shared");
            Files.createDirectories(shared);
            Files.writeString(shared.resolve("cli.txt"), "cli-output");
            ToolResultPayload write = fixture.workspaceWrite("outputs/shared/agent.txt", "agent-output");
            assertTrue(write.isSuccess());
            return ok();
        });

        ToolResultPayload result = fixture.runCli(List.of("--out-dir", "outputs/shared"));

        assertTrue(result.isSuccess());
        assertEquals(List.of("artifact-cli.txt"), result.getArtifactRefs());
        assertEquals(List.of("cli.txt"), fixture.registeredNames);
        assertTrue(fixture.output("outputs/shared/agent.txt").toFile().isFile());
    }

    @Test
    public void externalClaimIsScopedToActiveLeaseAndNoOpWhenIdle() throws Exception {
        fixture = fixture(limits());
        // 没有活跃 lease 时写入不报错、也不产生归属记录。
        ToolResultPayload idleWrite = fixture.workspaceWrite("outputs/idle.txt", "idle");
        assertTrue(idleWrite.isSuccess());

        Path root = fixture.workspace.root(fixture.context);
        Path target = fixture.output("outputs/claimed.txt");
        CliArtifactLease lease = CliArtifactLease.acquire(root, 100);
        try {
            assertFalse(lease.isExternallyClaimed(target));
            ToolResultPayload claimed = fixture.workspaceWrite("outputs/claimed.txt", "claimed");
            assertTrue(claimed.isSuccess());
            assertTrue("活跃 lease 期间 workspace_write 路径应被登记", lease.isExternallyClaimed(target));
            assertFalse("未写入路径不应被登记", lease.isExternallyClaimed(fixture.output("outputs/other.txt")));
        } finally {
            lease.close();
        }

        CliArtifactLease next = CliArtifactLease.acquire(root, 100);
        try {
            assertFalse("旧 lease 的外部写入登记不得泄漏到新 lease", next.isExternallyClaimed(target));
        } finally {
            next.close();
        }
    }

    @Test
    public void observationPersistenceDuringLeaseIsNotAttributedToCli() throws Exception {
        fixture = fixture(limits());
        Path root = fixture.workspace.root(fixture.context);
        try (CliArtifactLease lease = CliArtifactLease.acquire(root, 100)) {
            String persisted = ToolObservationBudget.apply(fixture.context, "workspace_grep", "x".repeat(25_000));
            assertTrue(persisted.contains("<persisted-output>"));
            Path observations = root.resolve(".whatuwish/observations");
            List<Path> files;
            try (var stream = Files.list(observations)) {
                files = stream.toList();
            }
            assertEquals(1, files.size());
            assertTrue("并行超长 observation 落盘应登记为外部写入",
                    lease.isExternallyClaimed(files.get(0)));
        }
    }

    @Test
    public void externalClaimDoesNotAffectCliCreatedFilesAndLeaseReleasesAfterCapture() throws Exception {
        int rootsBefore = CliArtifactLease.trackedRootCount();
        fixture = fixture(limits());
        when(fixture.cli.exec(any())).thenAnswer(call -> {
            Files.writeString(fixture.workspace.writable(fixture.context, "outputs/only-cli.txt"), "cli");
            return ok();
        });

        ToolResultPayload result = fixture.runCli(List.of("search", "news"));

        assertTrue(result.isSuccess());
        assertEquals(List.of("artifact-only-cli.txt"), result.getArtifactRefs());
        assertEquals("捕获结束后应释放 lease 条目",
                rootsBefore, CliArtifactLease.trackedRootCount());
    }

    private Fixture fixture(CliArtifactCaptureLimits limits) throws Exception {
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
        List<String> registeredNames = Collections.synchronizedList(new ArrayList<>());
        when(registration.registerHostCliOutput(eq(context), any(Path.class), eq("call")))
                .thenAnswer(call -> {
                    Path path = call.getArgument(1);
                    registeredNames.add(path.getFileName().toString());
                    return Map.of("path", workspace.relative(context, path),
                            "artifactId", "artifact-" + path.getFileName(),
                            "name", path.getFileName().toString(),
                            "bytes", Files.size(path));
                });
        HostCliTool tool = new HostCliTool(List.of("cli"), cli, new HostCliProperties(), new ReactorConfig(),
                workspace, registration, limits);
        WorkspaceFileTool fileTool = new WorkspaceFileTool("workspace_write", workspace, registration);
        return new Fixture(tool, fileTool, cli, workspace, context, registeredNames);
    }

    private static CliResult ok() {
        return CliResult.builder().ok(true).tool("cli").exitCode(0).stdout("done")
                .stderr("").durationMs(1).build();
    }

    private static CliArtifactCaptureLimits limits() {
        return new CliArtifactCaptureLimits(65_536, 10_000_000, 21, 4, 200);
    }

    private record Fixture(HostCliTool tool, WorkspaceFileTool fileTool, CliExecutionPort cli,
                           RunWorkspaceService workspace, AgentContext context,
                           List<String> registeredNames) {
        private Path output(String relative) {
            return workspace.root(context).resolve(relative);
        }

        private ToolResultPayload runCli(List<String> args) {
            return (ToolResultPayload) tool.execute(ToolInvokeRequest.builder()
                    .toolName("host_cli").toolCallId("call")
                    .arguments(Map.of("tool", "cli", "args", new ArrayList<>(args))).build(), context);
        }

        private ToolResultPayload workspaceWrite(String path, String content) {
            return (ToolResultPayload) fileTool.execute(ToolInvokeRequest.builder()
                    .toolName("workspace_write").toolCallId("write-call")
                    .arguments(Map.of("path", path, "content", content)).build(), context);
        }
    }
}
