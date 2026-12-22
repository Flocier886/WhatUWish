package com.flocier.test.artifact;

import com.flocier.application.agent.artifact.library.ArtifactBatchDownloadService;
import com.flocier.application.agent.artifact.library.ArtifactBatchLimitException;
import com.flocier.application.agent.artifact.library.ArtifactLibraryService;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.artifact.content.ArtifactStorageType;
import com.flocier.infrastructure.artifact.adapter.LocalArtifactContentStoreBackend;
import com.flocier.infrastructure.artifact.service.RoutingArtifactContentStore;
import com.flocier.types.artifact.exception.ArtifactContentAccessException;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** 产物批量下载：zip 内容、重名去重、不可用 409、单文件/总量 413、临时文件回收。 */
public class ArtifactBatchDownloadServiceTest {

    @Rule
    public TemporaryFolder temporary = new TemporaryFolder();

    @Test
    public void archiveIncludesOrderedEntriesAndRemovesTempAfterClose() throws Exception {
        LocalArtifactContentStoreBackend backend =
                new LocalArtifactContentStoreBackend(temporary.getRoot().toString());
        RoutingArtifactContentStore store = new RoutingArtifactContentStore(List.of(backend));
        ArtifactLibraryService library = mock(ArtifactLibraryService.class);
        List<ArtifactLedgerEntity> artifacts = List.of(
                artifact("a1", "v1/artifacts/a1/content", "report.md"),
                artifact("a2", "v1/artifacts/a2/content", "report.md"));
        when(library.requireReadableInOrder(List.of("a1", "a2"))).thenReturn(artifacts);
        write(temporary.getRoot().toPath(), "v1/artifacts/a1/content", "first");
        write(temporary.getRoot().toPath(), "v1/artifacts/a2/content", "second");

        ArtifactBatchDownloadService service = new ArtifactBatchDownloadService(library, store, 1024, 4096);
        ArtifactBatchDownloadService.ArtifactBatchArchive archive =
                service.archive(List.of("a1", "a2"));
        Path zipPath = archive.path();
        try (archive) {
            assertTrue(Files.exists(zipPath));
            assertEquals("artifacts.zip", archive.fileName());
            assertEquals(2, archive.artifactCount());
            assertEquals(11, archive.totalBytes());
            assertEquals(Files.size(zipPath), archive.archiveBytes());

            List<String> names = new ArrayList<>();
            List<String> contents = new ArrayList<>();
            try (ZipInputStream zip = new ZipInputStream(
                    new ByteArrayInputStream(Files.readAllBytes(zipPath)), StandardCharsets.UTF_8)) {
                ZipEntry entry;
                while ((entry = zip.getNextEntry()) != null) {
                    names.add(entry.getName());
                    contents.add(new String(zip.readAllBytes(), StandardCharsets.UTF_8));
                }
            }
            assertEquals(List.of("report.md", "report (1).md"), names);
            assertEquals(List.of("first", "second"), contents);
        }
        assertFalse("close() 后临时 zip 必须删除", Files.exists(zipPath));
    }

    @Test
    public void perFileAndTotalLimitsRejectBeforeResponse() throws Exception {
        LocalArtifactContentStoreBackend backend =
                new LocalArtifactContentStoreBackend(temporary.getRoot().toString());
        RoutingArtifactContentStore store = new RoutingArtifactContentStore(List.of(backend));
        ArtifactLibraryService library = mock(ArtifactLibraryService.class);
        when(library.requireReadableInOrder(List.of("a1"))).thenReturn(
                List.of(artifact("a1", "v1/artifacts/a1/content", "big.md")));
        write(temporary.getRoot().toPath(), "v1/artifacts/a1/content", "12345");

        ArtifactBatchDownloadService singleLimit = new ArtifactBatchDownloadService(library, store, 4, 100);
        ArtifactBatchLimitException perFile = assertThrows(ArtifactBatchLimitException.class,
                () -> singleLimit.archive(List.of("a1")));
        assertEquals(ArtifactBatchDownloadService.CODE_FILE_TOO_LARGE, perFile.getCode());

        when(library.requireReadableInOrder(List.of("a1", "a2"))).thenReturn(List.of(
                artifact("a1", "v1/artifacts/a1/content", "one.md"),
                artifact("a2", "v1/artifacts/a2/content", "two.md")));
        write(temporary.getRoot().toPath(), "v1/artifacts/a1/content", "1234");
        write(temporary.getRoot().toPath(), "v1/artifacts/a2/content", "5678");

        ArtifactBatchDownloadService totalLimit = new ArtifactBatchDownloadService(library, store, 4, 6);
        ArtifactBatchLimitException total = assertThrows(ArtifactBatchLimitException.class,
                () -> totalLimit.archive(List.of("a1", "a2")));
        assertEquals(ArtifactBatchDownloadService.CODE_TOTAL_TOO_LARGE, total.getCode());
    }

    @Test
    public void unavailableContentMapsTo409BusinessErrorNot500() throws Exception {
        LocalArtifactContentStoreBackend backend =
                new LocalArtifactContentStoreBackend(temporary.getRoot().toString());
        RoutingArtifactContentStore store = new RoutingArtifactContentStore(List.of(backend));
        ArtifactLibraryService library = mock(ArtifactLibraryService.class);
        when(library.requireReadableInOrder(List.of("gone"))).thenReturn(
                List.of(artifact("gone", "v1/artifacts/gone/content", "gone.md")));

        ArtifactBatchDownloadService service = new ArtifactBatchDownloadService(library, store, 1024, 4096);
        ArtifactContentAccessException unavailable = assertThrows(ArtifactContentAccessException.class,
                () -> service.archive(List.of("gone")));

        assertEquals("ARTIFACT_UNAVAILABLE", unavailable.getCode());
        assertEquals("UNAVAILABLE", unavailable.getState().name());
    }

    private ArtifactLedgerEntity artifact(String id, String storageKey, String fileName) {
        return ArtifactLedgerEntity.builder()
                .artifactId(id).runId("run").sessionId("session")
                .artifactRole("output").visibility("visible")
                .artifactType("file").artifactName(fileName).fileName(fileName)
                .storageType(ArtifactStorageType.LOCAL).storageKey(storageKey)
                .deleted(0).build();
    }

    private void write(Path root, String key, String content) throws Exception {
        Path target = root.resolve(key);
        Files.createDirectories(target.getParent());
        Files.writeString(target, content, StandardCharsets.UTF_8);
    }
}
