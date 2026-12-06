package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import org.junit.Assert;
import org.junit.Test;
import org.springframework.beans.BeanUtils;

import java.time.Instant;

/** T-20261206-12：Artifact 原地更新端口的乐观校验与 immutable 字段保护。 */
public class T12InMemoryArtifactUpdatePortTest {

    @Test
    public void updatesMutableFieldsWhenExpectedHashMatches() {
        InMemoryArtifactLedgerRepository repository = new InMemoryArtifactLedgerRepository();
        ArtifactLedgerEntity current = entity("artifact-1", "h1", "k1");
        repository.save(current);

        ArtifactLedgerEntity refreshed = copy(current);
        refreshed.setToolInvocationId("tool-2");
        refreshed.setToolCallId("call-2");
        refreshed.setSourceId("outputs/new.txt");
        refreshed.setFileHash("h2");
        refreshed.setFileSize(9L);
        refreshed.setSize(9L);
        refreshed.setStorageKey("k2");
        refreshed.setContentSummary("new");
        refreshed.setExt(java.util.Map.of("supersededVersions",
                java.util.List.of(java.util.Map.of("fileHash", "h1"))));
        refreshed.setUpdatedAt(Instant.parse("2026-12-06T00:00:00Z"));

        Assert.assertTrue(repository.updateArtifact(refreshed, "h1"));

        ArtifactLedgerEntity stored = repository.findByArtifactId("artifact-1").orElseThrow();
        Assert.assertEquals("h2", stored.getFileHash());
        Assert.assertEquals(Long.valueOf(9), stored.getFileSize());
        Assert.assertEquals("k2", stored.getStorageKey());
        Assert.assertEquals("tool-2", stored.getToolInvocationId());
        Assert.assertEquals("call-2", stored.getToolCallId());
        // immutable 字段保持原值。
        Assert.assertEquals("run-1", stored.getRunId());
        Assert.assertEquals("session-1", stored.getSessionId());
        Assert.assertEquals("request-1", stored.getRequestId());
        Assert.assertEquals("trace-1", stored.getTraceId());
        Assert.assertEquals("idem-1", stored.getIdempotencyKey());
        Assert.assertEquals(Integer.valueOf(0), stored.getDeleted());
        Assert.assertNotNull(stored.getCreatedAt());
    }

    @Test
    public void rejectsStaleExpectedHash() {
        InMemoryArtifactLedgerRepository repository = new InMemoryArtifactLedgerRepository();
        ArtifactLedgerEntity current = entity("artifact-1", "h1", "k1");
        repository.save(current);

        ArtifactLedgerEntity refreshed = copy(current);
        refreshed.setFileHash("h2");
        refreshed.setStorageKey("k2");

        Assert.assertFalse(repository.updateArtifact(refreshed, "stale"));
        ArtifactLedgerEntity stored = repository.findByArtifactId("artifact-1").orElseThrow();
        Assert.assertEquals("h1", stored.getFileHash());
        Assert.assertEquals("k1", stored.getStorageKey());
    }

    @Test
    public void rejectsDeletedRow() {
        InMemoryArtifactLedgerRepository repository = new InMemoryArtifactLedgerRepository();
        ArtifactLedgerEntity deleted = entity("artifact-1", "h1", "k1");
        deleted.setDeleted(1);
        repository.save(deleted);

        ArtifactLedgerEntity refreshed = copy(deleted);
        refreshed.setFileHash("h2");
        refreshed.setStorageKey("k2");

        Assert.assertFalse(repository.updateArtifact(refreshed, "h1"));
        Assert.assertEquals("h1", repository.findByArtifactId("artifact-1").orElseThrow().getFileHash());
    }

    @Test
    public void nullExpectedHashMatchesNullCurrentHash() {
        InMemoryArtifactLedgerRepository repository = new InMemoryArtifactLedgerRepository();
        ArtifactLedgerEntity current = entity("artifact-1", null, "k1");
        repository.save(current);

        ArtifactLedgerEntity refreshed = copy(current);
        refreshed.setFileHash("h2");
        refreshed.setStorageKey("k2");

        Assert.assertTrue(repository.updateArtifact(refreshed, null));
        Assert.assertEquals("h2", repository.findByArtifactId("artifact-1").orElseThrow().getFileHash());
    }

    private ArtifactLedgerEntity copy(ArtifactLedgerEntity source) {
        ArtifactLedgerEntity copy = new ArtifactLedgerEntity();
        BeanUtils.copyProperties(source, copy);
        return copy;
    }

    private ArtifactLedgerEntity entity(String id, String hash, String storageKey) {
        return ArtifactLedgerEntity.builder()
                .artifactId(id).runId("run-1").sessionId("session-1").requestId("request-1").traceId("trace-1")
                .toolInvocationId("tool-1").toolCallId("call-1")
                .artifactRole("output").visibility("visible").sourceType("code_execution")
                .sourceId("outputs/a.txt").sourceName("code_execution")
                .artifactType("file").artifactName("a.txt").fileName("a.txt")
                .storageType("local_artifact_storage").storageKey(storageKey)
                .fileSize(2L).size(2L).fileHash(hash)
                .metadataJson("{\"relativePath\":\"outputs/a.txt\"}")
                .deleted(0).idempotencyKey("idem-1")
                .createdAt(Instant.parse("2026-12-05T00:00:00Z"))
                .updatedAt(Instant.parse("2026-12-05T00:00:00Z"))
                .build();
    }
}
