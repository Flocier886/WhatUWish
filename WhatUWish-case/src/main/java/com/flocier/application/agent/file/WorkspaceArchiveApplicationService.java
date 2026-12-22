package com.flocier.application.agent.file;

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
 * 会话工作区打包：把会话内全部可用文件压成一个 zip。
 *
 * <p>先写临时文件再交给 HTTP 流式输出，原因是：大小/归属/存储异常都能在响应提交前
 * 收敛为明确的 404/413/409，且 zip 压缩过程不占用与响应体等长的堆内存。临时文件由
 * 控制器在流式写出结束后关闭删除。</p>
 */
@Service
public class WorkspaceArchiveApplicationService {

    public static final String CODE_FILE_TOO_LARGE = "FILE_ARCHIVE_FILE_TOO_LARGE";
    public static final String CODE_TOTAL_TOO_LARGE = "FILE_ARCHIVE_TOO_LARGE";

    private static final int MAX_ENTRY_NAME_LENGTH = 200;

    private final ConversationFileService files;
    private final long maxFileBytes;
    private final long maxTotalBytes;

    public WorkspaceArchiveApplicationService(
            ConversationFileService files,
            @Value("${conversation.files.archive.max-file-bytes:104857600}") long maxFileBytes,
            @Value("${conversation.files.archive.max-total-bytes:524288000}") long maxTotalBytes) {
        if (maxFileBytes < 1 || maxTotalBytes < 1 || maxFileBytes > maxTotalBytes) {
            throw new IllegalArgumentException("工作区打包限制配置无效");
        }
        this.files = files;
        this.maxFileBytes = maxFileBytes;
        this.maxTotalBytes = maxTotalBytes;
    }

    /**
     * 生成 zip 临时文件；空会话返回 {@link WorkspaceArchive#empty()}。
     *
     * <p>{@link ConversationFileService#list(String)} 已经完成会话归属校验，跨用户/
     * 未知会话由文件访问异常统一收敛为 404。</p>
     */
    public WorkspaceArchive archive(String sessionId) {
        String fileName = "workspace-" + safeSessionId(sessionId) + ".zip";
        List<ConversationFileView> ready = files.list(sessionId).stream()
                .filter(ConversationFileView::downloadSupported)
                .toList();
        if (ready.isEmpty()) {
            return WorkspaceArchive.empty(fileName);
        }

        // 先按元数据快速失败（避免明显超限时仍开始读取/打包）。
        long declaredTotalBytes = 0;
        for (ConversationFileView file : ready) {
            if (file.size() > maxFileBytes) {
                throw new WorkspaceArchiveLimitException(CODE_FILE_TOO_LARGE,
                        "单个文件超过打包大小限制");
            }
            long next = declaredTotalBytes + file.size();
            if (next < declaredTotalBytes || next > maxTotalBytes) {
                throw new WorkspaceArchiveLimitException(CODE_TOTAL_TOO_LARGE,
                        "工作区文件总量超过打包大小限制");
            }
            declaredTotalBytes = next;
        }

        Path temp = null;
        try {
            temp = Files.createTempFile("workspace-archive-", ".zip");
            Set<String> usedNames = new HashSet<>();
            long actualTotalBytes = 0;
            try (OutputStream output = Files.newOutputStream(temp);
                 ZipOutputStream zip = new ZipOutputStream(output, StandardCharsets.UTF_8)) {
                for (ConversationFileView file : ready) {
                    String entryName = uniqueName(safeFileName(file.name()), usedNames);
                    zip.putNextEntry(new ZipEntry(entryName));
                    long entryBytes = 0;
                    byte[] buffer = new byte[8192];
                    try (InputStream content = files.download(sessionId, file.fileId())) {
                        int read;
                        while ((read = content.read(buffer)) != -1) {
                            entryBytes += read;
                            // 按实际写出字节二次核验：元数据可能小于真实内容或限额边界漂移。
                            if (entryBytes > maxFileBytes) {
                                throw new WorkspaceArchiveLimitException(CODE_FILE_TOO_LARGE,
                                        "单个文件超过打包大小限制");
                            }
                            if (entryBytes > maxTotalBytes - actualTotalBytes) {
                                throw new WorkspaceArchiveLimitException(CODE_TOTAL_TOO_LARGE,
                                        "工作区文件总量超过打包大小限制");
                            }
                            zip.write(buffer, 0, read);
                        }
                    }
                    zip.closeEntry();
                    actualTotalBytes += entryBytes;
                }
            }
            return new WorkspaceArchive(temp, fileName, ready.size(), actualTotalBytes, Files.size(temp));
        } catch (IOException | RuntimeException failure) {
            deleteQuietly(temp);
            if (failure instanceof RuntimeException runtime) {
                throw runtime;
            }
            throw new IllegalStateException("工作区打包失败", failure);
        }
    }

    /** 替换 Windows/Unix 非法字符与控制字符；保留扩展名并限制长度。 */
    static String safeFileName(String raw) {
        String value = raw == null ? "" : raw
                .replaceAll("[\\\\/:*?\"<>|]", "_")
                .replaceAll("\\p{Cntrl}", "")
                .trim();
        if (value.isBlank() || ".".equals(value) || "..".equals(value)) {
            return "file";
        }
        if (value.length() > MAX_ENTRY_NAME_LENGTH) {
            int dot = value.lastIndexOf('.');
            String extension = dot > 0 && value.length() - dot <= 20 ? value.substring(dot) : "";
            value = value.substring(0, MAX_ENTRY_NAME_LENGTH - extension.length()) + extension;
        }
        return value;
    }

    /** 会话 ID 用于 zip 文件名：同样清洗非法字符，空值降级为 session。 */
    static String safeSessionId(String sessionId) {
        String value = sessionId == null ? "" : sessionId
                .replaceAll("[\\\\/:*?\"<>|]", "_")
                .replaceAll("\\p{Cntrl}", "")
                .trim();
        if (value.isBlank() || ".".equals(value) || "..".equals(value)) {
            return "session";
        }
        return value.length() > 100 ? value.substring(0, 100) : value;
    }

    /** 重名不覆盖：在扩展名前追加 “ (n)”；大小写不敏感，避免 Windows 解压冲突。 */
    static String uniqueName(String name, Set<String> usedNames) {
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
        if (path == null) return;
        try {
            Files.deleteIfExists(path);
        } catch (IOException ignored) {
            // 清理失败不影响主异常；临时文件由系统临时目录兜底回收。
        }
    }

    /** zip 结果；close() 删除临时文件，供控制器在流式写出后释放。 */
    public record WorkspaceArchive(Path path, String fileName, int fileCount, long totalBytes,
                                   long archiveBytes) implements AutoCloseable {

        public static WorkspaceArchive empty(String fileName) {
            return new WorkspaceArchive(null, fileName, 0, 0, 0);
        }

        public boolean empty() {
            return path == null;
        }

        @Override
        public void close() {
            if (path == null) return;
            try {
                Files.deleteIfExists(path);
            } catch (IOException ignored) {
                // 响应已结束；临时文件删除失败只影响磁盘回收，不回写客户端。
            }
        }
    }
}
