package com.flocier.test.artifact;

import com.flocier.application.agent.artifact.library.ArtifactContentCleanupService;
import com.flocier.domain.agent.artifact.content.ArtifactContentLocator;
import com.flocier.domain.agent.artifact.content.ArtifactContentRemover;
import com.flocier.domain.agent.artifact.content.ArtifactStorageType;
import com.flocier.domain.agent.artifact.library.ArtifactContentCleanup;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.artifact.adapter.LocalArtifactContentStoreBackend;
import com.flocier.infrastructure.artifact.service.RoutingArtifactContentWriter;
import com.flocier.types.artifact.exception.ArtifactContentStoreException;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** 软删对象清理：幂等标记、共享保护、失败重试、历史版本对象、遗留 file_ref 不触碰。 */
public class ArtifactContentCleanupServiceTest {

    @Rule
    public TemporaryFolder temporary = new TemporaryFolder();

    private final InMemoryArtifactLedgerRepository artifacts = new InMemoryArtifactLedgerRepository();
    private final Instant t1 = Instant.parse("2026-12-01T00:00:00Z");
    private final Instant t2 = Instant.parse("2026-12-02T00:00:00Z");

    @Test
    public void softDeletedArtifactContentIsRemovedOnceAndMarkerKeepsLedger() throws Exception {
        Path root = temporary.getRoot().toPath();
        RoutingArtifactContentWriter writer = writer(root);
        ArtifactContentCleanupService service = new ArtifactContentCleanupService(artifacts, writer, 100);
        write(root, "v1/artifacts/art-del/content", "deleted bytes");
        write(root, "v1/artifacts/art-live/content", "live bytes");
        artifacts.save(artifact("art-del", "v1/artifacts/art-del/content", 1, t1));
        artifacts.save(artifact("art-live", "v1/artifacts/art-live/content", 0, t1));

        ArtifactContentCleanupService.CleanupResult first = service.cleanupNow();

        assertEquals(1, first.scanned());
        assertEquals(1, first.cleaned());
        assertEquals(0, first.retainedShared());
        assertEquals(0, first.failed());
        assertFalse(Files.exists(root.resolve("v1/artifacts/art-del/content")));
        assertTrue("未软删对象文件不得删除", Files.exists(root.resolve("v1/artifacts/art-live/content")));
        ArtifactLedgerEntity deleted = artifacts.findByArtifactId("art-del").orElseThrow();
        assertEquals(Integer.valueOf(1), deleted.getDeleted());
        assertEquals("v1/artifacts/art-del/content", deleted.getStorageKey());
        assertNotNull(deleted.getExt().get(ArtifactContentCleanup.EXT_CLEANED_AT));
        assertTrue(ArtifactContentCleanup.alreadyHandled(deleted.getExt()));

        ArtifactContentCleanupService.CleanupResult second = service.cleanupNow();
        assertEquals(0, second.scanned());
        assertEquals(0, second.cleaned());
        assertTrue(Files.exists(root.resolve("v1/artifacts/art-live/content")));
    }

    @Test
    public void sharedObjectIsRetainedUntilOtherActiveArtifactIsDeleted() throws Exception {
        Path root = temporary.getRoot().toPath();
        ArtifactContentCleanupService service =
                new ArtifactContentCleanupService(artifacts, writer(root), 100);
        write(root, "v1/artifacts/shared/content", "shared bytes");
        artifacts.save(artifact("art-deleted", "v1/artifacts/shared/content", 1, t1));
        ArtifactLedgerEntity active = artifact("art-active", "v1/artifacts/shared/content", 0, t2);
        artifacts.save(active);

        ArtifactContentCleanupService.CleanupResult retained = service.cleanupNow();

        assertEquals(1, retained.scanned());
        assertEquals(0, retained.cleaned());
        assertEquals(1, retained.retainedShared());
        assertTrue("共享对象仍被未软删产物引用，不得删除", Files.exists(root.resolve("v1/artifacts/shared/content")));
        ArtifactLedgerEntity deleted = artifacts.findByArtifactId("art-deleted").orElseThrow();
        assertNotNull(deleted.getExt().get(ArtifactContentCleanup.EXT_RETAINED_SHARED_AT));
        assertNull(deleted.getExt().get(ArtifactContentCleanup.EXT_CLEANED_AT));

        artifacts.softDelete("art-active", Instant.parse("2026-12-03T00:00:00Z"));
        ArtifactContentCleanupService.CleanupResult afterActiveDeleted = service.cleanupNow();

        assertEquals(1, afterActiveDeleted.scanned());
        assertEquals(1, afterActiveDeleted.cleaned());
        assertFalse(Files.exists(root.resolve("v1/artifacts/shared/content")));
    }

    @Test
    public void concreteRemovalFailureIsRetriedWithoutBlockingOtherCandidates() throws Exception {
        Path root = temporary.getRoot().toPath();
        RoutingArtifactContentWriter delegate = writer(root);
        AtomicInteger attempts = new AtomicInteger();
        ArtifactContentRemover flakyRemover = locator -> {
            if ("v1/artifacts/art-flaky/content".equals(locator.getStorageKey())
                    && attempts.getAndIncrement() == 0) {
                throw new ArtifactContentStoreException("ARTIFACT_UNAVAILABLE");
            }
            delegate.remove(locator);
        };
        ArtifactContentCleanupService service = new ArtifactContentCleanupService(artifacts, flakyRemover, 100);
        write(root, "v1/artifacts/art-flaky/content", "flaky");
        write(root, "v1/artifacts/art-ok/content", "ok");
        artifacts.save(artifact("art-flaky", "v1/artifacts/art-flaky/content", 1, t1));
        artifacts.save(artifact("art-ok", "v1/artifacts/art-ok/content", 1, t2));

        ArtifactContentCleanupService.CleanupResult first = service.cleanupNow();

        assertEquals(2, first.scanned());
        assertEquals(1, first.cleaned());
        assertEquals(1, first.failed());
        assertTrue(Files.exists(root.resolve("v1/artifacts/art-flaky/content")));
        assertFalse(Files.exists(root.resolve("v1/artifacts/art-ok/content")));
        ArtifactLedgerEntity flaky = artifacts.findByArtifactId("art-flaky").orElseThrow();
        assertNull("失败不得写完成标记", flaky.getExt().get(ArtifactContentCleanup.EXT_CLEANED_AT));
        assertNotNull(artifacts.findByArtifactId("art-ok").orElseThrow()
                .getExt().get(ArtifactContentCleanup.EXT_CLEANED_AT));

        ArtifactContentCleanupService.CleanupResult second = service.cleanupNow();
        assertEquals(1, second.scanned());
        assertEquals(1, second.cleaned());
        assertEquals(0, second.failed());
        assertFalse(Files.exists(root.resolve("v1/artifacts/art-flaky/content")));
        assertNotNull(artifacts.findByArtifactId("art-flaky").orElseThrow()
                .getExt().get(ArtifactContentCleanup.EXT_CLEANED_AT));
    }

    @Test
    public void historicalVersionObjectsAreCleanedAndSharedHistoricalKeyIsProtected() throws Exception {
        Path root = temporary.getRoot().toPath();
        ArtifactContentCleanupService service =
                new ArtifactContentCleanupService(artifacts, writer(root), 100);
        write(root, "v1/artifacts/art-history/content", "current");
        write(root, "v1/artifacts/old-1/content", "old1");
        write(root, "v1/artifacts/old-2/content", "old2");
        Map<String, Object> ext = new LinkedHashMap<>();
        ext.put("supersededVersions", List.of(
                Map.of("storageKey", "v1/artifacts/old-1/content"),
                Map.of("storageKey", "v1/artifacts/old-2/content")));
        ArtifactLedgerEntity history = artifact("art-history", "v1/artifacts/art-history/content", 1, t1);
        history.setExt(ext);
        artifacts.save(history);

        ArtifactContentCleanupService.CleanupResult result = service.cleanupNow();

        assertEquals(1, result.cleaned());
        assertFalse(Files.exists(root.resolve("v1/artifacts/art-history/content")));
        assertFalse(Files.exists(root.resolve("v1/artifacts/old-1/content")));
        assertFalse(Files.exists(root.resolve("v1/artifacts/old-2/content")));

        write(root, "v1/artifacts/art-shared-history/content", "current-only");
        write(root, "v1/artifacts/shared-old/content", "still-active");
        write(root, "v1/artifacts/art-active-new/content", "new");
        artifacts.save(artifact("art-active-old", "v1/artifacts/shared-old/content", 0, t2));
        Map<String, Object> sharedExt = new LinkedHashMap<>();
        sharedExt.put("supersededVersions", List.of(Map.of("storageKey", "v1/artifacts/shared-old/content")));
        ArtifactLedgerEntity sharedHistory =
                artifact("art-shared-history", "v1/artifacts/art-shared-history/content", 1, t2);
        sharedHistory.setExt(sharedExt);
        artifacts.save(sharedHistory);

        ArtifactContentCleanupService.CleanupResult shared = service.cleanupNow();

        assertEquals(1, shared.retainedShared());
        assertFalse(Files.exists(root.resolve("v1/artifacts/art-shared-history/content")));
        assertTrue("历史版本 key 仍被未软删产物引用，不得删除",
                Files.exists(root.resolve("v1/artifacts/shared-old/content")));
        assertNotNull(artifacts.findByArtifactId("art-shared-history").orElseThrow()
                .getExt().get(ArtifactContentCleanup.EXT_RETAINED_SHARED_AT));
    }

    @Test
    public void legacyFileRefContentIsNotTouchedByObjectStorageCleanup() throws Exception {
        Path root = temporary.getRoot().toPath();
        ArtifactContentCleanupService service =
                new ArtifactContentCleanupService(artifacts, writer(root), 100);
        write(root, "legacy/path.md", "legacy");
        ArtifactLedgerEntity legacy = ArtifactLedgerEntity.builder()
                .artifactId("art-legacy").runId("run").sessionId("session")
                .artifactRole("output").visibility("visible").artifactType("report")
                .artifactName("legacy.md").fileName("legacy.md")
                .storageType(ArtifactStorageType.LEGACY_FILE_REF)
                .storageKey("legacy/path.md").storageRef("legacy/path.md")
                .deleted(1).deletedAt(t1).createdAt(t1).updatedAt(t1).build();
        artifacts.save(legacy);

        ArtifactContentCleanupService.CleanupResult result = service.cleanupNow();

        assertEquals(0, result.scanned());
        assertTrue(Files.exists(root.resolve("legacy/path.md")));
        assertNull(artifacts.findByArtifactId("art-legacy").orElseThrow()
                .getExt().get(ArtifactContentCleanup.EXT_CLEANED_AT));
    }

    private RoutingArtifactContentWriter writer(Path root) {
        return new RoutingArtifactContentWriter(List.of(
                new LocalArtifactContentStoreBackend(root.toString())));
    }

    private ArtifactLedgerEntity artifact(String id, String storageKey, int deleted, Instant at) {
        return ArtifactLedgerEntity.builder()
                .artifactId(id).runId("run").sessionId("session")
                .artifactRole("output").visibility("visible").artifactType("file")
                .artifactName(id + ".txt").fileName(id + ".txt")
                .storageType(ArtifactStorageType.LOCAL).storageKey(storageKey).storageRef(storageKey)
                .deleted(deleted).deletedAt(deleted == 1 ? at : null)
                .createdAt(t1).updatedAt(t1).build();
    }

    private void write(Path root, String key, String content) throws Exception {
        Path target = root.resolve(key);
        Files.createDirectories(target.getParent());
        Files.writeString(target, content, StandardCharsets.UTF_8);
    }
}
