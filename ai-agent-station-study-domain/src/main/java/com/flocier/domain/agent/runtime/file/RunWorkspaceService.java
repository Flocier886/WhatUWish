package com.flocier.domain.agent.runtime.file;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentLocator;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentStore;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;

/**
 * 每个 Run 独立的文件工作区，参考 master WorkspaceService 与 SessionFileMaterializer。
 * inputs/ 保存本轮选中文件的原始字节，outputs/ 供 Agent 写入；浏览器和模型均不接触宿主绝对路径。
 */
@Service
public class RunWorkspaceService {
    public static final String ROOT_ATTRIBUTE = "conversation.workspace.root";
    public static final String FILES_ATTRIBUTE = "conversation.workspace.files";
    @Value("${conversation.files.max-file-bytes:33554432}")
    private int maxInputBytes = 32 * 1024 * 1024;
    @Value("${conversation.files.workspace-max-file-bytes:33554432}")
    private long maxWorkspaceFileBytes = 32L * 1024 * 1024;
    @Value("${conversation.files.workspace-max-total-bytes:134217728}")
    private long maxWorkspaceTotalBytes = 128L * 1024 * 1024;
    @Value("${conversation.files.workspace-max-files:100}")
    private int maxWorkspaceFiles = 100;

    private final ArtifactContentStore contentStore;
    private final Path base;

    public RunWorkspaceService(ArtifactContentStore contentStore,
                               @Value("${conversation.files.workspace-root:data/run-workspaces}") String root) {
        this.contentStore = contentStore;
        this.base = Path.of(root).toAbsolutePath().normalize();
    }

    /**
     * 创建隔离目录并逐个物化选中文件；按记录的大小与 SHA-256 核对字节。
     * 全部成功后才向 AgentContext 发布相对路径清单，任一步失败则清理目录并阻止 Agent 使用假清单。
     */
    public List<MaterializedFile> prepare(AgentContext context, List<ConversationFileRecord> selected) {
        Path root = null;
        try {
            Files.createDirectories(base);
            root = Files.createTempDirectory(base, "run-");
            Files.createDirectory(root.resolve("inputs"));
            Files.createDirectory(root.resolve("outputs"));
            context.setAttribute(ROOT_ATTRIBUTE, root);
            List<MaterializedFile> files = new ArrayList<>();
            for (ConversationFileRecord file : selected == null ? List.<ConversationFileRecord>of() : selected) {
                String relative = "inputs/" + file.fileId() + "-" + safeName(file.displayName());
                Path target = resolve(root, relative, false);
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                long total = 0;
                try (InputStream input = contentStore.openDownload(new ArtifactContentLocator(
                        file.storageType(), file.storageKey(), null));
                     var output = Files.newOutputStream(target, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)) {
                    byte[] buffer = new byte[8192];
                    int read;
                    while ((read = input.read(buffer)) != -1) {
                        total += read;
                        if (total > maxInputBytes || total > file.fileSize()) throw new IOException("input size mismatch");
                        digest.update(buffer, 0, read);
                        output.write(buffer, 0, read);
                    }
                }
                if (total == 0 || total != file.fileSize()
                        || !HexFormat.of().formatHex(digest.digest()).equalsIgnoreCase(file.fileHash())) {
                    throw new IOException("input digest mismatch");
                }
                files.add(new MaterializedFile(file.fileId(), file.displayName(), file.mimeType(), total, relative));
            }
            List<MaterializedFile> snapshot = List.copyOf(files);
            context.setAttribute(FILES_ATTRIBUTE, snapshot);
            return snapshot;
        } catch (Exception failure) {
            if (root != null) {
                try { cleanup(root); }
                catch (RuntimeException cleanup) { failure.addSuppressed(cleanup); }
            }
            context.setAttribute(ROOT_ATTRIBUTE, null);
            context.setAttribute(FILES_ATTRIBUTE, null);
            throw new IllegalStateException("本轮输入文件无法准备，请检查文件是否仍可用并重试", failure);
        }
    }

    /** 获取当前 Run 的工作区根；尚未准备或已经清理时不能继续使用。 */
    public Path root(AgentContext context) {
        Path root = context == null ? null : context.getAttribute(ROOT_ATTRIBUTE);
        if (root == null || !root.startsWith(base) || !Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)) {
            throw new IllegalArgumentException("工作区未就绪");
        }
        return root;
    }

    /** 将 Agent 提供的相对路径解析为受控可读路径。 */
    public Path readable(AgentContext context, String path) {
        return resolve(root(context), path, false);
    }

    /** 写入只允许落在 outputs/，因此不能覆盖物化后的输入文件。 */
    public Path writable(AgentContext context, String path) {
        Path root = root(context);
        Path target = resolve(root, path, true);
        if (!target.startsWith(root.resolve("outputs")) || target.equals(root.resolve("outputs"))) {
            throw new IllegalArgumentException("只能写入 outputs/ 下的文件");
        }
        return target;
    }

    public String relative(AgentContext context, Path path) {
        return root(context).relativize(path).toString().replace('\\', '/');
    }

    /** Run 结束时清理临时目录和上下文路径，失败退出同样由执行链的 finally 调用。 */
    public void finish(AgentContext context) {
        if (context == null) return;
        Path root = context.getAttribute(ROOT_ATTRIBUTE);
        if (root != null) {
            cleanup(root);
            context.setAttribute(ROOT_ATTRIBUTE, null);
            context.setAttribute(FILES_ATTRIBUTE, null);
        }
    }

    /** 按新文件大小重算 outputs/ 的文件数与总容量；覆盖旧文件时不重复计入旧字节。 */
    public void checkWriteBudget(AgentContext context, Path target, long newBytes) throws IOException {
        if (newBytes < 0 || newBytes > maxWorkspaceFileBytes) {
            throw new IllegalArgumentException("单个工作区文件超过配置上限");
        }
        Path outputs = root(context).resolve("outputs");
        long bytes = 0;
        int files = 0;
        try (var paths = Files.walk(outputs)) {
            for (Path path : paths.filter(p -> Files.isRegularFile(p, LinkOption.NOFOLLOW_LINKS)).toList()) {
                files++;
                if (!path.equals(target)) bytes += Files.size(path);
            }
        }
        if ((!Files.exists(target, LinkOption.NOFOLLOW_LINKS) && files >= maxWorkspaceFiles)
                || bytes + newBytes > maxWorkspaceTotalBytes) {
            throw new IllegalArgumentException("工作区文件数或总容量已达到上限");
        }
    }

    /** 同时拒绝绝对路径、父目录越界及路径各段的符号链接，避免实际访问逃出 Run 根目录。 */
    private Path resolve(Path root, String path, boolean createParent) {
        if (path == null || path.isBlank()) throw new IllegalArgumentException("path 不能为空");
        Path relative = Path.of(path.replace('\\', '/'));
        if (relative.isAbsolute()) throw new IllegalArgumentException("只接受工作区相对路径");
        Path target = root.resolve(relative).normalize();
        if (!target.startsWith(root)) throw new IllegalArgumentException("路径超出工作区");
        try {
            Path current = root;
            for (Path segment : root.relativize(target)) {
                current = current.resolve(segment);
                if (Files.isSymbolicLink(current)) throw new IllegalArgumentException("符号链接路径不可访问");
            }
            if (createParent) Files.createDirectories(target.getParent());
            return target;
        } catch (IOException failure) {
            throw new IllegalArgumentException("工作区路径不可用", failure);
        }
    }

    private String safeName(String value) {
        String name = value == null ? "attachment.bin" : value.replace('\\', '/');
        name = name.substring(name.lastIndexOf('/') + 1).replaceAll("[^\\p{L}\\p{N}._-]", "_");
        if (name.isBlank() || ".".equals(name) || "..".equals(name)) name = "attachment.bin";
        return name.length() <= 180 ? name : name.substring(0, 180);
    }

    private void cleanup(Path root) {
        if (!root.startsWith(base)) return;
        try (var paths = Files.walk(root)) {
            paths.sorted((a, b) -> b.getNameCount() - a.getNameCount()).forEach(path -> {
                try { Files.deleteIfExists(path); }
                catch (IOException failure) { throw new IllegalStateException("工作区清理失败", failure); }
            });
        } catch (IOException failure) {
            throw new IllegalStateException("工作区清理失败", failure);
        }
    }

    /** 仅保留模型可见的安全元数据与相对路径，不暴露内容存储 locator。 */
    public record MaterializedFile(String fileId, String name, String mimeType, long size, String path) { }
}
