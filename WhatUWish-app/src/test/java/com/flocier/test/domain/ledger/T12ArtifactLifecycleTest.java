package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.artifact.version.ArtifactVersionHistory;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.domain.agent.runtime.artifact.lifecycle.ArtifactIdentity;
import com.flocier.domain.agent.runtime.artifact.lifecycle.ArtifactLifecycleResult;
import com.flocier.domain.agent.runtime.artifact.lifecycle.ArtifactLifecycleService;
import com.flocier.domain.agent.runtime.artifact.lifecycle.ArtifactRegistrationCommand;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.mockito.Mockito;

import java.util.List;
import java.util.Map;
import java.util.Optional;

/** T-20261206-12：逻辑 ID、首建/no-op/原地更新、T-07 兜底与 stableRef 回退。 */
public class T12ArtifactLifecycleTest {

    private InMemoryArtifactLedgerRepository artifacts;
    private ArtifactLifecycleService lifecycle;

    @Before
    public void setUp() {
        artifacts = new InMemoryArtifactLedgerRepository();
        LedgerRecordingService ledger = new LedgerRecordingService(
                new InMemorySessionLedgerRepository(),
                new InMemoryRunLedgerRepository(),
                new InMemoryLlmInvocationLedgerRepository(),
                new InMemoryToolInvocationLedgerRepository(),
                artifacts);
        lifecycle = new ArtifactLifecycleService(ledger);
    }

    @Test
    public void firstRegistrationCreatesLogicalArtifact() {
        ArtifactLifecycleResult result = lifecycle.register(command("outputs/a.txt", "h1", 2, "k1"));

        Assert.assertTrue(result.isCreated());
        Assert.assertFalse(result.isUpdated());
        Assert.assertTrue(result.isLogical());
        Assert.assertEquals(ArtifactIdentity.logicalArtifactId("run-1", "outputs/a.txt"),
                result.getEntity().getArtifactId());
        Assert.assertEquals("h1", result.getEntity().getFileHash());
        Assert.assertEquals(Long.valueOf(2), result.getEntity().getFileSize());
        Assert.assertEquals(1, artifacts.findByRunId("run-1").size());
    }

    @Test
    public void sameContentIsNoOp() {
        lifecycle.register(command("outputs/a.txt", "h1", 2, "k1"));
        ArtifactLifecycleResult duplicate = lifecycle.register(command("outputs/a.txt", "h1", 2, "k9"));

        Assert.assertFalse(duplicate.isCreated());
        Assert.assertFalse(duplicate.isUpdated());
        Assert.assertEquals("duplicate", duplicate.getReason());
        Assert.assertEquals(1, artifacts.findByRunId("run-1").size());
        // 同内容不切换存储定位。
        Assert.assertEquals("k1", duplicate.getEntity().getStorageKey());
    }

    @Test
    public void changedContentUpdatesSameRowAndKeepsOldVersion() {
        ArtifactLifecycleResult first = lifecycle.register(command("outputs/a.txt", "h1", 2, "k1"));
        ArtifactLifecycleResult updated = lifecycle.register(command("outputs/a.txt", "h2", 9, "k2"));

        Assert.assertFalse(updated.isCreated());
        Assert.assertTrue(updated.isUpdated());
        Assert.assertEquals("version_updated", updated.getReason());
        Assert.assertEquals(first.getEntity().getArtifactId(), updated.getEntity().getArtifactId());
        Assert.assertEquals("h2", updated.getEntity().getFileHash());
        Assert.assertEquals(Long.valueOf(9), updated.getEntity().getFileSize());
        Assert.assertEquals("k2", updated.getEntity().getStorageKey());

        List<?> versions = (List<?>) updated.getEntity().getExt().get(ArtifactLifecycleService.SUPERSEDED_VERSIONS_KEY);
        Assert.assertNotNull(versions);
        Assert.assertEquals(1, versions.size());
        Assert.assertEquals("h1", ((Map<?, ?>) versions.get(0)).get("fileHash"));
        Assert.assertEquals("k1", ((Map<?, ?>) versions.get(0)).get("storageKey"));
        Assert.assertEquals(1, artifacts.findByRunId("run-1").size());
    }

    @Test
    public void threeGenerationsKeepOneVisibleRowWithLastContent() {
        lifecycle.register(command("outputs/a.txt", "h1", 2, "k1"));
        lifecycle.register(command("outputs/a.txt", "h2", 3, "k2"));
        ArtifactLifecycleResult third = lifecycle.register(command("outputs/a.txt", "h3", 4, "k3"));

        List<ArtifactLedgerEntity> rows = artifacts.findByRunId("run-1");
        Assert.assertEquals(1, rows.size());
        Assert.assertEquals("h3", rows.get(0).getFileHash());
        Assert.assertEquals(Long.valueOf(4), rows.get(0).getFileSize());
        Assert.assertEquals(third.getEntity().getArtifactId(), rows.get(0).getArtifactId());
        Assert.assertEquals(2, ((List<?>) rows.get(0).getExt()
                .get(ArtifactLifecycleService.SUPERSEDED_VERSIONS_KEY)).size());
    }

    @Test
    public void supersededVersionsAreBoundedToFive() {
        for (int index = 0; index < 7; index++) {
            lifecycle.register(command("outputs/a.txt", "h" + index, index + 1, "k" + index));
        }

        ArtifactLedgerEntity row = artifacts.findByRunId("run-1").get(0);
        List<?> versions = (List<?>) row.getExt().get(ArtifactLifecycleService.SUPERSEDED_VERSIONS_KEY);
        Assert.assertEquals(5, versions.size());
        // 第 7 次更新时，保留的是 h1..h5；h6 是当前版本，h0 已淘汰。
        Assert.assertEquals("h1", ((Map<?, ?>) versions.get(0)).get("fileHash"));
        Assert.assertEquals("h5", ((Map<?, ?>) versions.get(4)).get("fileHash"));
    }

    @Test
    public void versionNoAndSourceNameArePersistedAndStableAcrossCapEviction() {
        for (int index = 0; index < 6; index++) {
            lifecycle.register(command("outputs/a.txt", "h" + index, index + 1, "k" + index));
        }
        ArtifactLedgerEntity before = artifacts.findByRunId("run-1").get(0);
        ArtifactVersionHistory beforeHistory = ArtifactVersionHistory.from(before);
        Assert.assertEquals("ver-2-h1", beforeHistory.resolve("ver-2-h1").getEntry().getVersionId());
        Assert.assertEquals("code_execution", beforeHistory.versions().get(0).getSourceToolName());
        Assert.assertEquals(Integer.valueOf(1), beforeHistory.versions().get(0).getIndex());
        Assert.assertEquals(Integer.valueOf(6), beforeHistory.versions().get(5).getIndex());
        List<Map<String, Object>> snapshots = ArtifactVersionHistory.snapshotsOf(before.getExt());
        Assert.assertEquals(5, snapshots.size());
        Assert.assertEquals("code_execution", snapshots.get(0).get("sourceName"));
        Assert.assertEquals(1, snapshots.get(0).get(ArtifactVersionHistory.VERSION_NO_KEY));

        lifecycle.register(command("outputs/a.txt", "h6", 7, "k6"));

        ArtifactLedgerEntity after = artifacts.findByRunId("run-1").get(0);
        ArtifactVersionHistory afterHistory = ArtifactVersionHistory.from(after);
        Assert.assertEquals("ver-2-h1", afterHistory.versions().get(0).getVersionId());
        Assert.assertEquals(Integer.valueOf(2), afterHistory.versions().get(0).getIndex());
        Assert.assertEquals("ver-6-h5", afterHistory.versions().get(4).getVersionId());
        Assert.assertEquals("ver-cur-h6", afterHistory.currentVersionId());
        Assert.assertEquals(Integer.valueOf(7), afterHistory.versions().get(5).getIndex());
        Assert.assertEquals(ArtifactVersionHistory.Status.NOT_FOUND,
                afterHistory.resolve("ver-1-h0").getStatus());
    }

    @Test
    public void differentPathsRemainIndependent() {
        lifecycle.register(command("outputs/a.txt", "h1", 2, "k1"));
        lifecycle.register(command("outputs/b.txt", "h1", 2, "k2"));

        Assert.assertEquals(2, artifacts.findByRunId("run-1").size());
        Assert.assertNotEquals(ArtifactIdentity.logicalArtifactId("run-1", "outputs/a.txt"),
                ArtifactIdentity.logicalArtifactId("run-1", "outputs/b.txt"));
    }

    @Test
    public void t07FallbackReusesExistingSamePathAndHashRow() {
        artifacts.save(ArtifactLedgerEntity.builder()
                .artifactId("legacy-id")
                .runId("run-1").sessionId("session-1").requestId("request-1").traceId("trace-1")
                .toolCallId("legacy-call").sourceType("code_execution").sourceId("outputs/a.txt")
                .artifactType("file").artifactName("a.txt").fileName("a.txt")
                .storageType("local_artifact_storage").storageKey("legacy-key")
                .fileSize(2L).size(2L).fileHash("h1")
                .metadataJson("{\"relativePath\":\"outputs/a.txt\"}")
                .visibility("visible").artifactRole("output").deleted(0)
                .build());

        ArtifactLifecycleResult result = lifecycle.register(command("outputs/a.txt", "h1", 2, "new-key"));

        Assert.assertFalse(result.isCreated());
        Assert.assertEquals("duplicate", result.getReason());
        Assert.assertEquals("legacy-id", result.getEntity().getArtifactId());
        Assert.assertEquals(1, artifacts.findByRunId("run-1").size());
    }

    @Test
    public void stableRefFallbackIsNotLogicalAndDifferentRefsDoNotMerge() {
        ArtifactLifecycleResult first = lifecycle.register(refCommand("ref-1", "h1", "k1"));
        Assert.assertFalse(first.isLogical());
        Assert.assertEquals(ArtifactIdentity.stableRefArtifactId("run-1", "ref-1"),
                first.getEntity().getArtifactId());

        ArtifactLifecycleResult updated = lifecycle.register(refCommand("ref-1", "h2", "k2"));
        Assert.assertTrue(updated.isUpdated());
        Assert.assertEquals(first.getEntity().getArtifactId(), updated.getEntity().getArtifactId());
        Assert.assertEquals(1, artifacts.findByRunId("run-1").size());

        ArtifactLifecycleResult otherRef = lifecycle.register(refCommand("ref-2", "h3", "k3"));
        Assert.assertTrue(otherRef.isCreated());
        Assert.assertEquals(2, artifacts.findByRunId("run-1").size());
    }

    @Test
    public void protocolIdsAreNotMergedByT07Fallback() {
        ArtifactLifecycleResult first = lifecycle.register(protocolCommand("python-1", "ref-1"));
        ArtifactLifecycleResult second = lifecycle.register(protocolCommand("python-2", "ref-2"));

        Assert.assertTrue(first.isCreated());
        Assert.assertTrue(second.isCreated());
        Assert.assertEquals("python-1", first.getEntity().getArtifactId());
        Assert.assertEquals("python-2", second.getEntity().getArtifactId());
        Assert.assertEquals(2, artifacts.findByRunId("run-1").size());
    }

    @Test
    public void upstreamProtocolIdIsPreservedWithoutLogicalPath() {
        // Report/Image 的终态校验直接引用上游 artifactId；无相对路径时保留该协议 ID。
        ArtifactIdentity.Identity identity = ArtifactIdentity.resolve("run-1",
                com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeDescriptor.builder()
                        .artifactId("python-id").build(), null);

        Assert.assertFalse(identity.logical());
        Assert.assertEquals("protocol_id", identity.reason());
        Assert.assertEquals("python-id", identity.artifactId());
    }

    @Test
    public void staleVersionIsConflictAndNotOverwritten() {
        LedgerRecordingService ledger = Mockito.mock(LedgerRecordingService.class);
        String logicalId = ArtifactIdentity.logicalArtifactId("run-1", "outputs/a.txt");
        ArtifactLedgerEntity existing = baseEntity(logicalId, "h1", "k1");
        ArtifactLedgerEntity current = baseEntity(logicalId, "h2", "k2");
        Mockito.when(ledger.findArtifactByArtifactId(logicalId)).thenReturn(existing, current);
        Mockito.when(ledger.findRecordedSameOutput(Mockito.any())).thenReturn(null);
        Mockito.when(ledger.updateArtifact(Mockito.any(), Mockito.eq("h1"))).thenReturn(false);
        ArtifactLifecycleService conflictLifecycle = new ArtifactLifecycleService(ledger);

        ArtifactLifecycleResult result = conflictLifecycle.register(ArtifactRegistrationCommand.builder()
                .runId("run-1").sessionId("session-1").requestId("request-1").traceId("trace-1")
                .toolCallId("call-1").sourceType("code_execution").sourceId("outputs/a.txt")
                .artifactType("file").fileName("a.txt")
                .storageType("local_artifact_storage").storageKey("k-new")
                .fileHash("h3").fileSize(3L).size(3L).relativePath("outputs/a.txt")
                .build());

        Assert.assertEquals("update_conflict", result.getReason());
        Assert.assertFalse(result.isCreated());
        Assert.assertFalse(result.isUpdated());
        Assert.assertEquals("h2", result.getEntity().getFileHash());
        Mockito.verify(ledger, Mockito.times(1)).updateArtifact(Mockito.any(), Mockito.eq("h1"));
    }

    @Test
    public void pathNormalizationRejectsUnsafeAndNonOutputPaths() {
        Assert.assertEquals("outputs/a/b.txt", ArtifactIdentity.normalizeRelativePath("./outputs/a//b.txt"));
        Assert.assertNull(ArtifactIdentity.normalizeRelativePath("../outputs/a.txt"));
        Assert.assertNull(ArtifactIdentity.normalizeRelativePath("/outputs/a.txt"));
        Assert.assertNull(ArtifactIdentity.normalizeRelativePath("C:/outputs/a.txt"));
        Assert.assertNull(ArtifactIdentity.normalizeRelativePath("inputs/a.txt"));
        Assert.assertNull(ArtifactIdentity.normalizeRelativePath("outputs"));
        Assert.assertNull(ArtifactIdentity.normalizeRelativePath(""));
    }

    private ArtifactRegistrationCommand command(String path, String hash, long size, String storageKey) {
        String fileName = path.substring(path.lastIndexOf('/') + 1);
        return ArtifactRegistrationCommand.builder()
                .runId("run-1").sessionId("session-1").requestId("request-1").traceId("trace-1")
                .toolCallId("call-1").sourceType("code_execution").sourceId(path).sourceName("code_execution")
                .artifactRole("output").visibility("visible").artifactType("file")
                .artifactName(fileName).fileName(fileName)
                .storageType("local_artifact_storage").storageKey(storageKey)
                .contentSummary("code_execution 生成文件").mimeType("text/plain")
                .fileSize(size).size(size).fileHash(hash)
                .relativePath(path)
                .metadata(Map.of("relativePath", path))
                .build();
    }

    private ArtifactRegistrationCommand protocolCommand(String descriptorId, String ref) {
        return ArtifactRegistrationCommand.builder()
                .runId("run-1").sessionId("session-1").requestId("request-1").traceId("trace-1")
                .toolCallId("call-1").sourceType("python_artifact").sourceName("report_tool")
                .artifactRole("output").visibility("visible").artifactType("report")
                .artifactName("report.md").fileName("report.md")
                .storageType("s3_object_storage").storageRef(ref).storageKey(ref + "-key")
                .contentSummary("report").mimeType("text/markdown")
                .fileSize(1L).size(1L).fileHash("h1")
                .descriptorArtifactId(descriptorId)
                .build();
    }

    private ArtifactRegistrationCommand refCommand(String ref, String hash, String storageKey) {
        return ArtifactRegistrationCommand.builder()
                .runId("run-1").sessionId("session-1").requestId("request-1").traceId("trace-1")
                .toolCallId("call-1").sourceType("python_artifact").sourceName("report_tool")
                .artifactRole("output").visibility("visible").artifactType("report")
                .artifactName("r.md").fileName("r.md")
                .storageType("s3_object_storage").storageRef(ref).storageKey(storageKey)
                .contentSummary("report").mimeType("text/markdown")
                .fileSize(1L).size(1L).fileHash(hash)
                .build();
    }

    private ArtifactLedgerEntity baseEntity(String id, String hash, String storageKey) {
        return ArtifactLedgerEntity.builder()
                .artifactId(id).runId("run-1").sessionId("session-1").requestId("request-1").traceId("trace-1")
                .toolCallId("call-1").sourceType("code_execution").sourceId("outputs/a.txt")
                .artifactType("file").fileName("a.txt").storageType("local_artifact_storage")
                .storageKey(storageKey).fileHash(hash).fileSize(1L).size(1L)
                .metadataJson("{\"relativePath\":\"outputs/a.txt\"}")
                .visibility("visible").artifactRole("output").deleted(0)
                .idempotencyKey("artifact:logical:" + id)
                .build();
    }
}
