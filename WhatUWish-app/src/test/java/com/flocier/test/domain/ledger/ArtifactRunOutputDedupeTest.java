package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeDescriptor;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeRegistry;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeSource;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;

import java.time.Instant;
import java.util.List;

/** T-20261205-07 §12.1：同一 Run 同一输出路径/内容只保留一条 Artifact。 */
public class ArtifactRunOutputDedupeTest {

    private InMemoryArtifactLedgerRepository artifacts;
    private LedgerRecordingService recording;

    @Before
    public void setUp() {
        artifacts = new InMemoryArtifactLedgerRepository();
        recording = new LedgerRecordingService(
                new InMemorySessionLedgerRepository(),
                new InMemoryRunLedgerRepository(),
                new InMemoryLlmInvocationLedgerRepository(),
                new InMemoryToolInvocationLedgerRepository(),
                artifacts);
    }

    @Test
    public void shouldReuseExistingArtifactForSameRunPathAndHash() {
        ArtifactLedgerEntity first = recording.recordArtifact(artifact("artifact-a", "run-1",
                "outputs/report.docx", "hash-1", "call-1", "key-a"));
        ArtifactLedgerEntity duplicate = recording.recordArtifact(artifact("artifact-b", "run-1",
                "outputs/report.docx", "hash-1", "call-2", "key-b"));

        Assert.assertEquals(first.getArtifactId(), duplicate.getArtifactId());
        Assert.assertEquals(1, artifacts.findByRunId("run-1").size());
    }

    @Test
    public void shouldKeepNewArtifactWhenSamePathContentChanged() {
        recording.recordArtifact(artifact("artifact-a", "run-1",
                "outputs/report.docx", "hash-1", "call-1", "key-a"));
        ArtifactLedgerEntity updated = recording.recordArtifact(artifact("artifact-b", "run-1",
                "outputs/report.docx", "hash-2", "call-2", "key-b"));

        Assert.assertEquals("artifact-b", updated.getArtifactId());
        Assert.assertEquals(2, artifacts.findByRunId("run-1").size());
    }

    @Test
    public void shouldDedupeSameContentAtDifferentPaths() {
        // 同一文件名 + 同一内容哈希，但输出目录不同，仍视为同一交付。
        recording.recordArtifact(artifact("artifact-a", "run-1",
                "outputs/report.docx", "hash-1", "call-1", "key-a"));
        ArtifactLedgerEntity duplicate = recording.recordArtifact(artifact("artifact-b", "run-1",
                "outputs/archive/report.docx", "hash-1", "call-2", "key-b"));

        Assert.assertEquals("artifact-a", duplicate.getArtifactId());
        Assert.assertEquals(1, artifacts.findByRunId("run-1").size());
    }

    @Test
    public void shouldNotDedupeAcrossRuns() {
        recording.recordArtifact(artifact("artifact-a", "run-1",
                "outputs/report.docx", "hash-1", "call-1", "key-a"));
        recording.recordArtifact(artifact("artifact-b", "run-2",
                "outputs/report.docx", "hash-1", "call-2", "key-b"));

        Assert.assertEquals(1, artifacts.findByRunId("run-1").size());
        Assert.assertEquals(1, artifacts.findByRunId("run-2").size());
    }

    @Test
    public void registryShouldCollapseSameOutputAcrossToolCalls() {
        ArtifactRuntimeRegistry registry = new ArtifactRuntimeRegistry();
        ArtifactRuntimeSource firstSource = source("call-1");
        ArtifactRuntimeSource secondSource = source("call-2");

        registry.register(firstSource, descriptor("artifact-a", "report.docx", "hash-1"));
        registry.register(secondSource, descriptor("artifact-b", "report.docx", "hash-1"));

        Assert.assertEquals(1, registry.listDeliverableOutputs().size());
        Assert.assertEquals(1, registry.findByToolCallId("call-1").size());
        Assert.assertTrue(registry.findByToolCallId("call-2").isEmpty());
    }

    private ArtifactLedgerEntity artifact(String id, String runId, String relativePath, String hash,
                                          String toolCallId, String key) {
        return ArtifactLedgerEntity.builder()
                .artifactId(id).runId(runId).sessionId("session-1").requestId("req-1").traceId("trace-1")
                .toolInvocationId("inv-" + toolCallId).toolCallId(toolCallId)
                .artifactRole("output").visibility("visible")
                .sourceType("code_execution").sourceId(toolCallId).sourceName("code_execution")
                .artifactType("file").artifactName("report.docx").fileName("report.docx")
                .storageType("local_artifact_storage").storageKey(key).storageRef(key)
                .fileHash(hash).fileSize(128L).size(128L)
                .metadataJson("{\"relativePath\":\"" + relativePath + "\"}")
                .deleted(0).idempotencyKey("artifact:" + key)
                .createdAt(Instant.EPOCH).updatedAt(Instant.EPOCH)
                .build();
    }

    private ArtifactRuntimeSource source(String toolCallId) {
        return ArtifactRuntimeSource.builder()
                .runId("run-1").sessionId("session-1").requestId("req-1").traceId("trace-1")
                .toolCallId(toolCallId).toolName("code_execution").build();
    }

    private ArtifactRuntimeDescriptor descriptor(String id, String fileName, String hash) {
        return ArtifactRuntimeDescriptor.builder()
                .artifactId(id).name(fileName).artifactType("file").artifactRole("output")
                .visibility("visible").sourceType("code_execution").sourceName("code_execution")
                .fileName(fileName).storageType("local_artifact_storage").storageKey("key-" + id)
                .mimeType("application/octet-stream").fileSize(128L).fileHash(hash)
                .build();
    }
}
