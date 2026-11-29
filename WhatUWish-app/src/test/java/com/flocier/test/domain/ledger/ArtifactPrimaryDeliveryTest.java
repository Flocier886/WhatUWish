package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeBinding;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeDescriptor;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeSource;
import com.flocier.domain.agent.runtime.artifact.selection.ArtifactSelectionResult;
import com.flocier.domain.agent.runtime.event.RunCompletedPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import org.junit.Assert;
import org.junit.Test;

import java.time.Instant;
import java.util.List;

public class ArtifactPrimaryDeliveryTest {

    @Test
    public void shouldTakeFirstSelectedArtifactAsPrimary() {
        ArtifactSelectionResult selection = ArtifactSelectionResult.builder()
                .summaryText("done")
                .fileList(List.of(binding("art_01"), binding("art_02")))
                .explicitSelection(true)
                .build();

        Assert.assertEquals("art_01", selection.primaryArtifactId());
    }

    @Test
    public void shouldReturnNullPrimaryWhenNothingWasDelivered() {
        ArtifactSelectionResult selection = ArtifactSelectionResult.builder()
                .summaryText("done").fileList(List.of()).explicitSelection(false).build();

        Assert.assertNull(selection.primaryArtifactId());
        Assert.assertNull(ArtifactSelectionResult.builder().summaryText("done").build().primaryArtifactId());
    }

    @Test
    public void shouldPublishPrimaryArtifactIdOnCompletedRunAndKeepLegacyOverloadNull() {
        RunLedgerEntity run = RunLedgerEntity.builder().runId("run-1").sessionId("session-1")
                .requestId("request-1").agentId("agent-1").status("COMPLETED")
                .summary("done").startedAt(Instant.EPOCH).finishedAt(Instant.EPOCH).build();

        RunCompletedPayload withPrimary = (RunCompletedPayload) new RuntimeEventMapper()
                .runFinished(run, List.of("art_01"), "art_01").getPayload();
        RunCompletedPayload legacy = (RunCompletedPayload) new RuntimeEventMapper()
                .runFinished(run, List.of("art_01")).getPayload();

        Assert.assertEquals("art_01", withPrimary.getPrimaryArtifactId());
        Assert.assertNull(legacy.getPrimaryArtifactId());
    }

    @Test
    public void shouldNotAttachPrimaryToFailedOrWaitingRuns() {
        RunLedgerEntity failed = RunLedgerEntity.builder().runId("run-f").sessionId("session-1")
                .requestId("request-1").agentId("agent-1").status("FAILED")
                .errorMessage("boom").startedAt(Instant.EPOCH).finishedAt(Instant.EPOCH).build();

        Assert.assertFalse(new RuntimeEventMapper().runFinished(failed, List.of("art_01"), "art_01")
                .getPayload() instanceof RunCompletedPayload);
    }

    private ArtifactRuntimeBinding binding(String artifactId) {
        return ArtifactRuntimeBinding.builder()
                .source(ArtifactRuntimeSource.builder().runId("run-1").sessionId("session-1")
                        .requestId("request-1").toolCallId("call-1").toolName("tool").build())
                .descriptor(ArtifactRuntimeDescriptor.builder().artifactId(artifactId)
                        .name("file.md").fileName("file.md").artifactType("file")
                        .artifactRole("output").visibility("visible").build())
                .build();
    }
}
