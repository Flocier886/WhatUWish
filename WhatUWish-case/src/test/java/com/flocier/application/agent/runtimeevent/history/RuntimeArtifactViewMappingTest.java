package com.flocier.application.agent.runtimeevent.history;

import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.replay.ArtifactReplayEntry;
import com.flocier.domain.agent.ledger.model.replay.CompletedReplayEntry;
import com.flocier.domain.agent.ledger.model.replay.ReplayEntryMetadata;
import com.flocier.domain.agent.ledger.model.replay.RunReplayTimeline;
import com.flocier.domain.agent.runtime.event.ArtifactCreatedPayload;
import com.flocier.domain.agent.runtime.event.RunCompletedPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.RuntimeReplayEventMapper;
import com.flocier.types.artifact.model.ArtifactAccessState;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class RuntimeArtifactViewMappingTest {

    @Test
    void liveAndReplayShareViewFieldsButLivePrimaryStaysUnknown() {
        ArtifactLedgerEntity ledger = ledger("a-1", "report.md", "report", "text/markdown");
        ledger.setMetadataJson("{\"relativePath\":\"outputs/report.md\","
                + "\"preview\":{\"kind\":\"markdown\",\"schemaVersion\":\"v1\"}}");
        ArtifactCreatedPayload live = (ArtifactCreatedPayload) new RuntimeEventMapper()
                .artifactCreated(ledger, "agent-1").getPayload();

        ArtifactReplayEntry entry = replayEntry("a-1", "report.md", "report", "text/markdown",
                ArtifactAccessState.AVAILABLE, ArtifactPreviewDescriptor.markdownV1(), "outputs/report.md");
        ArtifactCreatedPayload replay = (ArtifactCreatedPayload) new RuntimeReplayEventMapper().project(run("COMPLETED"),
                timeline(entry, new CompletedReplayEntry(metadata("final:run-1", 2), "done", "explicit", "a-1")))
                .getEvents().get(0).getPayload();

        assertEquals(live.getView().getArtifactId(), replay.getView().getArtifactId());
        assertEquals(live.getView().getName(), replay.getView().getName());
        assertEquals(live.getView().getArtifactType(), replay.getView().getArtifactType());
        assertEquals(live.getView().getMimeType(), replay.getView().getMimeType());
        assertEquals(live.getView().getSize(), replay.getView().getSize());
        assertEquals(live.getView().getAccess().getState(), replay.getView().getAccess().getState());
        assertEquals(live.getView().getPreview().getKind(), replay.getView().getPreview().getKind());
        assertEquals(live.getView().getCapabilities().isPreview(), replay.getView().getCapabilities().isPreview());
        assertEquals(live.getView().getCapabilities().isDownload(), replay.getView().getCapabilities().isDownload());
        assertEquals(live.getView().getRelativePath(), replay.getView().getRelativePath());
        assertNull(live.getView().getPrimary());
        assertEquals(Boolean.TRUE, replay.getView().getPrimary());
        assertEquals("outputs/report.md", replay.getView().getRelativePath());
    }

    @Test
    void completedPayloadCarriesExactlyOneReplayPrimary() {
        ArtifactReplayEntry first = replayEntry("a-1", "report.md", "report", "text/markdown",
                ArtifactAccessState.AVAILABLE, ArtifactPreviewDescriptor.markdownV1(), "outputs/report.md");
        ArtifactReplayEntry second = replayEntry("a-2", "chart.png", "image", "image/png",
                ArtifactAccessState.AVAILABLE, ArtifactPreviewDescriptor.imageV1(), "outputs/chart.png");
        RunReplayTimeline timeline = timeline(first, second,
                new CompletedReplayEntry(metadata("final:run-1", 3), "done", "explicit", "a-1"));

        List<RuntimeEvent> events = new RuntimeReplayEventMapper().project(run("COMPLETED"), timeline).getEvents();

        ArtifactCreatedPayload firstView = (ArtifactCreatedPayload) events.get(0).getPayload();
        ArtifactCreatedPayload secondView = (ArtifactCreatedPayload) events.get(1).getPayload();
        RunCompletedPayload completed = (RunCompletedPayload) events.get(2).getPayload();
        assertEquals(Boolean.TRUE, firstView.getView().getPrimary());
        assertEquals(Boolean.FALSE, secondView.getView().getPrimary());
        assertEquals("a-1", completed.getPrimaryArtifactId());
        assertTrue(events.stream().filter(event -> event.getEventType() == RuntimeEventType.RUN_COMPLETED)
                .count() == 1);
    }

    @Test
    void deletedArtifactReplayKeepsIdentityButPublicJsonHasNoStorageFields() {
        ArtifactReplayEntry deleted = new ArtifactReplayEntry(
                new ReplayEntryMetadata("artifact:a-del", 1, Instant.EPOCH, "run-1", false),
                null, "tool-1", "a-del", "deleted.md", "report", "text/markdown", 12L,
                "historical fact", "visible", "tool-1", "deep_search_tool",
                ArtifactAccessState.NOT_FOUND.name(), false, false, null,
                "report", "deep_search_tool", "call-1", null);
        RunReplayTimeline timeline = timeline(deleted,
                new CompletedReplayEntry(metadata("final:run-1", 2), "done", "fallback", "a-del"));

        ArtifactCreatedPayload payload = (ArtifactCreatedPayload) new RuntimeReplayEventMapper()
                .project(run("COMPLETED"), timeline).getEvents().get(0).getPayload();

        assertEquals("NOT_FOUND", payload.getView().getAccess().getState());
        assertEquals("DELETED", payload.getView().getAccess().getMissingReason());
        assertNull(payload.getView().getPreview());
        assertFalse(payload.getView().getCapabilities().isPreview());
        assertFalse(payload.getView().getCapabilities().isDownload());

        String json = JSON.toJSONString(payload);
        assertTrue(json.contains("\"view\""));
        assertFalse(json.contains("storageKey"));
        assertFalse(json.contains("storageRef"));
        assertFalse(json.contains("private/artifacts"));
        assertFalse(json.contains("downloadUrl"));
        assertFalse(json.contains("previewUrl"));
    }

    @Test
    void liveAndReplayUseSameReferenceWhenSourceIdDiffersFromArtifactId() {
        ArtifactLedgerEntity ledger = ledger("a-1", "report.md", "report", "text/markdown");
        ledger.setSourceId("call-01");
        ArtifactCreatedPayload live = (ArtifactCreatedPayload) new RuntimeEventMapper()
                .artifactCreated(ledger, "agent-1").getPayload();

        ArtifactReplayEntry entry = new ArtifactReplayEntry(
                metadata("artifact:a-1", 1), "llm-1", "tool-1", "a-1", "report.md", "report",
                "text/markdown", 128L, "safe summary", "visible", "tool-1", "deep_search_tool",
                ArtifactAccessState.AVAILABLE.name(), true, true, ArtifactPreviewDescriptor.markdownV1(),
                "report", "deep_search_tool", "call-1", null, "call-01");
        ArtifactCreatedPayload replay = (ArtifactCreatedPayload) new RuntimeReplayEventMapper()
                .project(run("COMPLETED"), timeline(entry,
                        new CompletedReplayEntry(metadata("final:run-1", 2), "done", "explicit", "a-1")))
                .getEvents().get(0).getPayload();

        assertEquals("call-01", live.getView().getReference());
        assertEquals("call-01", replay.getView().getReference());
        assertEquals("call-01", replay.getReference());
    }

    @Test
    void replayWithoutCompletedEntryFallsBackToFirstAvailableArtifactNotDeletedOne() {
        ArtifactReplayEntry deleted = new ArtifactReplayEntry(
                metadata("artifact:a-del", 1), null, "tool-1", "a-del", "deleted.md", "report",
                "text/markdown", 12L, "historical fact", "visible", "tool-1", "deep_search_tool",
                ArtifactAccessState.NOT_FOUND.name(), false, false, null,
                "report", "deep_search_tool", "call-1", null);
        ArtifactReplayEntry available = replayEntry("a-avail", "report.md", "report", "text/markdown",
                ArtifactAccessState.AVAILABLE, ArtifactPreviewDescriptor.markdownV1(), null);

        List<RuntimeEvent> events = new RuntimeReplayEventMapper()
                .project(run("COMPLETED"), timeline(deleted, available)).getEvents();

        assertEquals(Boolean.FALSE, viewFor(events, "a-del").getView().getPrimary());
        assertEquals(Boolean.TRUE, viewFor(events, "a-avail").getView().getPrimary());
        RunCompletedPayload fallback = (RunCompletedPayload) events.stream()
                .filter(event -> event.getEventType() == RuntimeEventType.RUN_COMPLETED)
                .findFirst().orElseThrow().getPayload();
        assertEquals("a-avail", fallback.getPrimaryArtifactId());
    }

    @Test
    void runningOrFailedRunNeverFabricatesReplayPrimary() {
        ArtifactReplayEntry entry = replayEntry("a-1", "report.md", "report", "text/markdown",
                ArtifactAccessState.AVAILABLE, ArtifactPreviewDescriptor.markdownV1(), null);
        RunReplayTimeline timeline = timeline(entry,
                new CompletedReplayEntry(metadata("final:run-1", 2), "done", "explicit", "a-1"));

        ArtifactCreatedPayload running = (ArtifactCreatedPayload) new RuntimeReplayEventMapper()
                .project(run("RUNNING"), timeline).getEvents().get(0).getPayload();
        ArtifactCreatedPayload failed = (ArtifactCreatedPayload) new RuntimeReplayEventMapper()
                .project(run("FAILED"), timeline).getEvents().get(0).getPayload();

        assertNull(running.getView().getPrimary());
        assertNull(failed.getView().getPrimary());
    }

    private ArtifactCreatedPayload viewFor(List<RuntimeEvent> events, String artifactId) {
        return events.stream().filter(event -> event.getEventType() == RuntimeEventType.ARTIFACT_CREATED)
                .map(RuntimeEvent::getPayload).filter(ArtifactCreatedPayload.class::isInstance)
                .map(ArtifactCreatedPayload.class::cast)
                .filter(payload -> artifactId.equals(payload.getArtifactId()))
                .findFirst().orElseThrow();
    }

    private ArtifactLedgerEntity ledger(String id, String name, String type, String mime) {
        return ArtifactLedgerEntity.builder().artifactId(id).runId("run-1").sessionId("session-1")
                .requestId("request-1").toolInvocationId("tool-1").toolCallId("call-1")
                .artifactRole("output").visibility("visible").sourceType("report").sourceId(id)
                .sourceName("deep_search_tool").artifactType(type).artifactName(name).fileName(name)
                .storageType("file_ref").storageKey("private/artifacts/" + name)
                .storageRef("private/artifacts/" + name).contentSummary("safe summary")
                .mimeType(mime).fileSize(128L).deleted(0).createdAt(Instant.EPOCH).build();
    }

    private ArtifactReplayEntry replayEntry(String id, String name, String type, String mime,
                                            ArtifactAccessState accessState,
                                            ArtifactPreviewDescriptor preview, String relativePath) {
        return new ArtifactReplayEntry(new ReplayEntryMetadata("artifact:" + id, 1, Instant.EPOCH, "run-1", false),
                "llm-1", "tool-1", id, name, type, mime, 128L, "safe summary", "visible", "tool-1",
                "deep_search_tool", accessState.name(), preview != null, true, preview,
                "report", "deep_search_tool", "call-1", relativePath);
    }

    private RunReplayTimeline timeline(com.flocier.domain.agent.ledger.model.replay.ReplayTimelineEntry... entries) {
        return RunReplayTimeline.builder().runId("run-1").sessionId("session-1")
                .entries(List.of(entries)).build();
    }

    private ReplayEntryMetadata metadata(String eventId, int sequence) {
        return new ReplayEntryMetadata(eventId, sequence, Instant.EPOCH, "run-1", false);
    }

    private RunLedgerEntity run(String status) {
        return RunLedgerEntity.builder().runId("run-1").sessionId("session-1").requestId("request-1")
                .agentId("react-runtime").status(status).summary("done")
                .startedAt(Instant.EPOCH).finishedAt(Instant.EPOCH).build();
    }
}
