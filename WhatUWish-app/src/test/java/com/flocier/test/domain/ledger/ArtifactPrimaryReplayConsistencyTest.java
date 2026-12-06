package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.artifact.content.ArtifactContentLocator;
import com.flocier.domain.agent.artifact.content.ArtifactContentStore;
import com.flocier.domain.agent.artifact.content.ArtifactStoredContent;
import com.flocier.domain.agent.execute.react.ReactAgentWorkflowExecuteStrategy;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.execution.ExecutionRunView;
import com.flocier.domain.agent.ledger.model.replay.CompletedReplayEntry;
import com.flocier.domain.agent.ledger.model.replay.ReplayTimelineEntry;
import com.flocier.domain.agent.ledger.model.replay.RunReplayTimeline;
import com.flocier.domain.agent.ledger.service.LedgerFactService;
import com.flocier.domain.agent.ledger.service.LedgerQueryService;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.domain.agent.ledger.service.replay.DefaultToolReplayProjector;
import com.flocier.domain.agent.ledger.service.replay.ReplayProjector;
import com.flocier.domain.agent.ledger.service.replay.ToolReplayProjectorRegistry;
import com.flocier.domain.agent.ledger.service.replay.artifact.ArtifactReplayResolver;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.ReactFinalAnswerResolver;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeDescriptor;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeFormatter;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeRegistry;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeSource;
import com.flocier.domain.agent.runtime.artifact.selection.ArtifactSelectionParser;
import com.flocier.domain.agent.runtime.artifact.selection.ArtifactSelectionResult;
import com.flocier.domain.agent.runtime.event.ArtifactCreatedPayload;
import com.flocier.domain.agent.runtime.event.RunCompletedPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.RuntimeReplayEventMapper;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import org.junit.Assert;
import org.junit.Test;

import java.io.InputStream;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public class ArtifactPrimaryReplayConsistencyTest {

    private static final String RUN_ID = "run-primary";
    private static final String SESSION_ID = "session-primary";
    private static final String REQUEST_ID = "request-primary";

    @Test
    public void explicitNonFirstSelectionMustReachReplayAsPrimary() {
        Fixture fixture = new Fixture();
        AgentContext context = fixture.context();
        fixture.factService.recordRunStarted(context, "agent-1", "test");
        fixture.saveArtifact("report", "report.md", "report", "text/markdown",
                "{\"preview\":{\"kind\":\"markdown\",\"schemaVersion\":\"v1\"}}");
        fixture.saveArtifact("chart", "chart.png", "image", "image/png",
                "{\"preview\":{\"kind\":\"image\",\"schemaVersion\":\"v1\"}}");

        // ReAct 终答显式只交付第二个产物；实时与持久化都必须以 chart 为准。
        context.setAttribute(LedgerFactService.PRIMARY_ARTIFACT_ID_ATTRIBUTE, "chart");
        fixture.factService.recordRunFinished(context, "COMPLETED", "done", null, null);

        RunCompletedPayload completed = (RunCompletedPayload) fixture.lastPayload(RuntimeEventType.RUN_COMPLETED);
        Assert.assertEquals("chart", completed.getPrimaryArtifactId());

        RunLedgerEntity persisted = fixture.runRepository.findByRunId(RUN_ID).orElseThrow();
        Assert.assertEquals("chart", persisted.getExt().get(LedgerFactService.PRIMARY_ARTIFACT_ID_ATTRIBUTE));

        List<RuntimeEvent> replay = fixture.replay(persisted);
        assertPrimary(replay, "report", Boolean.FALSE);
        assertPrimary(replay, "chart", Boolean.TRUE);
        Assert.assertEquals("chart", replayPrimary(replay));
    }

    @Test
    public void summaryExplicitSelectionProjectsThroughStrategyToPayload() {
        Fixture fixture = new Fixture();
        AgentContext context = fixture.context();
        fixture.factService.recordRunStarted(context, "agent-1", "test");
        fixture.saveArtifact("report", "report.md", "report", "text/markdown",
                "{\"preview\":{\"kind\":\"markdown\",\"schemaVersion\":\"v1\"}}");
        fixture.saveArtifact("chart", "chart.png", "image", "image/png",
                "{\"preview\":{\"kind\":\"image\",\"schemaVersion\":\"v1\"}}");

        ArtifactRuntimeRegistry registry = new ArtifactRuntimeRegistry();
        ArtifactRuntimeSource source = ArtifactRuntimeSource.builder()
                .runId(RUN_ID).sessionId(SESSION_ID).requestId(REQUEST_ID)
                .toolCallId("call-1").toolName("image_generation_tool").build();
        registry.register(source, descriptor("report", "report.md", "report", "text/markdown"));
        registry.register(source, descriptor("chart", "chart.png", "image", "image/png"));

        // ReAct 实际写出的选择：终答正文 + $$$ + 非首个 artifactKey。
        ArtifactSelectionResult selection = new ArtifactSelectionParser().parse(
                "交付图表。" + ArtifactRuntimeFormatter.ARTIFACT_DELIMITER + "\ncall-1::chart", registry);
        Assert.assertEquals("chart", selection.primaryArtifactId());
        context.setAttribute(ReactFinalAnswerResolver.FINAL_ARTIFACT_SELECTION_KEY, selection);

        // strategy 投影：FINAL_ARTIFACT_SELECTION_KEY -> PRIMARY_ARTIFACT_ID_ATTRIBUTE。
        ReactAgentWorkflowExecuteStrategy.projectPrimaryArtifact(context);
        Assert.assertEquals("chart", context.getAttribute(LedgerFactService.PRIMARY_ARTIFACT_ID_ATTRIBUTE));

        fixture.factService.recordRunFinished(context, "COMPLETED", "done", null, null);

        RunCompletedPayload completed = (RunCompletedPayload) fixture.lastPayload(RuntimeEventType.RUN_COMPLETED);
        Assert.assertEquals("chart", completed.getPrimaryArtifactId());
        RunLedgerEntity persisted = fixture.runRepository.findByRunId(RUN_ID).orElseThrow();
        Assert.assertEquals("chart", persisted.getExt().get(LedgerFactService.PRIMARY_ARTIFACT_ID_ATTRIBUTE));
        assertPrimary(fixture.replay(persisted), "chart", Boolean.TRUE);
    }

    @Test
    public void legacyRunWithoutPersistedPrimaryFallsBackToFirstDeliverable() {
        Fixture fixture = new Fixture();
        AgentContext context = fixture.context();
        fixture.factService.recordRunStarted(context, "agent-1", "test");
        fixture.saveArtifact("report", "report.md", "report", "text/markdown",
                "{\"preview\":{\"kind\":\"markdown\",\"schemaVersion\":\"v1\"}}");
        fixture.saveArtifact("chart", "chart.png", "image", "image/png",
                "{\"preview\":{\"kind\":\"image\",\"schemaVersion\":\"v1\"}}");

        fixture.factService.recordRunFinished(context, "COMPLETED", "done", null, null);

        RunLedgerEntity persisted = fixture.runRepository.findByRunId(RUN_ID).orElseThrow();
        Assert.assertNull(persisted.getExt().get(LedgerFactService.PRIMARY_ARTIFACT_ID_ATTRIBUTE));

        List<RuntimeEvent> replay = fixture.replay(persisted);
        assertPrimary(replay, "report", Boolean.TRUE);
        assertPrimary(replay, "chart", Boolean.FALSE);
        Assert.assertEquals("report", replayPrimary(replay));
    }

    @Test
    public void failedRunDoesNotPersistOrExposePrimary() {
        Fixture fixture = new Fixture();
        AgentContext context = fixture.context();
        fixture.factService.recordRunStarted(context, "agent-1", "test");
        fixture.saveArtifact("report", "report.md", "report", "text/markdown",
                "{\"preview\":{\"kind\":\"markdown\",\"schemaVersion\":\"v1\"}}");

        context.setAttribute(LedgerFactService.PRIMARY_ARTIFACT_ID_ATTRIBUTE, "report");
        fixture.factService.recordRunFinished(context, "FAILED", null, "boom", "boom");

        RunLedgerEntity persisted = fixture.runRepository.findByRunId(RUN_ID).orElseThrow();
        Assert.assertNull(persisted.getExt().get(LedgerFactService.PRIMARY_ARTIFACT_ID_ATTRIBUTE));
        Assert.assertTrue(fixture.lastPayload(RuntimeEventType.RUN_FAILED) != null);
    }

    private static ArtifactRuntimeDescriptor descriptor(String artifactId, String fileName,
                                                        String artifactType, String mimeType) {
        return ArtifactRuntimeDescriptor.builder()
                .artifactId(artifactId).name(fileName).artifactType(artifactType)
                .artifactRole("output").visibility("visible")
                .fileName(fileName).storageKey("artifacts/" + RUN_ID + "/" + fileName)
                .mimeType(mimeType).fileSize(128L).build();
    }

    private void assertPrimary(List<RuntimeEvent> events, String artifactId, Boolean expected) {
        ArtifactCreatedPayload payload = (ArtifactCreatedPayload) events.stream()
                .filter(event -> event.getEventType() == RuntimeEventType.ARTIFACT_CREATED)
                .map(RuntimeEvent::getPayload)
                .filter(ArtifactCreatedPayload.class::isInstance)
                .map(ArtifactCreatedPayload.class::cast)
                .filter(item -> artifactId.equals(item.getArtifactId()))
                .findFirst().orElseThrow();
        Assert.assertEquals(expected, payload.getView().getPrimary());
    }

    private String replayPrimary(List<RuntimeEvent> events) {
        return events.stream()
                .filter(event -> event.getEventType() == RuntimeEventType.RUN_COMPLETED)
                .map(RuntimeEvent::getPayload)
                .filter(RunCompletedPayload.class::isInstance)
                .map(RunCompletedPayload.class::cast)
                .map(RunCompletedPayload::getPrimaryArtifactId)
                .findFirst().orElse(null);
    }

    private static final class Fixture {
        private final InMemorySessionLedgerRepository sessionRepository = new InMemorySessionLedgerRepository();
        private final InMemoryRunLedgerRepository runRepository = new InMemoryRunLedgerRepository();
        private final InMemoryLlmInvocationLedgerRepository llmRepository = new InMemoryLlmInvocationLedgerRepository();
        private final InMemoryToolInvocationLedgerRepository toolRepository = new InMemoryToolInvocationLedgerRepository();
        private final InMemoryArtifactLedgerRepository artifactRepository = new InMemoryArtifactLedgerRepository();
        private final LedgerRecordingService recordingService = new LedgerRecordingService(
                sessionRepository, runRepository, llmRepository, toolRepository, artifactRepository);
        private final LedgerQueryService queryService = new LedgerQueryService(
                sessionRepository, runRepository, llmRepository, toolRepository, artifactRepository);
        private final List<RuntimeEventDraft> published = new ArrayList<>();
        private final LedgerFactService factService = new LedgerFactService(
                recordingService, queryService, new RuntimeEventMapper(), published::add);

        private AgentContext context() {
            AgentContext context = AgentContext.builder()
                    .sessionId(SESSION_ID).requestId(REQUEST_ID).traceId("trace-primary")
                    .currentStep(1).build();
            context.setAttribute("runId", RUN_ID);
            context.setAttribute("agentId", "agent-1");
            return context;
        }

        private void saveArtifact(String artifactId, String fileName, String artifactType, String mimeType,
                                  String metadataJson) {
            artifactRepository.save(ArtifactLedgerEntity.builder()
                    .artifactId(artifactId).runId(RUN_ID).sessionId(SESSION_ID).requestId(REQUEST_ID)
                    .traceId("trace-primary").artifactRole("output").visibility("visible")
                    .sourceType("tool_output").sourceId("call-1").sourceName("image_generation_tool")
                    .artifactType(artifactType).artifactName(fileName).fileName(fileName)
                    .storageType("file_ref").storageKey("artifacts/" + RUN_ID + "/" + fileName)
                    .contentSummary("safe summary").mimeType(mimeType).fileSize(128L)
                    .metadataJson(metadataJson).deleted(0)
                    .createdAt(Instant.EPOCH).updatedAt(Instant.EPOCH)
                    .build());
        }

        private Object lastPayload(RuntimeEventType type) {
            for (int index = published.size() - 1; index >= 0; index--) {
                if (published.get(index).getEventType() == type) {
                    return published.get(index).getPayload();
                }
            }
            return null;
        }

        private List<RuntimeEvent> replay(RunLedgerEntity run) {
            ArtifactContentStore store = new ArtifactContentStore() {
                @Override
                public ArtifactStoredContent inspect(ArtifactContentLocator locator) {
                    return new ArtifactStoredContent(128L);
                }

                @Override
                public InputStream openDownload(ArtifactContentLocator locator) {
                    return InputStream.nullInputStream();
                }

                @Override
                public byte[] readPreview(ArtifactContentLocator locator, int maxBytes) {
                    return new byte[0];
                }
            };
            ReplayProjector projector = new ReplayProjector(
                    new ToolReplayProjectorRegistry(List.of(), new DefaultToolReplayProjector()),
                    new ArtifactReplayResolver(), store);
            ExecutionRunView view = ExecutionRunView.builder()
                    .run(run)
                    .llmCycles(List.of())
                    .orphanToolInvocations(List.of())
                    .unassociatedArtifacts(artifactRepository.findByRunId(RUN_ID))
                    .build();
            RunReplayTimeline timeline = projector.project(view);
            Assert.assertTrue(timeline.getEntries().stream()
                    .filter(CompletedReplayEntry.class::isInstance)
                    .map(CompletedReplayEntry.class::cast)
                    .anyMatch(entry -> entry.getPrimaryArtifactId() != null));
            return new RuntimeReplayEventMapper().project(run, timeline).getEvents();
        }
    }
}
