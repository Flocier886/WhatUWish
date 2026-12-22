package com.flocier.test.image;

import com.flocier.application.agent.file.ConversationFileSessionService;
import com.flocier.application.agent.image.ImageWorkbenchCancellationService;
import com.flocier.application.agent.image.ImageWorkbenchNotCancellableException;
import com.flocier.application.agent.image.result.ImageWorkbenchCancelResultView;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFile;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor;
import com.flocier.domain.agent.image.cancel.ImageWorkbenchCancellationHandle;
import com.flocier.domain.agent.image.cancel.ImageWorkbenchCancellationRegistry;
import com.flocier.domain.agent.image.model.ImageWorkbenchGenerationCommand;
import com.flocier.domain.agent.image.model.ImageWorkbenchResult;
import com.flocier.domain.agent.image.model.ImageWorkbenchStatuses;
import com.flocier.domain.agent.image.service.ImageWorkbenchArtifactService;
import com.flocier.domain.agent.image.service.ImageWorkbenchExecutionService;
import com.flocier.domain.agent.image.service.ImageWorkbenchGenerationService;
import com.flocier.domain.agent.ledger.model.entity.rich.imagegeneration.ImageGenerationExecutionEntity;
import com.flocier.domain.agent.ledger.model.entity.rich.imagegeneration.ImageGenerationExecutionSource;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.DefaultImageGenerationExecutionKernel;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.ImageGenerationCancellationSignal;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.ImageGenerationExecutionKernel;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.protocol.ImageGenerationCancelledException;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.protocol.ImageGenerationFinalResult;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.protocol.ImageGenerationStartRequest;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.protocol.ImageGenerationStreamEvent;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.transport.HttpImageGenerationStreamClient;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.transport.ImageGenerationStreamClient;
import com.flocier.domain.agent.runtime.config.ReactorConfig;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryImageGenerationExecutionRepository;
import com.flocier.types.artifact.model.ArtifactAccessState;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import com.flocier.types.file.exception.ConversationFileAccessException;
import com.flocier.types.imagegeneration.exception.WorkbenchImageGenerationException;
import com.sun.net.httpserver.HttpServer;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;
import org.junit.Assert;
import org.junit.Test;
import org.mockito.Mockito;

/** 工作台取消状态机、持久化边界与流式中断的定向回归。 */
public class ImageWorkbenchCancellationFlowTest {

    private static final ArtifactDeliveryFile OUTPUT = new ArtifactDeliveryFile(
            "output-1", "execution-id", "output.png", "image", "image/png", 128L, "图片生成结果",
            "image_generation_workbench", ArtifactAccessState.AVAILABLE, ArtifactPreviewDescriptor.imageV1(), true, true);

    @Test
    public void shouldCancelRunningGenerationKeepConfirmedOutputAndBeIdempotent() throws Exception {
        CountDownLatch inFlight = new CountDownLatch(1);
        CountDownLatch cancelSignal = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        AtomicInteger cancelCallbacks = new AtomicInteger();
        Fixture fixture = new Fixture(kernel((request, signal, consumer) -> {
            consumer.accept(artifactEvent(request.getExecutionId()));
            signal.onCancel(() -> {
                cancelCallbacks.incrementAndGet();
                cancelSignal.countDown();
            });
            inFlight.countDown();
            await(cancelSignal);
            await(release);
            if (signal.isCancelled()) {
                throw new ImageGenerationCancelledException();
            }
            return completed(request.getExecutionId());
        }));

        ExecutorService pool = Executors.newSingleThreadExecutor();
        try {
            Future<ImageWorkbenchResult> future = pool.submit(() ->
                    fixture.generationService.execute(command("session-1", "exec-running-1")));
            Assert.assertTrue(inFlight.await(5, TimeUnit.SECONDS));

            ImageWorkbenchCancelResultView first = fixture.cancellationService.cancel("exec-running-1");
            Assert.assertTrue(first.isAccepted());
            Assert.assertTrue(first.isRetryable());
            Assert.assertEquals("cancelling", first.getStatus());

            ImageWorkbenchCancelResultView duplicate = fixture.cancellationService.cancel("exec-running-1");
            Assert.assertTrue(duplicate.isAccepted());
            Assert.assertTrue(duplicate.isRetryable());
            Assert.assertEquals("cancelling", duplicate.getStatus());

            release.countDown();
            ImageWorkbenchResult result = future.get(5, TimeUnit.SECONDS);
            Assert.assertEquals(ImageWorkbenchStatuses.CANCELLED, result.getStatus());
            Assert.assertEquals(ImageWorkbenchStatuses.ERROR_CODE_CANCELLED, result.getErrorCode());
            Assert.assertEquals(ImageWorkbenchStatuses.CANCELLED_SUMMARY, result.getErrorMessage());
            Assert.assertEquals(1, result.getGeneratedCount().intValue());
            Assert.assertEquals(1, result.getArtifacts().size());
            Assert.assertEquals(1, cancelCallbacks.get());

            ImageGenerationExecutionEntity persisted = fixture.executions
                    .findByImageGenerationExecutionId("exec-running-1").orElseThrow();
            Assert.assertEquals(ImageWorkbenchStatuses.CANCELLED, persisted.getStatus());
            Assert.assertEquals(ImageWorkbenchStatuses.ERROR_CODE_CANCELLED, persisted.getErrorCode());
            Assert.assertEquals(ImageWorkbenchStatuses.CANCELLED_SUMMARY, persisted.getFinalSummary());
            Assert.assertEquals(1, persisted.getGeneratedOutputCount().intValue());
            Assert.assertNotNull(persisted.getFinishedAt());

            ImageWorkbenchCancelResultView after = fixture.cancellationService.cancel("exec-running-1");
            Assert.assertFalse(after.isAccepted());
            Assert.assertFalse(after.isRetryable());
            Assert.assertEquals(ImageWorkbenchStatuses.CANCELLED, after.getStatus());
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    public void shouldReturnIdempotentTerminalWhenCancellingCompletedGeneration() {
        Fixture fixture = new Fixture(kernel((request, signal, consumer) -> {
            consumer.accept(artifactEvent(request.getExecutionId()));
            return completed(request.getExecutionId());
        }));

        ImageWorkbenchResult result = fixture.generationService.execute(command("session-1", "exec-completed-1"));
        Assert.assertEquals(ImageWorkbenchStatuses.COMPLETED, result.getStatus());

        ImageWorkbenchCancelResultView cancel = fixture.cancellationService.cancel("exec-completed-1");
        Assert.assertFalse(cancel.isAccepted());
        Assert.assertFalse(cancel.isRetryable());
        Assert.assertEquals(ImageWorkbenchStatuses.COMPLETED, cancel.getStatus());

        ImageGenerationExecutionEntity persisted = fixture.executions
                .findByImageGenerationExecutionId("exec-completed-1").orElseThrow();
        Assert.assertEquals(ImageWorkbenchStatuses.COMPLETED, persisted.getStatus());
        Assert.assertNull(persisted.getErrorCode());
    }

    @Test
    public void shouldLetNaturalCompletionWinAfterCancelWasAccepted() throws Exception {
        CountDownLatch inFlight = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        Fixture fixture = new Fixture(kernel((request, signal, consumer) -> {
            consumer.accept(artifactEvent(request.getExecutionId()));
            inFlight.countDown();
            await(release);
            // 模拟上游已完成，取消不覆盖 worker 已自然完成的终态。
            return completed(request.getExecutionId());
        }));

        ExecutorService pool = Executors.newSingleThreadExecutor();
        try {
            Future<ImageWorkbenchResult> future = pool.submit(() ->
                    fixture.generationService.execute(command("session-1", "exec-natural-1")));
            Assert.assertTrue(inFlight.await(5, TimeUnit.SECONDS));
            ImageWorkbenchCancelResultView accepted = fixture.cancellationService.cancel("exec-natural-1");
            Assert.assertTrue(accepted.isAccepted());
            Assert.assertEquals("cancelling", accepted.getStatus());

            release.countDown();
            ImageWorkbenchResult result = future.get(5, TimeUnit.SECONDS);
            Assert.assertEquals(ImageWorkbenchStatuses.COMPLETED, result.getStatus());
            Assert.assertNull(result.getErrorCode());

            ImageWorkbenchCancelResultView after = fixture.cancellationService.cancel("exec-natural-1");
            Assert.assertFalse(after.isAccepted());
            Assert.assertEquals(ImageWorkbenchStatuses.COMPLETED, after.getStatus());
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    public void shouldRejectCancelForNonTerminalExecutionWithoutActiveToken() {
        Fixture fixture = new Fixture(kernel((request, signal, consumer) -> completed(request.getExecutionId())));
        saveRunningExecution(fixture.executions, "exec-orphan-1", "session-1", ImageGenerationExecutionSource.WORKBENCH);

        try {
            fixture.cancellationService.cancel("exec-orphan-1");
            Assert.fail("重启后无活跃令牌的运行中记录必须显式 409");
        } catch (ImageWorkbenchNotCancellableException expected) {
            Assert.assertEquals("exec-orphan-1", expected.getExecutionId());
        }
    }

    @Test
    public void shouldHideMissingCrossUserDeletedAndRuntimeExecutionsAsNotFound() {
        Fixture fixture = new Fixture(kernel((request, signal, consumer) -> completed(request.getExecutionId())));
        saveRunningExecution(fixture.executions, "exec-cross-user", "session-other", ImageGenerationExecutionSource.WORKBENCH);
        Mockito.doThrow(new ConversationFileAccessException("FILE_SESSION_FORBIDDEN"))
                .when(fixture.fileSessions).requireAccess("session-other");

        saveRunningExecution(fixture.executions, "exec-deleted-session", "session-deleted", ImageGenerationExecutionSource.WORKBENCH);
        Mockito.doThrow(new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "会话不存在或已被删除"))
                .when(fixture.fileSessions).requireAccess("session-deleted");

        saveRunningExecution(fixture.executions, "exec-runtime-source", "session-1", ImageGenerationExecutionSource.AGENT_RUNTIME);

        assertNotFound(() -> fixture.cancellationService.cancel("missing-execution"));
        assertNotFound(() -> fixture.cancellationService.cancel("exec-cross-user"));
        assertNotFound(() -> fixture.cancellationService.cancel("exec-deleted-session"));
        assertNotFound(() -> fixture.cancellationService.cancel("exec-runtime-source"));
    }

    @Test
    public void shouldAcceptSuppliedExecutionIdValidateFormatAndRejectReuse() {
        Fixture fixture = new Fixture(kernel((request, signal, consumer) -> {
            consumer.accept(artifactEvent(request.getExecutionId()));
            return completed(request.getExecutionId());
        }));

        ImageWorkbenchResult completed = fixture.generationService.execute(command("session-1", "client-exec-1"));
        Assert.assertEquals("client-exec-1", completed.getExecutionId());

        try {
            fixture.generationService.execute(command("session-1", "client-exec-1"));
            Assert.fail("重复 executionId 必须被拒绝");
        } catch (WorkbenchImageGenerationException expected) {
            Assert.assertEquals("image_generation_request_invalid", expected.getErrorCode());
        }

        try {
            fixture.generationService.execute(command("session-1", "bad id/../x"));
            Assert.fail("非法 executionId 必须被拒绝");
        } catch (WorkbenchImageGenerationException expected) {
            Assert.assertEquals("image_generation_request_invalid", expected.getErrorCode());
        }
        Assert.assertEquals(1L, fixture.executions.countByExecutionSourceAndSession(
                ImageGenerationExecutionSource.WORKBENCH, "session-1"));
    }

    @Test
    public void shouldGenerateServerExecutionIdWhenAbsent() {
        Fixture fixture = new Fixture(kernel((request, signal, consumer) -> {
            consumer.accept(artifactEvent(request.getExecutionId()));
            return completed(request.getExecutionId());
        }));

        ImageWorkbenchResult first = fixture.generationService.execute(command("session-1", null));
        ImageWorkbenchResult second = fixture.generationService.execute(command("session-1", ""));
        Assert.assertNotNull(first.getExecutionId());
        Assert.assertNotEquals(first.getExecutionId(), second.getExecutionId());
    }

    @Test
    public void shouldKeepSingleCancelSignalUnderConcurrentServiceCalls() throws Exception {
        CountDownLatch inFlight = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        AtomicInteger cancelCallbacks = new AtomicInteger();
        Fixture fixture = new Fixture(kernel((request, signal, consumer) -> {
            consumer.accept(artifactEvent(request.getExecutionId()));
            signal.onCancel(cancelCallbacks::incrementAndGet);
            inFlight.countDown();
            await(release);
            if (signal.isCancelled()) {
                throw new ImageGenerationCancelledException();
            }
            return completed(request.getExecutionId());
        }));

        ExecutorService generationPool = Executors.newSingleThreadExecutor();
        ExecutorService cancelPool = Executors.newFixedThreadPool(6);
        try {
            Future<ImageWorkbenchResult> future = generationPool.submit(() ->
                    fixture.generationService.execute(command("session-1", "exec-concurrent-1")));
            Assert.assertTrue(inFlight.await(5, TimeUnit.SECONDS));

            CountDownLatch start = new CountDownLatch(1);
            List<Future<ImageWorkbenchCancelResultView>> cancels = new ArrayList<>();
            for (int i = 0; i < 6; i++) {
                cancels.add(cancelPool.submit(() -> {
                    start.await(2, TimeUnit.SECONDS);
                    return fixture.cancellationService.cancel("exec-concurrent-1");
                }));
            }
            start.countDown();
            for (Future<ImageWorkbenchCancelResultView> cancel : cancels) {
                ImageWorkbenchCancelResultView view = cancel.get(5, TimeUnit.SECONDS);
                Assert.assertTrue(view.isAccepted());
                Assert.assertEquals("cancelling", view.getStatus());
            }
            Assert.assertEquals(1, cancelCallbacks.get());
            release.countDown();
            ImageWorkbenchResult result = future.get(5, TimeUnit.SECONDS);
            Assert.assertEquals(ImageWorkbenchStatuses.CANCELLED, result.getStatus());
        } finally {
            cancelPool.shutdownNow();
            generationPool.shutdownNow();
        }
    }

    @Test
    public void shouldAbortStreamImmediatelyWhenSignalAlreadyCancelled() {
        ImageWorkbenchCancellationHandle handle = new ImageWorkbenchCancellationHandle("exec-cancelled-1");
        Assert.assertTrue(handle.requestCancel());
        ImageGenerationStartRequest request = ImageGenerationStartRequest.fromArguments(
                Map.of("prompt", "生成海报"), "exec-cancelled-1").withResolvedInputs(List.of(), List.of());

        try {
            new HttpImageGenerationStreamClient().stream("http://127.0.0.1:1", "/unused", request, handle, event -> { });
            Assert.fail("已取消信号必须在发起网络请求前终止");
        } catch (ImageGenerationCancelledException expected) {
            Assert.assertEquals(ImageGenerationCancelledException.ERROR_CODE, "image_generation_cancelled");
        }
    }

    @Test
    public void shouldCloseBlockingSseStreamWhenCancelledMidFlight() throws Exception {
        CountDownLatch handlerFinished = new CountDownLatch(1);
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/stream", exchange -> {
            try {
                exchange.getRequestBody().readAllBytes();
                exchange.getResponseHeaders().add("Content-Type", "text/event-stream");
                exchange.sendResponseHeaders(200, 0);
                String data = "{\"schemaVersion\":\"image_generation_progress_event.v1\",\"eventId\":\"evt-1\","
                        + "\"executionId\":\"exec-stream-1\",\"sequence\":1,\"phase\":\"inputs_resolved\","
                        + "\"status\":\"running\",\"occurredAt\":\"2026-08-29T10:00:00Z\",\"summary\":\"stage\",\"data\":{}}";
                OutputStream output = exchange.getResponseBody();
                output.write(("event: progress\ndata: " + data + "\n\n").getBytes(StandardCharsets.UTF_8));
                output.flush();
                handlerFinished.await(5, TimeUnit.SECONDS);
            } catch (Exception ignored) {
                // 客户端取消关闭连接后的写入失败属于预期。
            } finally {
                handlerFinished.countDown();
                exchange.close();
            }
        });
        ExecutorService serverPool = Executors.newSingleThreadExecutor(runnable -> {
            Thread thread = new Thread(runnable, "image-workbench-cancel-test-server");
            thread.setDaemon(true);
            return thread;
        });
        server.setExecutor(serverPool);
        server.start();
        int port = server.getAddress().getPort();
        ImageWorkbenchCancellationHandle handle = new ImageWorkbenchCancellationHandle("exec-stream-1");
        AtomicInteger events = new AtomicInteger();
        ImageGenerationStartRequest request = ImageGenerationStartRequest.fromArguments(
                Map.of("prompt", "生成海报"), "exec-stream-1").withResolvedInputs(List.of(), List.of());
        ExecutorService clientPool = Executors.newSingleThreadExecutor();
        try {
            Future<ImageGenerationFinalResult> future = clientPool.submit(() ->
                    new HttpImageGenerationStreamClient().stream("http://127.0.0.1:" + port, "/stream", request, handle,
                            event -> {
                                events.incrementAndGet();
                                handle.requestCancel();
                            }));
            try {
                future.get(5, TimeUnit.SECONDS);
                Assert.fail("取消后阻塞的 SSE 流必须收敛为受控取消");
            } catch (ExecutionException expected) {
                Assert.assertTrue(expected.getCause() instanceof ImageGenerationCancelledException);
            }
            Assert.assertEquals(1, events.get());
            Assert.assertTrue(handle.isCancelled());
        } finally {
            handlerFinished.countDown();
            server.stop(0);
            serverPool.shutdownNow();
            clientPool.shutdownNow();
        }
    }

    @Test
    public void shouldForwardCancellationSignalFromKernelToStreamClient() {
        AtomicReference<ImageGenerationCancellationSignal> forwarded = new AtomicReference<>();
        ImageGenerationStreamClient client = new ImageGenerationStreamClient() {
            @Override
            public ImageGenerationFinalResult stream(String pythonService, String endpoint,
                                                     ImageGenerationStartRequest request,
                                                     Consumer<ImageGenerationStreamEvent> consumer) {
                throw new UnsupportedOperationException("应走带取消信号的重载");
            }

            @Override
            public ImageGenerationFinalResult stream(String pythonService, String endpoint,
                                                     ImageGenerationStartRequest request,
                                                     ImageGenerationCancellationSignal cancellationSignal,
                                                     Consumer<ImageGenerationStreamEvent> consumer) {
                forwarded.set(cancellationSignal);
                consumer.accept(artifactEvent(request.getExecutionId()));
                return completed(request.getExecutionId());
            }
        };
        ImageWorkbenchCancellationHandle handle = new ImageWorkbenchCancellationHandle("exec-kernel-1");
        ImageGenerationStartRequest request = ImageGenerationStartRequest.fromArguments(
                Map.of("prompt", "生成海报"), "exec-kernel-1").withResolvedInputs(List.of(), List.of());

        ImageGenerationFinalResult result = new DefaultImageGenerationExecutionKernel(client)
                .execute("http://unused", "/unused", request, handle, event -> { });

        Assert.assertSame(handle, forwarded.get());
        Assert.assertEquals("completed", result.getStatus());
    }

    private static void saveRunningExecution(
            InMemoryImageGenerationExecutionRepository repository,
            String executionId,
            String sessionId,
            String source
    ) {
        Instant now = Instant.now();
        repository.save(ImageGenerationExecutionEntity.builder()
                .imageGenerationExecutionId(executionId)
                .executionSource(source)
                .sessionId(sessionId)
                .generationMode("images")
                .requestedOutputCount(1)
                .generatedOutputCount(0)
                .referenceArtifactCount(0)
                .maskArtifactCount(0)
                .usedFallback(false)
                .status(ImageWorkbenchStatuses.RUNNING)
                .startedAt(now)
                .versionNo(0L)
                .createdAt(now)
                .updatedAt(now)
                .build());
    }

    private static void assertNotFound(Runnable action) {
        try {
            action.run();
            Assert.fail("必须统一按不存在返回 404 语义");
        } catch (ResourceAccessDeniedException exception) {
            Assert.assertEquals("RESOURCE_NOT_FOUND", exception.getCode());
        }
    }

    private static void await(CountDownLatch latch) {
        try {
            latch.await(5, TimeUnit.SECONDS);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
        }
    }

    private static ImageWorkbenchGenerationCommand command(String sessionId, String executionId) {
        return ImageWorkbenchGenerationCommand.builder()
                .sessionId(sessionId)
                .executionId(executionId)
                .prompt("生成一张海报")
                .mode("images")
                .count(1)
                .references(List.of())
                .masks(List.of())
                .build();
    }

    private static ImageGenerationStreamEvent artifactEvent(String executionId) {
        ImageGenerationStreamEvent event = new ImageGenerationStreamEvent();
        event.setSchemaVersion("image_generation_progress_event.v1");
        event.setEventId("evt-artifact-1");
        event.setExecutionId(executionId);
        event.setSequence(1);
        event.setPhase("artifact_created");
        event.setStatus("running");
        event.setOccurredAt(Instant.now());
        event.setSummary("artifact");
        Map<String, Object> data = new LinkedHashMap<>();
        Map<String, Object> artifact = new LinkedHashMap<>();
        artifact.put("artifactId", "output-1");
        data.put("artifact", artifact);
        event.setData(data);
        return event;
    }

    private static ImageGenerationFinalResult completed(String executionId) {
        ImageGenerationFinalResult result = new ImageGenerationFinalResult();
        result.setSchemaVersion("image_generation_result.v1");
        result.setExecutionId(executionId);
        result.setImageExecutionId("python-image-1");
        result.setStatus("completed");
        result.setSummary("图片生成完成");
        result.setMode("images");
        result.setSize("1024x1024");
        result.setRequestedCount(1);
        result.setUsedFallback(false);
        result.setArtifacts(List.of(Map.of("artifactId", "output-1")));
        return result;
    }

    private interface KernelBody {
        ImageGenerationFinalResult execute(
                ImageGenerationStartRequest request,
                ImageGenerationCancellationSignal signal,
                Consumer<ImageGenerationStreamEvent> consumer
        );
    }

    private static ImageGenerationExecutionKernel kernel(KernelBody body) {
        return new ImageGenerationExecutionKernel() {
            @Override
            public ImageGenerationFinalResult execute(
                    String pythonService,
                    String pythonEndpoint,
                    ImageGenerationStartRequest request,
                    Consumer<ImageGenerationStreamEvent> eventConsumer
            ) {
                return body.execute(request, null, eventConsumer);
            }

            @Override
            public ImageGenerationFinalResult execute(
                    String pythonService,
                    String pythonEndpoint,
                    ImageGenerationStartRequest request,
                    ImageGenerationCancellationSignal cancellationSignal,
                    Consumer<ImageGenerationStreamEvent> eventConsumer
            ) {
                return body.execute(request, cancellationSignal, eventConsumer);
            }
        };
    }

    private static final class Fixture {
        private final InMemoryImageGenerationExecutionRepository executions = new InMemoryImageGenerationExecutionRepository();
        private final ImageWorkbenchCancellationRegistry registry = new ImageWorkbenchCancellationRegistry();
        private final ConversationFileSessionService fileSessions = Mockito.mock(ConversationFileSessionService.class);
        private final ImageWorkbenchArtifactService artifactService = Mockito.mock(ImageWorkbenchArtifactService.class);
        private final ImageWorkbenchExecutionService executionService;
        private final ImageWorkbenchGenerationService generationService;
        private final ImageWorkbenchCancellationService cancellationService;

        private Fixture(ImageGenerationExecutionKernel kernel) {
            Mockito.when(artifactService.persistInputs(Mockito.any(), Mockito.any(), Mockito.any()))
                    .thenReturn(new ImageWorkbenchArtifactService.PersistedInputs(List.of(), List.of(), List.of()));
            Mockito.when(artifactService.registerOutput(Mockito.any(), Mockito.any())).thenReturn(OUTPUT);
            executionService = new ImageWorkbenchExecutionService(executions);
            ReactorConfig reactorConfig = new ReactorConfig();
            reactorConfig.setToolConfigMap(
                    "{\"image_generation_tool\":{\"pythonService\":\"http://unused\",\"pythonEndpoint\":\"/unused\"}}");
            generationService = new ImageWorkbenchGenerationService(
                    artifactService, executionService, executions, kernel, reactorConfig, registry);
            cancellationService = new ImageWorkbenchCancellationService(executions, fileSessions, registry);
        }
    }
}
