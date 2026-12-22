package com.flocier.test.domain.ledger;

import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.artifact.version.ArtifactVersionHistory;
import com.flocier.domain.agent.artifact.view.ArtifactVersionView;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import org.junit.Assert;
import org.junit.Test;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** T-20261212-145：版本句柄、顺序、边界与命令解析（纯单元，无库/无 Spring）。 */
public class ArtifactVersionHistoryTest {

    private static final String H1 = "1111aaaa1111aaaa1111aaaa1111aaaa";
    private static final String H2 = "2222bbbb2222bbbb2222bbbb2222bbbb";
    private static final String H3 = "3333cccc3333cccc3333cccc3333cccc";

    @Test
    public void threeVersionsAreOldestToNewestWithCurrentLast() {
        ArtifactVersionHistory history = ArtifactVersionHistory.from(ledger(H3, "k3", 30L,
                List.of(snapshot(H1, "k1", 10L, "2026-12-01T00:00:00Z"),
                        snapshot(H2, "k2", 20L, "2026-12-02T00:00:00Z"))));

        Assert.assertEquals(3, history.versionCount());
        Assert.assertEquals("ver-cur-3333cccc3333", history.currentVersionId());
        List<ArtifactVersionView> versions = history.versions();
        Assert.assertEquals(3, versions.size());
        Assert.assertEquals(Integer.valueOf(1), versions.get(0).getIndex());
        Assert.assertEquals("ver-1-1111aaaa1111", versions.get(0).getVersionId());
        Assert.assertEquals(Integer.valueOf(2), versions.get(1).getIndex());
        Assert.assertEquals(Integer.valueOf(3), versions.get(2).getIndex());
        Assert.assertTrue(versions.get(2).isCurrent());
        Assert.assertFalse(versions.get(0).isCurrent());
        Assert.assertEquals(Long.valueOf(10L), versions.get(0).getSize());
        Assert.assertEquals("2026-12-01T00:00:00Z", versions.get(0).getCreatedAt());

        String json = JSON.toJSONString(versions);
        Assert.assertFalse("不得序列化 storageKey", json.contains("storageKey"));
        Assert.assertFalse(json.contains("k1"));
        Assert.assertFalse(json.contains("k2"));
        Assert.assertFalse("不得序列化完整 hash", json.contains(H1));
    }

    @Test
    public void noSupersededVersionsYieldsSingleCurrentVersion() {
        ArtifactVersionHistory history = ArtifactVersionHistory.from(ledger(H3, "k3", 30L, List.of()));

        Assert.assertEquals(1, history.versionCount());
        Assert.assertEquals("ver-cur-3333cccc3333", history.currentVersionId());
        Assert.assertEquals(1, history.versions().size());
        Assert.assertTrue(history.versions().get(0).isCurrent());
    }

    @Test
    public void missingCurrentHashDegradesInsteadOfFailing() {
        ArtifactLedgerEntity artifact = ledger(null, "k3", 30L,
                List.of(snapshot(H1, "k1", 10L, "2026-12-01T00:00:00Z")));

        ArtifactVersionHistory history = ArtifactVersionHistory.from(artifact);

        Assert.assertEquals(1, history.versionCount());
        Assert.assertNull(history.currentVersionId());
        Assert.assertNull("当前版本不可识别时省略 versions", history.versions());
    }

    @Test
    public void resolverValidatesIndexAndHashAndNeverReturnsWrongContent() {
        ArtifactVersionHistory history = ArtifactVersionHistory.from(ledger(H3, "k3", 30L,
                List.of(snapshot(H1, "k1", 10L, "2026-12-01T00:00:00Z"),
                        snapshot(H2, "k2", 20L, "2026-12-02T00:00:00Z"))));

        ArtifactVersionHistory.Resolution first = history.resolve("ver-1-1111aaaa1111");
        Assert.assertEquals(ArtifactVersionHistory.Status.OK, first.getStatus());
        Assert.assertEquals("k1", first.getEntry().getStorageKey());

        ArtifactVersionHistory.Resolution current = history.resolve("ver-cur-3333cccc3333");
        Assert.assertEquals(ArtifactVersionHistory.Status.OK, current.getStatus());
        Assert.assertTrue(current.getEntry().isCurrent());

        // 序号正确但 hash 不匹配：必须拒绝，不能返回该序号的内容。
        ArtifactVersionHistory.Resolution stale = history.resolve("ver-1-2222bbbb2222");
        Assert.assertEquals(ArtifactVersionHistory.Status.STALE, stale.getStatus());
        Assert.assertNull(stale.getEntry());

        ArtifactVersionHistory.Resolution unknown = history.resolve("ver-99-1111aaaa1111");
        Assert.assertEquals(ArtifactVersionHistory.Status.NOT_FOUND, unknown.getStatus());

        ArtifactVersionHistory.Resolution malformed = history.resolve("not-a-version");
        Assert.assertEquals(ArtifactVersionHistory.Status.NOT_FOUND, malformed.getStatus());

        ArtifactVersionHistory.Resolution currentOrdinal = history.resolve("ver-3-3333cccc3333");
        Assert.assertEquals(ArtifactVersionHistory.Status.OK, currentOrdinal.getStatus());
        Assert.assertTrue(currentOrdinal.getEntry().isCurrent());
    }

    @Test
    public void persistedVersionNumbersKeepHandlesStableAcrossCapEviction() {
        List<Map<String, Object>> snapshots = new ArrayList<>();
        snapshots.add(snapshotWithVersion(H1, "k1", 10L, "2026-12-01T00:00:00Z", 2, "workspace_write"));
        snapshots.add(snapshotWithVersion(H2, "k2", 20L, "2026-12-02T00:00:00Z", 3, "workspace_edit"));
        Map<String, Object> ext = new LinkedHashMap<>();
        ext.put(ArtifactVersionHistory.SUPERSEDED_VERSIONS_KEY, snapshots);
        ext.put(ArtifactVersionHistory.CURRENT_VERSION_NO_KEY, 4);

        ArtifactVersionHistory history = ArtifactVersionHistory.from(ledger(H3, "k3", 30L, ext));

        Assert.assertEquals(3, history.versionCount());
        List<ArtifactVersionView> versions = history.versions();
        Assert.assertEquals("ver-2-1111aaaa1111", versions.get(0).getVersionId());
        Assert.assertEquals("ver-3-2222bbbb2222", versions.get(1).getVersionId());
        Assert.assertEquals("ver-cur-3333cccc3333", versions.get(2).getVersionId());
        Assert.assertEquals(Integer.valueOf(2), versions.get(0).getIndex());
        Assert.assertEquals(Integer.valueOf(3), versions.get(1).getIndex());
        Assert.assertEquals(Integer.valueOf(4), versions.get(2).getIndex());
        Assert.assertEquals("workspace_write", versions.get(0).getSourceToolName());
        Assert.assertEquals("workspace_edit", versions.get(1).getSourceToolName());

        Assert.assertEquals(ArtifactVersionHistory.Status.OK,
                history.resolve("ver-2-1111aaaa1111").getStatus());
        Assert.assertEquals(ArtifactVersionHistory.Status.OK,
                history.resolve("ver-4-3333cccc3333").getStatus());
        Assert.assertEquals("被淘汰的旧号不再命中保留版本",
                ArtifactVersionHistory.Status.NOT_FOUND,
                history.resolve("ver-1-1111aaaa1111").getStatus());
    }

    @Test
    public void snapshotOfAndAppendVersionPersistSourceNameAndMonotonicNumbers() {
        ArtifactLedgerEntity base = ledger(H3, "k3", 30L,
                List.of(snapshotWithVersion(H1, "k1", 10L, "2026-12-01T00:00:00Z", 1, "workspace_write")));
        Map<String, Object> appended = ArtifactVersionHistory.appendVersion(base.getExt(),
                ArtifactVersionHistory.snapshotOf(base));
        List<Map<String, Object>> snapshots = ArtifactVersionHistory.snapshotsOf(appended);

        Assert.assertEquals(2, snapshots.size());
        Assert.assertEquals(1, snapshots.get(0).get(ArtifactVersionHistory.VERSION_NO_KEY));
        Assert.assertEquals(2, snapshots.get(1).get(ArtifactVersionHistory.VERSION_NO_KEY));
        Assert.assertEquals("code_execution", snapshots.get(1).get("sourceName"));
        Assert.assertEquals(3, appended.get(ArtifactVersionHistory.CURRENT_VERSION_NO_KEY));
        Map<String, Object> next = ArtifactVersionHistory.appendVersion(appended,
                ArtifactVersionHistory.snapshotOf(base));
        Assert.assertEquals(4, next.get(ArtifactVersionHistory.CURRENT_VERSION_NO_KEY));
        Assert.assertEquals("旧快照 sourceName 不丢失",
                "workspace_write",
                ArtifactVersionHistory.snapshotsOf(next).get(0).get("sourceName"));
    }

    @Test
    public void snapshotsAreBoundedAndOldestIsDropped() {
        List<Map<String, Object>> snapshots = new ArrayList<>();
        for (int index = 0; index < 6; index++) {
            snapshots.add(snapshot("hash" + index, "key" + index, (long) index,
                    "2026-12-0" + (index + 1) + "T00:00:00Z"));
        }

        List<Map<String, Object>> bounded = ArtifactVersionHistory.appendBounded(snapshots,
                snapshot("new", "new-key", 99L, "2026-12-09T00:00:00Z"));

        Assert.assertEquals(ArtifactVersionHistory.MAX_SUPERSEDED_VERSIONS, bounded.size());
        Assert.assertEquals("hash2", bounded.get(0).get("fileHash"));
        Assert.assertEquals("new", bounded.get(4).get("fileHash"));
    }

    private ArtifactLedgerEntity ledger(String hash, String storageKey, Long size,
                                        List<Map<String, Object>> snapshots) {
        Map<String, Object> ext = new LinkedHashMap<>();
        ext.put(ArtifactVersionHistory.SUPERSEDED_VERSIONS_KEY, snapshots);
        return ledger(hash, storageKey, size, ext);
    }

    private ArtifactLedgerEntity ledger(String hash, String storageKey, Long size,
                                        Map<String, Object> ext) {
        return ArtifactLedgerEntity.builder()
                .artifactId("a-versioned").runId("run-a").sessionId("s-a")
                .artifactName("报告.md").fileName("report.md").artifactType("report")
                .artifactRole("output").visibility("visible").sourceName("code_execution")
                .storageType("local_artifact_storage").storageKey(storageKey).storageRef(storageKey)
                .mimeType("text/markdown").fileHash(hash).fileSize(size).size(size)
                .deleted(0).createdAt(Instant.parse("2026-12-01T00:00:00Z"))
                .updatedAt(Instant.parse("2026-12-03T00:00:00Z"))
                .ext(ext)
                .build();
    }

    private Map<String, Object> snapshot(String hash, String key, Long size, String updatedAt) {
        Map<String, Object> snapshot = new LinkedHashMap<>();
        snapshot.put("fileHash", hash);
        snapshot.put("storageKey", key);
        snapshot.put("fileSize", size);
        snapshot.put("toolCallId", "call-" + key);
        snapshot.put("updatedAt", updatedAt);
        return snapshot;
    }

    private Map<String, Object> snapshotWithVersion(String hash, String key, Long size, String updatedAt,
                                                    int versionNo, String sourceName) {
        Map<String, Object> snapshot = snapshot(hash, key, size, updatedAt);
        snapshot.put(ArtifactVersionHistory.VERSION_NO_KEY, versionNo);
        snapshot.put("sourceName", sourceName);
        return snapshot;
    }
}
