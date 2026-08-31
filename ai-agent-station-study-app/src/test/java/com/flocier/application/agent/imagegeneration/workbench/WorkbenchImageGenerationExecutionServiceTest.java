package com.flocier.application.agent.imagegeneration.workbench;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollectionFactory;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.ImageGenerationFinalResult;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.ImageGenerationInputArtifactResolver;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.ImageGenerationRuntimeFactService;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.ImageGenerationStreamEvent;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.ImageGenerationTool;
import com.flocier.domain.agent.runtime.artifact.ArtifactRuntimeLedgerRecorder;
import com.flocier.domain.agent.runtime.artifact.ArtifactRuntimeRegistrationService;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentWriteRequest;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.ledger.service.LedgerFactService;
import com.flocier.domain.ledger.service.LedgerRecordingService;
import com.flocier.domain.ledger.service.rich.RichRuntimeProgressRecordingService;
import com.flocier.infrastructure.artifact.LocalArtifactContentStoreBackend;
import com.flocier.infrastructure.artifact.RoutingArtifactContentWriter;
import com.flocier.infrastructure.persistent.memory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.persistent.memory.InMemoryImageGenerationExecutionRepository;
import com.flocier.infrastructure.persistent.memory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.persistent.memory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.persistent.memory.InMemoryRuntimeEventLedgerRepository;
import com.flocier.infrastructure.persistent.memory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.persistent.memory.InMemoryToolInvocationLedgerRepository;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import org.junit.Assert;
import org.junit.Test;
import org.springframework.test.util.ReflectionTestUtils;

/** 工作台必须复用 Run、Artifact 与 Image Rich Tool，不得形成上传后的旁路执行。 */
public class WorkbenchImageGenerationExecutionServiceTest {

    @Test
    public void shouldPersistRestrictedInputsAndExecuteTheSameImageRichTool() throws Exception {
        Fixture fixture = new Fixture();
        WorkbenchImageGenerationExecutionService service = fixture.service();
        WorkbenchImageGenerationPreparedRun prepared = service.prepare(WorkbenchImageGenerationCommand.builder()
                .sessionId("session-1").prompt("把参考图改成雨夜城市").mode("edits").count(1)
                .references(List.of(WorkbenchImageInput.builder().fileName("source.png").declaredMimeType("image/png")
                        .content(png()).build()))
                .masks(List.of()).build());

        service.dispatch(prepared);
        waitForTerminalRun(fixture, prepared.getRunId());

        Assert.assertEquals("COMPLETED", fixture.runs.findByRunId(prepared.getRunId()).orElseThrow().getStatus());
        List<ArtifactLedgerEntity> artifacts = fixture.artifacts.findByRunId(prepared.getRunId());
        Assert.assertEquals(2, artifacts.size());
        ArtifactLedgerEntity input = artifacts.stream().filter(item -> "input".equals(item.getArtifactRole())).findFirst().orElseThrow();
        Assert.assertEquals("internal", input.getVisibility());
        Assert.assertEquals("user_upload", input.getSourceType());
        Assert.assertEquals("image_generation_workbench", input.getSourceName());
        Assert.assertTrue(Files.isRegularFile(fixture.root.resolve(input.getStorageKey())));
        Assert.assertFalse(fixture.capturedArguments.toString().contains("89504e47"));
        Assert.assertEquals(List.of(input.getArtifactId()), fixture.capturedArguments.get("referenceArtifactIds"));
        Assert.assertEquals(prepared.getRunId(), fixture.tools.findByRunId(prepared.getRunId()).get(0).getRunId());
    }

    @Test
    public void shouldRejectSvgOrMismatchedUploadedContentBeforeCreatingRun() throws Exception {
        Fixture fixture = new Fixture();
        WorkbenchImageGenerationExecutionService service = fixture.service();
        try {
            service.prepare(WorkbenchImageGenerationCommand.builder().sessionId("session-1").prompt("draw")
                    .references(List.of(WorkbenchImageInput.builder().fileName("unsafe.svg").declaredMimeType("image/svg+xml")
                            .content("<svg/>".getBytes()).build())).masks(List.of()).build());
            Assert.fail("SVG 上传必须在启动 Run 前被拒绝");
        } catch (IllegalArgumentException expected) {
            Assert.assertTrue(expected.getMessage().contains("仅支持"));
        }
    }

    private static void waitForTerminalRun(Fixture fixture, String runId) throws InterruptedException {
        long deadline = System.currentTimeMillis() + 3000L;
        while (System.currentTimeMillis() < deadline) {
            if (fixture.runs.findByRunId(runId).map(run -> !"RUNNING".equals(run.getStatus())).orElse(false)) return;
            Thread.sleep(20L);
        }
        Assert.fail("工作台 Run 未在预期时间内结束");
    }

    private static byte[] png() {
        return new byte[] {(byte) 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00};
    }

    private static class Fixture {
        final Path root;
        final InMemoryArtifactLedgerRepository artifacts = new InMemoryArtifactLedgerRepository();
        final InMemoryRunLedgerRepository runs = new InMemoryRunLedgerRepository();
        final InMemoryToolInvocationLedgerRepository tools = new InMemoryToolInvocationLedgerRepository();
        final InMemoryRuntimeEventLedgerRepository events = new InMemoryRuntimeEventLedgerRepository();
        final InMemoryImageGenerationExecutionRepository executions = new InMemoryImageGenerationExecutionRepository();
        final Map<String, Object> capturedArguments = new LinkedHashMap<>();
        final ThreadPoolExecutor executor = new ThreadPoolExecutor(0, 1, 0L, TimeUnit.MILLISECONDS,
                new SynchronousQueue<>(), new ThreadPoolExecutor.CallerRunsPolicy());

        Fixture() throws Exception {
            root = Files.createTempDirectory("workbench-image-input-");
        }

        WorkbenchImageGenerationExecutionService service() {
            LedgerRecordingService recording = new LedgerRecordingService(new InMemorySessionLedgerRepository(), runs,
                    new InMemoryLlmInvocationLedgerRepository(), tools, artifacts);
            LedgerFactService facts = new LedgerFactService(recording, null, new RuntimeEventMapper(), ignored -> { });
            ArtifactRuntimeRegistrationService registration = new ArtifactRuntimeRegistrationService(
                    new ArtifactRuntimeLedgerRecorder(recording, new RuntimeEventMapper(), ignored -> { }), artifacts,
                    new RuntimeEventMapper(), ignored -> { });
            ImageGenerationRuntimeFactService imageFacts = new ImageGenerationRuntimeFactService(executions, registration,
                    new RichRuntimeProgressRecordingService(events, ignored -> { }));
            ImageGenerationTool imageTool = new ImageGenerationTool("image_generation_tool", "image", Map.of(), "unused", "/unused",
                    (service, endpoint, request, consumer) -> {
                        capturedArguments.put("referenceArtifactIds", request.getReferenceArtifactIds());
                        consumer.accept(event(request.getExecutionId(), 1, "inputs_resolved", "running", Map.of()));
                        consumer.accept(event(request.getExecutionId(), 2, "generation_started", "running", Map.of()));
                        consumer.accept(event(request.getExecutionId(), 3, "artifact_created", "running", Map.of("artifact", outputArtifact())));
                        consumer.accept(event(request.getExecutionId(), 4, "completed", "completed", Map.of("generatedCount", 1)));
                        return finalResult(request.getExecutionId());
                    }, new ImageGenerationInputArtifactResolver(artifacts), facts, imageFacts);
            ToolCollectionFactory factory = context -> new ToolCollection(List.of(imageTool));
            WorkbenchImageGenerationExecutionService service = new WorkbenchImageGenerationExecutionService(
                    new RoutingArtifactContentWriter(List.of(new LocalArtifactContentStoreBackend(root.toString()))), recording, facts, factory, executor);
            ReflectionTestUtils.setField(service, "writeStorageType", "local_artifact_storage");
            ReflectionTestUtils.setField(service, "writePrefix", "");
            return service;
        }

        private ImageGenerationStreamEvent event(String executionId, int sequence, String phase, String status, Map<String, Object> data) {
            ImageGenerationStreamEvent event = new ImageGenerationStreamEvent();
            event.setSchemaVersion("image_generation_progress_event.v1");
            event.setExecutionId(executionId); event.setEventId("event-" + sequence); event.setSequence(sequence);
            event.setPhase(phase); event.setStatus(status); event.setOccurredAt(Instant.now()); event.setSummary(phase);
            event.setData(new LinkedHashMap<>(data));
            return event;
        }

        private Map<String, Object> outputArtifact() {
            return Map.ofEntries(
                    Map.entry("schemaVersion", "image_generation_artifact.v1"), Map.entry("artifactId", "output-1"),
                    Map.entry("name", "output.png"), Map.entry("artifactType", "image"), Map.entry("artifactRole", "output"),
                    Map.entry("visibility", "visible"), Map.entry("sourceType", "python_artifact"),
                    Map.entry("sourceName", "image_generation_tool"), Map.entry("fileName", "output.png"),
                    Map.entry("storageType", "local_artifact_storage"), Map.entry("storageKey", "private/output.png"),
                    Map.entry("storageRef", "private/output.png"), Map.entry("mimeType", "image/png"), Map.entry("fileSize", 12),
                    Map.entry("fileHash", "sha256:output"), Map.entry("contentSummary", "已生成图片"),
                    Map.entry("metadata", Map.of("preview", Map.of("kind", "image", "schemaVersion", "v1")))
            );
        }

        private ImageGenerationFinalResult finalResult(String executionId) {
            ImageGenerationFinalResult result = new ImageGenerationFinalResult();
            result.setSchemaVersion("image_generation_result.v1"); result.setExecutionId(executionId); result.setImageExecutionId("python-1");
            result.setStatus("completed"); result.setSummary("图片生成完成"); result.setMode("edits"); result.setRequestedCount(1);
            result.setArtifacts(List.of(outputArtifact()));
            return result;
        }
    }
}
