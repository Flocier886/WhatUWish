package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.ledger.service.replay.artifact.ArtifactReplayResolver;
import com.flocier.types.artifact.model.ArtifactAccessState;
import com.flocier.domain.agent.artifact.content.ArtifactContentLocator;
import com.flocier.domain.agent.artifact.content.ArtifactContentStore;
import com.flocier.types.artifact.exception.ArtifactContentStoreException;
import com.flocier.domain.agent.artifact.content.ArtifactStoredContent;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.LlmInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.model.execution.ExecutionLedgerView;
import com.flocier.domain.agent.ledger.model.execution.ToolLlmAssociation;
import com.flocier.domain.agent.ledger.model.replay.ArtifactReplayEntry;
import com.flocier.domain.agent.ledger.model.replay.CompletedReplayEntry;
import com.flocier.domain.agent.ledger.model.replay.LlmReplayEntry;
import com.flocier.domain.agent.ledger.model.replay.RunReplayTimeline;
import com.flocier.domain.agent.ledger.model.replay.ToolReplayEntry;
import com.flocier.domain.agent.runtime.event.ArtifactCreatedPayload;
import com.flocier.domain.agent.runtime.event.LlmResponsePayload;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeReplayEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeReplayProjection;
import com.flocier.domain.agent.runtime.event.ToolResultPayload;
import com.flocier.domain.agent.runtime.event.ToolStartedPayload;
import com.flocier.domain.agent.ledger.service.ExecutionLedgerReadService;
import com.flocier.domain.agent.ledger.service.ExecutionReplayService;
import com.flocier.domain.agent.ledger.service.replay.DefaultToolReplayProjector;
import com.flocier.domain.agent.ledger.service.replay.ReplayProjector;
import com.flocier.domain.agent.ledger.service.replay.ToolReplayProjectorRegistry;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import org.junit.Assert;
import org.junit.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;

public class ExecutionLedgerReadAndReplayTest {

    @Test
    public void shouldReadPersistedInferredAndOrphanToolAssociationsInStableOrder() {
        Fixture fixture = new Fixture();
        fixture.runRepository.save(run("run-association"));
        fixture.llmRepository.save(llm("llm-parent", "run-association", "call-inferred"));
        fixture.toolRepository.save(tool("tool-persisted", "run-association", "call-persisted", "llm-parent", 1));
        fixture.toolRepository.save(tool("tool-inferred", "run-association", "call-inferred", null, 2));
        fixture.toolRepository.save(tool("tool-orphan", "run-association", "call-orphan", null, 3));

        ExecutionLedgerView view = fixture.readService.readRun("run-association");

        Assert.assertEquals(1, view.getRuns().size());
        Assert.assertEquals(2, view.getRuns().get(0).getLlmCycles().get(0).getToolInvocations().size());
        Assert.assertEquals(ToolLlmAssociation.PERSISTED,
                view.getRuns().get(0).getLlmCycles().get(0).getToolInvocations().get(0).getAssociation());
        Assert.assertEquals(ToolLlmAssociation.INFERRED,
                view.getRuns().get(0).getLlmCycles().get(0).getToolInvocations().get(1).getAssociation());
        Assert.assertEquals(1, view.getRuns().get(0).getOrphanToolInvocations().size());
        Assert.assertEquals(ToolLlmAssociation.ORPHAN,
                view.getRuns().get(0).getOrphanToolInvocations().get(0).getAssociation());
    }

    @Test
    public void shouldProjectVisibleArtifactWithoutReadingArtifactBody() {
        Fixture fixture = new Fixture();
        fixture.runRepository.save(run("run-replay"));
        fixture.llmRepository.save(llm("llm-replay", "run-replay", "call-replay"));
        fixture.toolRepository.save(tool("tool-replay", "run-replay", "call-replay", "llm-replay", 0));
        fixture.artifactRepository.save(ArtifactLedgerEntity.builder()
                .artifactId("artifact-replay")
                .runId("run-replay")
                .toolInvocationId("tool-replay")
                .toolCallId("call-replay")
                .artifactRole("output")
                .visibility("visible")
                .artifactType("file")
                .artifactName("result.txt")
                .storageType("file_ref")
                .storageRef("D:/artifacts/result.txt")
                .contentSummary("可按需读取的结果文件")
                .createdAt(Instant.now())
                .build());

        var bundle = fixture.replayService.replayRun("run-replay");

        Assert.assertTrue(bundle.getEntries().stream().anyMatch(ToolReplayEntry.class::isInstance));
        Assert.assertTrue(bundle.getEntries().stream().filter(ArtifactReplayEntry.class::isInstance)
                .map(ArtifactReplayEntry.class::cast).anyMatch(item -> "artifact-replay".equals(item.getArtifactId())));
        ArtifactReplayEntry legacyStep = bundle.getEntries().stream().filter(ArtifactReplayEntry.class::isInstance)
                .map(ArtifactReplayEntry.class::cast)
                .filter(item -> "artifact-replay".equals(item.getArtifactId()))
                .findFirst().orElseThrow();
        Assert.assertNull("工具调用无 stepNo 时不得伪造", legacyStep.getStepNo());
        Assert.assertTrue(bundle.getEntries().stream().anyMatch(CompletedReplayEntry.class::isInstance));
    }

    @Test
    public void shouldPropagateLinkedToolStepNoToReplayArtifactAndRuntimeEvent() {
        Fixture fixture = new Fixture();
        RunLedgerEntity run = run("run-artifact-step");
        fixture.runRepository.save(run);
        fixture.llmRepository.save(llm("llm-artifact-step", "run-artifact-step", "call-artifact-step"));
        fixture.toolRepository.save(tool("tool-artifact-step", "run-artifact-step",
                "call-artifact-step", "llm-artifact-step", 0).toBuilder().stepNo(7).build());
        fixture.artifactRepository.save(ArtifactLedgerEntity.builder()
                .artifactId("artifact-step")
                .runId("run-artifact-step")
                .toolInvocationId("tool-artifact-step")
                .toolCallId("call-artifact-step")
                .artifactRole("output")
                .visibility("visible")
                .artifactType("file")
                .artifactName("step.txt")
                .fileName("step.txt")
                .storageType("file_ref")
                .storageKey("tests/step.txt")
                .contentSummary("带步骤号的产物")
                .createdAt(Instant.now())
                .build());

        RunReplayTimeline timeline = fixture.replayService.replayRun("run-artifact-step");
        ArtifactReplayEntry artifact = timeline.getEntries().stream()
                .filter(ArtifactReplayEntry.class::isInstance)
                .map(ArtifactReplayEntry.class::cast)
                .filter(item -> "artifact-step".equals(item.getArtifactId()))
                .findFirst()
                .orElseThrow();
        Assert.assertEquals(Integer.valueOf(7), artifact.getStepNo());

        RuntimeReplayProjection projection = new RuntimeReplayEventMapper().project(run, timeline);
        ArtifactCreatedPayload replayArtifact = projection.getEvents().stream()
                .filter(event -> event.getEventType() == com.flocier.domain.agent.runtime.event.RuntimeEventType.ARTIFACT_CREATED)
                .map(RuntimeEvent::getPayload)
                .filter(ArtifactCreatedPayload.class::isInstance)
                .map(ArtifactCreatedPayload.class::cast)
                .filter(item -> "artifact-step".equals(item.getArtifactId()))
                .findFirst()
                .orElseThrow();
        Assert.assertEquals(Integer.valueOf(7), replayArtifact.getView().getProvenance().getStepNo());
    }

    @Test
    public void shouldKeepLiveAndReplayStepCountAlignedForSameRun() {
        Fixture fixture = new Fixture();
        RunLedgerEntity run = run("run-step-no");
        fixture.runRepository.save(run);
        Instant now = Instant.now();
        LlmInvocationLedgerEntity llm = LlmInvocationLedgerEntity.builder()
                .llmInvocationId("llm-step-no").runId("run-step-no").sessionId("session-replay")
                .stepNo(13).model("gpt-test").scene("react").responseSummary("模型完成第 13 步")
                .startedAt(now).finishedAt(now).createdAt(now).updatedAt(now).build();
        fixture.llmRepository.save(llm);
        ToolInvocationLedgerEntity tool = ToolInvocationLedgerEntity.builder()
                .toolInvocationId("tool-step-no").runId("run-step-no").sessionId("session-replay")
                .toolCallId("call-step-no").llmInvocationId("llm-step-no").dispatchOrder(0)
                .stepNo(13).toolName("test_tool").status("SUCCESS")
                .requestPayloadJson("{\"arguments\":{}}")
                .responsePayloadJson("{\"llmObservation\":\"done\"}")
                .startedAt(now).finishedAt(now).createdAt(now).updatedAt(now).build();
        fixture.toolRepository.save(tool);

        RuntimeEventMapper liveMapper = new RuntimeEventMapper();
        LlmResponsePayload liveLlm = (LlmResponsePayload) liveMapper.llmResponse(llm, "done").getPayload();
        ToolResultPayload liveResult = (ToolResultPayload) liveMapper.toolResult(tool, null).getPayload();
        int liveStepCount = maxStepNo(liveLlm.getStepNo(), liveResult.getStepNo());

        RunReplayTimeline replayTimeline = fixture.replayService.replayRun("run-step-no");
        LlmReplayEntry replayLlm = replayTimeline.getEntries().stream()
                .filter(LlmReplayEntry.class::isInstance)
                .map(LlmReplayEntry.class::cast)
                .findFirst()
                .orElseThrow();
        Assert.assertEquals(13, replayLlm.getStepNo().intValue());

        RuntimeReplayProjection replay = new RuntimeReplayEventMapper().project(run, replayTimeline);
        LlmResponsePayload replayLlmPayload = replay.getEvents().stream()
                .filter(event -> event.getEventType() == com.flocier.domain.agent.runtime.event.RuntimeEventType.LLM_RESPONSE)
                .map(RuntimeEvent::getPayload)
                .filter(LlmResponsePayload.class::isInstance)
                .map(LlmResponsePayload.class::cast)
                .findFirst()
                .orElseThrow();
        Assert.assertNotNull("回放 LLM_RESPONSE.payload.stepNo 不得为空", replayLlmPayload.getStepNo());
        Assert.assertEquals(13, replayLlmPayload.getStepNo().intValue());

        int replayStepCount = replay.getEvents().stream()
                .map(RuntimeEvent::getPayload)
                .mapToInt(payload -> {
                    if (payload instanceof LlmResponsePayload item) return item.getStepNo() == null ? 0 : item.getStepNo();
                    if (payload instanceof ToolStartedPayload item) return item.getStepNo() == null ? 0 : item.getStepNo();
                    if (payload instanceof ToolResultPayload item) return item.getStepNo() == null ? 0 : item.getStepNo();
                    return 0;
                })
                .max()
                .orElse(0);
        Assert.assertEquals("同一 Run 的 Live/Replay stepCount 必须一致", liveStepCount, replayStepCount);
        Assert.assertEquals(13, replayStepCount);
    }

    @Test
    public void shouldProjectSkippedToolAsPartialSuccessInLiveAndReplay() {
        Fixture fixture = new Fixture();
        RunLedgerEntity run = run("run-skipped");
        fixture.runRepository.save(run);
        fixture.llmRepository.save(llm("llm-skipped", "run-skipped", "call-skipped"));
        Instant now = Instant.now();
        ToolInvocationLedgerEntity skipped = ToolInvocationLedgerEntity.builder()
                .toolInvocationId("tool-skipped").runId("run-skipped").sessionId("session-replay")
                .toolCallId("call-skipped").llmInvocationId("llm-skipped").dispatchOrder(0)
                .stepNo(1).toolName("web_search").status("skipped")
                .errorCode("research_phase_closed").errorMessage("研究阶段已收口，工具已跳过。")
                .requestPayloadJson("{\"arguments\":{\"query\":\"test\"}}")
                .responsePayloadJson("{\"llmObservation\":\"status=skipped\\n原因：研究阶段已收口\"}")
                .ext(Map.of("resultSummary", "已跳过：研究阶段已收口"))
                .startedAt(now).finishedAt(now).createdAt(now).updatedAt(now).build();
        fixture.toolRepository.save(skipped);

        ToolResultPayload live = (ToolResultPayload) new RuntimeEventMapper().toolResult(skipped, null).getPayload();
        Assert.assertEquals("PARTIAL_SUCCESS", live.getStatus());
        Assert.assertTrue(live.getResultSummary().startsWith("已跳过"));

        RuntimeReplayProjection replay = new RuntimeReplayEventMapper()
                .project(run, fixture.replayService.replayRun("run-skipped"));
        ToolResultPayload replayResult = replay.getEvents().stream()
                .filter(event -> event.getEventType() == com.flocier.domain.agent.runtime.event.RuntimeEventType.TOOL_RESULT)
                .map(RuntimeEvent::getPayload)
                .filter(ToolResultPayload.class::isInstance)
                .map(ToolResultPayload.class::cast)
                .findFirst()
                .orElseThrow();

        Assert.assertNotEquals("FAILED", replayResult.getStatus());
        Assert.assertEquals(live.getStatus(), replayResult.getStatus());
        Assert.assertTrue(replayResult.getResultSummary().startsWith("已跳过"));
        Assert.assertNull(replayResult.getErrorCode());
        Assert.assertNull(replayResult.getErrorMessage());
    }

    private static int maxStepNo(Integer... values) {
        int max = 0;
        for (Integer value : values) {
            if (value != null) {
                max = Math.max(max, value);
            }
        }
        return max;
    }

    @Test
    public void shouldKeepSoftDeletedArtifactAsUnavailableReplayFact() {
        Fixture fixture = new Fixture();
        fixture.runRepository.save(run("run-deleted-replay"));
        fixture.artifactRepository.save(ArtifactLedgerEntity.builder()
                .artifactId("artifact-deleted-replay")
                .runId("run-deleted-replay")
                .artifactRole("output")
                .visibility("visible")
                .artifactType("file")
                .artifactName("deleted.md")
                .fileName("deleted.md")
                .mimeType("text/markdown")
                .storageType("file_ref")
                .storageRef("D:/artifacts/deleted.md")
                .deleted(1)
                .createdAt(Instant.now())
                .build());

        ArtifactReplayEntry artifact = fixture.replayService.replayRun("run-deleted-replay").getEntries().stream()
                .filter(ArtifactReplayEntry.class::isInstance)
                .map(ArtifactReplayEntry.class::cast)
                .findFirst()
                .orElseThrow();

        Assert.assertEquals("artifact-deleted-replay", artifact.getArtifactId());
        Assert.assertEquals(ArtifactAccessState.NOT_FOUND.name(), artifact.getAccessState());
        Assert.assertFalse(artifact.isPreviewSupported());
        Assert.assertFalse(artifact.isDownloadSupported());
    }

    @Test
    public void shouldKeepPhysicallyUnavailableArtifactAsUnavailableReplayFact() {
        Fixture fixture = new Fixture();
        fixture.runRepository.save(run("run-missing-replay"));
        fixture.artifactRepository.save(ArtifactLedgerEntity.builder()
                .artifactId("artifact-missing-replay")
                .runId("run-missing-replay")
                .artifactRole("output")
                .visibility("visible")
                .artifactType("image")
                .artifactName("missing.png")
                .fileName("missing.png")
                .mimeType("image/png")
                .storageType("s3")
                .storageKey("missing/replay.png")
                .storageRef("missing/replay.png")
                .metadataJson("{\"preview\":{\"kind\":\"image\",\"schemaVersion\":\"v1\"}}")
                .createdAt(Instant.now())
                .build());

        ArtifactReplayEntry artifact = fixture.replayService.replayRun("run-missing-replay").getEntries().stream()
                .filter(ArtifactReplayEntry.class::isInstance)
                .map(ArtifactReplayEntry.class::cast)
                .findFirst()
                .orElseThrow();

        Assert.assertEquals(ArtifactAccessState.UNAVAILABLE.name(), artifact.getAccessState());
        Assert.assertFalse(artifact.isPreviewSupported());
        Assert.assertFalse(artifact.isDownloadSupported());
    }

    private static RunLedgerEntity run(String runId) {
        Instant now = Instant.now();
        return RunLedgerEntity.builder().runId(runId).sessionId("session-replay").status("COMPLETED")
                .summary("已完成，产物见 artifact").startedAt(now).finishedAt(now).createdAt(now).updatedAt(now).build();
    }

    private static LlmInvocationLedgerEntity llm(String id, String runId, String declaredToolCallId) {
        Instant now = Instant.now();
        return LlmInvocationLedgerEntity.builder().llmInvocationId(id).runId(runId).sessionId("session-replay")
                .responseSummary("模型决定调用工具")
                .responsePayloadJson("{\"metadata\":{\"toolCalls\":[{\"id\":\"" + declaredToolCallId + "\"}]}}")
                .startedAt(now).finishedAt(now).createdAt(now).updatedAt(now).build();
    }

    private static ToolInvocationLedgerEntity tool(String id, String runId, String callId, String parentId, int dispatchOrder) {
        Instant now = Instant.now();
        return ToolInvocationLedgerEntity.builder().toolInvocationId(id).runId(runId).sessionId("session-replay")
                .toolCallId(callId).llmInvocationId(parentId).dispatchOrder(dispatchOrder).toolName("test_tool")
                .status("SUCCESS").requestPayloadJson("{\"arguments\":{\"query\":\"test\"}}")
                .responsePayloadJson("{\"llmObservation\":\"工具已完成\"}")
                .startedAt(now).finishedAt(now).createdAt(now).updatedAt(now).build();
    }

    private static class Fixture {
        private final InMemoryRunLedgerRepository runRepository = new InMemoryRunLedgerRepository();
        private final InMemoryLlmInvocationLedgerRepository llmRepository = new InMemoryLlmInvocationLedgerRepository();
        private final InMemoryToolInvocationLedgerRepository toolRepository = new InMemoryToolInvocationLedgerRepository();
        private final InMemoryArtifactLedgerRepository artifactRepository = new InMemoryArtifactLedgerRepository();
        private final ExecutionLedgerReadService readService = new ExecutionLedgerReadService(
                runRepository, llmRepository, toolRepository, artifactRepository);
        private final DefaultToolReplayProjector defaultProjector = new DefaultToolReplayProjector();
        private final ArtifactContentStore artifactContentStore = new ArtifactContentStore() {
            @Override
            public ArtifactStoredContent inspect(ArtifactContentLocator locator) {
                if (locator == null || locator.preferredKey().startsWith("missing/")) {
                    throw new ArtifactContentStoreException("ARTIFACT_UNAVAILABLE");
                }
                return new ArtifactStoredContent(1L);
            }

            @Override
            public java.io.InputStream openDownload(ArtifactContentLocator locator) {
                throw new UnsupportedOperationException("不应在回放阶段读取 Artifact 内容");
            }

            @Override
            public byte[] readPreview(ArtifactContentLocator locator, int maxBytes) {
                throw new UnsupportedOperationException("不应在回放阶段读取 Artifact 内容");
            }
        };
        private final ReplayProjector replayProjector = new ReplayProjector(
                new ToolReplayProjectorRegistry(List.of(defaultProjector), defaultProjector), new ArtifactReplayResolver(),
                artifactContentStore);
        private final ExecutionReplayService replayService = new ExecutionReplayService(readService, replayProjector);
    }
}
