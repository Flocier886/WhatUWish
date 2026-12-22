package com.flocier.application.agent.artifact.library;

import com.flocier.domain.agent.artifact.content.ArtifactContentLocator;
import com.flocier.domain.agent.artifact.content.ArtifactContentStore;
import com.flocier.domain.agent.artifact.content.ArtifactStoredContent;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.types.artifact.exception.ArtifactContentAccessException;
import com.flocier.types.artifact.exception.ArtifactContentStoreException;
import com.flocier.types.artifact.model.ArtifactAccessState;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * 产物库批量下载：把多个可读产物按请求顺序打成一个 zip 临时文件。
 *
 * <p>归属与可读性由 {@link ArtifactLibraryService} 统一判定；任一条目不存在/无权时整体 404，
 * 任一条目内容不可用时整体 409，不返回“缺文件的半成品包”。大小限制在响应提交前与
 * 实际写出时各核验一次；临时文件由流式输出结束后关闭。</p>
 */
@Service
public class ArtifactBatchDownloadService {

    public static final String CODE_FILE_TOO_LARGE = "ARTIFACT_BATCH_FILE_TOO_LARGE";
    public static final String CODE_TOTAL_TOO_LARGE = "ARTIFACT_BATCH_TOO_LARGE";
    public static final String ARCHIVE_FILE_NAME = "artifacts.zip";

    private static final int MAX_ENTRY_NAME_LENGTH = 200;
    private static final int BUFFER_BYTES = 8192;

    private final ArtifactLibraryService libraryService;
    private final ArtifactContentStore contentStore;
    private final long maxFileBytes;
    private final long maxTotalBytes;

    public ArtifactBatchDownloadService(
            ArtifactLibraryService libraryService,
            ArtifactContentStore contentStore,
            @Value("${artifact.library.batch-download.max-file-bytes:104857600}") long maxFileBytes,
            @Value("${artifact.library.batch-download.max-total-bytes:524288000}") long maxTotalBytes) {
        if (maxFileBytes < 1 || maxTotalBytes < 1 || maxFileBytes > maxTotalBytes) {
            throw new IllegalArgumentException("产物批量下载限制配置无效");
        }
        this.libraryService = libraryService;
        this.contentStore = contentStore;
        this.maxFileBytes = maxFileBytes;
        this.maxTotalBytes = maxTotalBytes;
    }

    public ArtifactBatchArchive archive(List<String> artifactIds) {
        List<ArtifactLedgerEntity> artifacts = libraryService.requireReadableInOrder(artifactIds);

        long declaredTotal = 0;
        for (ArtifactLedgerEntity artifact : artifacts) {
            ArtifactStoredContent stored = inspect(artifact);
            if (stored.getSize() > maxFileBytes) {
                throw new ArtifactBatchLimitException(CODE_FILE_TOO_LARGE, "单个产物超过批量下载大小限制");
            }
            long next = declaredTotal + stored.getSize();
            if (next < declaredTotal || next > maxTotalBytes) {
                throw new ArtifactBatchLimitException(CODE_TOTAL_TOO_LARGE, "产物批量下载总量超过大小限制");
            }
            declaredTotal = next;
        }

        Path temp = null;
        try {
            temp = Files.createTempFile("artifact-batch-", ".zip");
            Set<String> usedNames = new HashSet<>();
            long actualTotal = 0;
            try (OutputStream output = Files.newOutputStream(temp);
                 ZipOutputStream zip = new ZipOutputStream(output, StandardCharsets.UTF_8)) {
                for (ArtifactLedgerEntity artifact : artifacts) {
                    String entryName = uniqueName(safeFileName(artifact), usedNames);
                    zip.putNextEntry(new ZipEntry(entryName));
                    long entryBytes = 0;
                    byte[] buffer = new byte[BUFFER_BYTES];
                    try (InputStream content = openDownload(artifact)) {
                        int read;
                        while ((read = content.read(buffer)) != -1) {
                            entryBytes += read;
                            if (entryBytes > maxFileBytes) {
                                throw new ArtifactBatchLimitException(CODE_FILE_TOO_LARGE,
                                        "单个产物超过批量下载大小限制");
                            }
                            if (entryBytes > maxTotalBytes - actualTotal) {
                                throw new ArtifactBatchLimitException(CODE_TOTAL_TOO_LARGE,
                                        "产物批量下载总量超过大小限制");
                            }
                            zip.write(buffer, 0, read);
                        }
                    }
                    zip.closeEntry();
                    actualTotal += entryBytes;
                }
            }
            return new ArtifactBatchArchive(temp, ARCHIVE_FILE_NAME, artifacts.size(), actualTotal,
                    Files.size(temp));
        } catch (IOException failure) {
            deleteQuietly(temp);
            throw new IllegalStateException("产物批量下载打包失败", failure);
        } catch (RuntimeException failure) {
            deleteQuietly(temp);
            throw failure;
        }
    }

    private ArtifactStoredContent inspect(ArtifactLedgerEntity artifact) {
        ArtifactContentLocator locator = locator(artifact);
        if (locator.isEmpty()) {
            throw unavailable();
        }
        try {
            return contentStore.inspect(locator);
        } catch (ArtifactContentStoreException exception) {
            throw unavailable();
        }
    }

    /** 预检通过后对象仍可能消失；在响应提交前统一收敛为 409，而不是 500。 */
    private InputStream openDownload(ArtifactLedgerEntity artifact) {
        try {
            return contentStore.openDownload(locator(artifact));
        } catch (ArtifactContentStoreException exception) {
            throw unavailable();
        }
    }

    private ArtifactContentLocator locator(ArtifactLedgerEntity artifact) {
        return new ArtifactContentLocator(artifact.getStorageType(), artifact.getStorageKey(),
                artifact.getStorageRef());
    }

    private ArtifactContentAccessException unavailable() {
        return new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE, "ARTIFACT_UNAVAILABLE");
    }

    private String safeFileName(ArtifactLedgerEntity artifact) {
        String raw = StringUtils.firstNonBlank(artifact.getFileName(), artifact.getArtifactName(),
                artifact.getArtifactId());
        String value = raw == null ? "" : raw
                .replaceAll("[\\\\/:*?\"<>|]", "_")
                .replaceAll("\\p{Cntrl}", "")
                .trim();
        if (value.isBlank() || ".".equals(value) || "..".equals(value)) {
            return "artifact";
        }
        if (value.length() > MAX_ENTRY_NAME_LENGTH) {
            int dot = value.lastIndexOf('.');
            String extension = dot > 0 && value.length() - dot <= 20 ? value.substring(dot) : "";
            value = value.substring(0, MAX_ENTRY_NAME_LENGTH - extension.length()) + extension;
        }
        return value;
    }

    private String uniqueName(String name, Set<String> usedNames) {
        String base = name;
        String extension = "";
        int dot = name.lastIndexOf('.');
        if (dot > 0) {
            base = name.substring(0, dot);
            extension = name.substring(dot);
        }
        String candidate = name;
        int index = 1;
        while (!usedNames.add(candidate.toLowerCase(Locale.ROOT))) {
            candidate = base + " (" + index++ + ")" + extension;
        }
        return candidate;
    }

    private void deleteQuietly(Path path) {
        if (path == null) {
            return;
        }
        try {
            Files.deleteIfExists(path);
        } catch (IOException ignored) {
            // 清理失败不影响主异常；临时文件由系统临时目录兜底回收。
        }
    }

    /** zip 结果；close() 删除临时文件，供控制器在流式写出后释放。 */
    public record ArtifactBatchArchive(Path path, String fileName, int artifactCount, long totalBytes,
                                       long archiveBytes) implements AutoCloseable {
        @Override
        public void close() {
            if (path == null) {
                return;
            }
            try {
                Files.deleteIfExists(path);
            } catch (IOException ignored) {
                // 响应已结束；临时文件删除失败只影响磁盘回收，不回写客户端。
            }
        }
    }
}
