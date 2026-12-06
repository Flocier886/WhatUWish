package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFile;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFileMapper;
import com.flocier.domain.agent.artifact.view.ArtifactViewFactory;
import com.flocier.domain.agent.artifact.view.ArtifactViewV1;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.replay.ArtifactReplayEntry;
import com.flocier.domain.agent.ledger.model.replay.ReplayEntryMetadata;
import com.flocier.types.artifact.model.ArtifactAccessState;
import org.junit.Assert;
import org.junit.Test;

import java.time.Instant;

/** T-20261205-07 §12：provenance.runTask 在实时与回放投影中都来自 Run 任务文本。 */
public class ArtifactViewProvenanceRunTaskTest {

    @Test
    public void liveViewShouldCarrySanitizedRunTask() {
        ArtifactViewV1 view = ArtifactViewFactory.fromLive(ledger(), delivery(), "artifact-1",
                "整理 1 月发票\u0000\n并生成汇总");

        Assert.assertNotNull(view.getProvenance());
        Assert.assertEquals("整理 1 月发票\n并生成汇总", view.getProvenance().getRunTask());
    }

    @Test
    public void replayViewShouldCarryRunTask() {
        ArtifactReplayEntry entry = new ArtifactReplayEntry(metadata(), "llm-1", "tool-1", "artifact-1",
                "report.docx", "file", "application/octet-stream", 128L, "发票汇总", "visible", "tool-1",
                "code_execution", "AVAILABLE", true, true);
        ArtifactViewV1 view = ArtifactViewFactory.fromReplay(entry,
                ArtifactDeliveryFileMapper.fromReplay(entry), "artifact-1", "artifact-1", "整理 1 月发票");

        Assert.assertEquals("整理 1 月发票", view.getProvenance().getRunTask());
    }

    @Test
    public void runTaskShouldBeTruncatedAndBlankIgnored() {
        String longTask = "任".repeat(2100);
        ArtifactViewV1 view = ArtifactViewFactory.fromLive(ledger(), delivery(), "artifact-1", longTask);

        Assert.assertEquals(2001, view.getProvenance().getRunTask().length());
        Assert.assertTrue(view.getProvenance().getRunTask().endsWith("…"));

        ArtifactViewV1 blank = ArtifactViewFactory.fromLive(ledger(), delivery(), "artifact-1", "   ");
        Assert.assertNull(blank.getProvenance().getRunTask());
    }

    private ArtifactLedgerEntity ledger() {
        return ArtifactLedgerEntity.builder()
                .artifactId("artifact-1").runId("run-1").sessionId("session-1")
                .toolInvocationId("tool-1").toolCallId("call-1")
                .artifactRole("output").visibility("visible")
                .sourceType("code_execution").sourceId("call-1").sourceName("code_execution")
                .artifactType("file").artifactName("report.docx").fileName("report.docx")
                .storageType("local_artifact_storage").storageKey("key-1").storageRef("key-1")
                .fileSize(128L).size(128L)
                .deleted(0).createdAt(Instant.EPOCH).updatedAt(Instant.EPOCH)
                .build();
    }

    private ArtifactDeliveryFile delivery() {
        return ArtifactDeliveryFileMapper.fromLedger(ledger(), ArtifactAccessState.AVAILABLE, true);
    }

    private ReplayEntryMetadata metadata() {
        return new ReplayEntryMetadata("artifact:artifact-1", 1, Instant.EPOCH, "run-1", false);
    }
}
