package com.flocier.test.domain.file;

import com.flocier.application.agent.file.ConversationFileService;
import com.flocier.application.agent.file.ConversationFileView;
import com.flocier.application.agent.file.WorkspaceArchiveApplicationService;
import com.flocier.application.agent.file.WorkspaceArchiveApplicationService.WorkspaceArchive;
import com.flocier.application.agent.file.WorkspaceArchiveLimitException;
import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** 工作区 zip：空会话、文件名清洗、重名、单文件/总量超限与原始字节。 */
public class WorkspaceArchiveApplicationServiceTest {

    private static final String SESSION = "session/1";

    @Test
    public void emptySessionProducesNoArchiveFile() {
        ConversationFileService files = mock(ConversationFileService.class);
        when(files.list(SESSION)).thenReturn(List.of());

        WorkspaceArchive archive = service(files, 1024, 4096).archive(SESSION);

        assertTrue(archive.empty());
        assertEquals(0, archive.fileCount());
        assertEquals("workspace-session_1.zip", archive.fileName());
        archive.close();
    }

    @Test
    public void removedFilesDoNotCountAsDownloadableContent() {
        ConversationFileService files = mock(ConversationFileService.class);
        when(files.list(SESSION)).thenReturn(List.of(view("f1", "gone.txt", 3, false)));

        assertTrue(service(files, 1024, 4096).archive(SESSION).empty());
    }

    @Test
    public void unsafeNamesAreSanitizedAndDuplicatesGetSuffix() throws Exception {
        ConversationFileService files = mock(ConversationFileService.class);
        when(files.list(SESSION)).thenReturn(List.of(
                view("f1", "a.txt", 1, true),
                view("f2", "a.txt", 1, true),
                view("f3", "sub/dir:q?.txt", 1, true)));
        stubContent(files, "f1", "1");
        stubContent(files, "f2", "2");
        stubContent(files, "f3", "3");

        try (WorkspaceArchive archive = service(files, 1024, 4096).archive(SESSION)) {
            assertEquals(3, archive.fileCount());
            assertEquals(List.of("a.txt", "a (1).txt", "sub_dir_q_.txt"), entryNames(archive.path()));
        }
    }

    @Test
    public void singleFileOverLimitRejectsWithStableCode() {
        ConversationFileService files = mock(ConversationFileService.class);
        when(files.list(SESSION)).thenReturn(List.of(view("f1", "big.bin", 11, true)));

        WorkspaceArchiveLimitException failure = assertThrows(WorkspaceArchiveLimitException.class,
                () -> service(files, 10, 100).archive(SESSION));
        assertEquals(WorkspaceArchiveApplicationService.CODE_FILE_TOO_LARGE, failure.getCode());
    }

    @Test
    public void totalOverLimitRejectsWithStableCode() {
        ConversationFileService files = mock(ConversationFileService.class);
        when(files.list(SESSION)).thenReturn(List.of(
                view("f1", "a.bin", 10, true),
                view("f2", "b.bin", 10, true)));

        WorkspaceArchiveLimitException failure = assertThrows(WorkspaceArchiveLimitException.class,
                () -> service(files, 10, 15).archive(SESSION));
        assertEquals(WorkspaceArchiveApplicationService.CODE_TOTAL_TOO_LARGE, failure.getCode());
    }

    @Test
    public void actualFileBytesOverLimitRejectsEvenWhenMetadataUnderreports() {
        ConversationFileService files = mock(ConversationFileService.class);
        when(files.list(SESSION)).thenReturn(List.of(view("f1", "lying.bin", 1, true)));
        stubContent(files, "f1", "0123456789");

        WorkspaceArchiveLimitException failure = assertThrows(WorkspaceArchiveLimitException.class,
                () -> service(files, 5, 100).archive(SESSION));
        assertEquals(WorkspaceArchiveApplicationService.CODE_FILE_TOO_LARGE, failure.getCode());
    }

    @Test
    public void actualTotalBytesOverLimitRejectsEvenWhenMetadataUnderreports() {
        ConversationFileService files = mock(ConversationFileService.class);
        when(files.list(SESSION)).thenReturn(List.of(
                view("f1", "a.bin", 1, true),
                view("f2", "b.bin", 1, true)));
        stubContent(files, "f1", "012345");
        stubContent(files, "f2", "012345");

        WorkspaceArchiveLimitException failure = assertThrows(WorkspaceArchiveLimitException.class,
                () -> service(files, 10, 10).archive(SESSION));
        assertEquals(WorkspaceArchiveApplicationService.CODE_TOTAL_TOO_LARGE, failure.getCode());
    }

    @Test
    public void actualBytesWithinInclusiveLimitsSucceedAndReportVerifiedTotal() throws Exception {
        ConversationFileService files = mock(ConversationFileService.class);
        when(files.list(SESSION)).thenReturn(List.of(
                view("f1", "a.bin", 1, true),
                view("f2", "b.bin", 1, true)));
        stubContent(files, "f1", "01234");
        stubContent(files, "f2", "56789");

        try (WorkspaceArchive archive = service(files, 5, 10).archive(SESSION)) {
            assertEquals(2, archive.fileCount());
            // 返回实际核验字节数，而不是元数据总和。
            assertEquals(10L, archive.totalBytes());
            assertEquals(Files.size(archive.path()), archive.archiveBytes());
            assertArrayEquals("01234".getBytes(StandardCharsets.UTF_8),
                    entryBytes(archive.path()).get("a.bin"));
            assertArrayEquals("56789".getBytes(StandardCharsets.UTF_8),
                    entryBytes(archive.path()).get("b.bin"));
        }
    }

    @Test
    public void archiveCarriesOriginalBytesAndDeletesTempOnClose() throws Exception {
        ConversationFileService files = mock(ConversationFileService.class);
        when(files.list(SESSION)).thenReturn(List.of(
                view("f1", "one.txt", 3, true),
                view("f2", "two.txt", 3, true)));
        stubContent(files, "f1", "one");
        stubContent(files, "f2", "two");

        WorkspaceArchive archive = service(files, 1024, 4096).archive(SESSION);
        Path path = archive.path();
        Map<String, byte[]> entries = entryBytes(path);
        assertArrayEquals("one".getBytes(StandardCharsets.UTF_8), entries.get("one.txt"));
        assertArrayEquals("two".getBytes(StandardCharsets.UTF_8), entries.get("two.txt"));
        assertTrue(Files.exists(path));

        archive.close();
        assertFalse(Files.exists(path));
    }

    private WorkspaceArchiveApplicationService service(ConversationFileService files, long maxFile, long maxTotal) {
        return new WorkspaceArchiveApplicationService(files, maxFile, maxTotal);
    }

    private ConversationFileView view(String fileId, String name, long size, boolean downloadable) {
        return new ConversationFileView(fileId, SESSION, name, "application/octet-stream", size,
                downloadable ? "READY" : "REMOVED", Instant.EPOCH, null, downloadable);
    }

    private void stubContent(ConversationFileService files, String fileId, String content) {
        when(files.download(SESSION, fileId))
                .thenAnswer(invocation -> stream(content));
    }

    private InputStream stream(String content) {
        return new ByteArrayInputStream(content.getBytes(StandardCharsets.UTF_8));
    }

    private List<String> entryNames(Path zip) throws IOException {
        List<String> names = new ArrayList<>();
        try (ZipInputStream input = new ZipInputStream(Files.newInputStream(zip), StandardCharsets.UTF_8)) {
            ZipEntry entry;
            while ((entry = input.getNextEntry()) != null) {
                names.add(entry.getName());
            }
        }
        return names;
    }

    private Map<String, byte[]> entryBytes(Path zip) throws IOException {
        Map<String, byte[]> entries = new LinkedHashMap<>();
        try (ZipInputStream input = new ZipInputStream(Files.newInputStream(zip), StandardCharsets.UTF_8)) {
            ZipEntry entry;
            while ((entry = input.getNextEntry()) != null) {
                entries.put(entry.getName(), input.readAllBytes());
            }
        }
        return entries;
    }
}
