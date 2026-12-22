package com.flocier.domain.agent.runtime.agent.tool.cli;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.workspace.RunWorkspaceService;
import com.flocier.domain.agent.runtime.workspace.WorkspaceArtifactRegistrationService;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Stream;

/**
 * 对 capture root（或旧的工作区 diff）做逐文件校验与登记。
 *
 * <p>上限按“本次候选文件”整体判定：数量或总量超限时不登记任何文件，超限文件与失败项
 * 都进入 skipped；成功项才调用既有登记入口。登记失败不吞异常文案，只返回结构化 reason。</p>
 */
public final class CliArtifactMaterializer {
    private final RunWorkspaceService workspace;
    private final WorkspaceArtifactRegistrationService registration;
    private final CliArtifactCaptureLimits limits;

    public CliArtifactMaterializer(RunWorkspaceService workspace,
                                   WorkspaceArtifactRegistrationService registration,
                                   CliArtifactCaptureLimits limits) {
        this.workspace = workspace;
        this.registration = registration;
        this.limits = limits;
    }

    /** 显式输出根：只扫描 capture root。 */
    public CaptureOutcome captureDeclared(AgentContext context, Path captureRoot, String toolCallId) {
        return captureDeclared(context, captureRoot, toolCallId, null);
    }

    /** 显式输出根：排除本次租约期间由并行非 CLI 工具写入的路径（OM-08）。 */
    public CaptureOutcome captureDeclared(AgentContext context, Path captureRoot, String toolCallId,
                                          CliArtifactLease lease) {
        return collect(context, captureRoot, null, toolCallId, lease);
    }

    /** 旧命令兜底：前后快照只归属本次调用；before 为执行前快照的绝对路径集合。 */
    public CaptureOutcome captureWorkspaceDiff(AgentContext context, Path workspaceRoot,
                                               Set<String> before, String toolCallId) {
        return captureWorkspaceDiff(context, workspaceRoot, before, toolCallId, null);
    }

    /** 旧命令兜底：排除本次租约期间由并行非 CLI 工具写入的路径，避免误归属（OM-08）。 */
    public CaptureOutcome captureWorkspaceDiff(AgentContext context, Path workspaceRoot,
                                               Set<String> before, String toolCallId,
                                               CliArtifactLease lease) {
        return collect(context, workspaceRoot, before == null ? Set.of() : before, toolCallId, lease);
    }

    private CaptureOutcome collect(AgentContext context, Path scanRoot, Set<String> before,
                                   String toolCallId, CliArtifactLease lease) {
        Path workspaceRoot;
        try {
            workspaceRoot = workspace.root(context).toAbsolutePath().normalize();
        } catch (RuntimeException unavailable) {
            return new CaptureOutcome(List.of(), List.of(),
                    CliArtifactFailure.CAPTURE_OUTSIDE_WORKSPACE.code(),
                    CliArtifactFailure.CAPTURE_OUTSIDE_WORKSPACE.message());
        }
        Path realWorkspace = realOrNormalized(workspaceRoot);
        Set<String> baseline = before == null ? Set.of() : before;
        List<Map<String, Object>> skipped = new ArrayList<>();
        Set<Path> candidates = new LinkedHashSet<>();
        try (Stream<Path> walk = Files.walk(scanRoot, Math.max(1, limits.maxDepth()))) {
            for (Path path : walk.toList()) {
                if (path.equals(scanRoot)) continue;
                if (Files.isSymbolicLink(path)) {
                    skipped.add(skipRow(context, path, CliArtifactFailure.CAPTURE_SYMLINK_REJECTED, null));
                    continue;
                }
                if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) continue;
                Path absolute = path.toAbsolutePath().normalize();
                if (baseline.contains(absolute.toString())) continue;
                if (lease != null && lease.isExternallyClaimed(absolute)) continue;
                Path real;
                try {
                    real = absolute.toRealPath();
                } catch (IOException unreadable) {
                    skipped.add(skipRow(context, absolute, CliArtifactFailure.CAPTURE_REGISTRATION_FAILED, null));
                    continue;
                }
                if (lease != null && lease.isExternallyClaimed(real)) continue;
                if (!real.startsWith(realWorkspace)) {
                    skipped.add(skipRow(context, absolute, CliArtifactFailure.CAPTURE_OUTSIDE_WORKSPACE, null));
                    continue;
                }
                candidates.add(real);
            }
        } catch (IOException | UncheckedIOException scanFailure) {
            return new CaptureOutcome(List.of(), skipped,
                    CliArtifactFailure.CAPTURE_REGISTRATION_FAILED.code(), "扫描生成文件失败");
        }

        if (candidates.isEmpty()) {
            return new CaptureOutcome(List.of(), skipped, null, null);
        }
        List<Path> ordered = candidates.stream().sorted().toList();
        if (ordered.size() > limits.maxFiles()) {
            for (Path path : ordered) {
                skipped.add(skipRow(context, path, CliArtifactFailure.CAPTURE_TOO_MANY_FILES, null));
            }
            return new CaptureOutcome(List.of(), skipped,
                    CliArtifactFailure.CAPTURE_TOO_MANY_FILES.code(),
                    CliArtifactFailure.CAPTURE_TOO_MANY_FILES.message());
        }

        Map<Path, Long> sizes = new LinkedHashMap<>();
        List<Path> readable = new ArrayList<>();
        long total = 0;
        CliArtifactFailure firstFailure = CliArtifactFailure.NONE;
        for (Path path : ordered) {
            try {
                long size = Files.size(path);
                sizes.put(path, size);
                readable.add(path);
                total += size;
            } catch (IOException unreadable) {
                // size 失败即移出候选，不能在登记循环里对同一路径再追加一次 skipped。
                skipped.add(skipRow(context, path, CliArtifactFailure.CAPTURE_REGISTRATION_FAILED, null));
                firstFailure = CliArtifactFailure.CAPTURE_REGISTRATION_FAILED;
            }
        }
        if (total > limits.totalBytes()) {
            for (Path path : readable) {
                skipped.add(skipRow(context, path, CliArtifactFailure.CAPTURE_TOTAL_TOO_LARGE, sizes.get(path)));
            }
            return new CaptureOutcome(List.of(), skipped,
                    CliArtifactFailure.CAPTURE_TOTAL_TOO_LARGE.code(),
                    CliArtifactFailure.CAPTURE_TOTAL_TOO_LARGE.message());
        }

        List<Map<String, Object>> artifacts = new ArrayList<>();
        for (Path path : readable) {
            long size = sizes.getOrDefault(path, -1L);
            if (size > limits.maxFileBytes()) {
                skipped.add(skipRow(context, path, CliArtifactFailure.CAPTURE_FILE_TOO_LARGE, size));
                firstFailure = firstFailure == CliArtifactFailure.NONE
                        ? CliArtifactFailure.CAPTURE_FILE_TOO_LARGE : firstFailure;
                continue;
            }
            try {
                Map<String, Object> registered = registration.registerHostCliOutput(
                        context, path, toolCallId);
                Map<String, Object> artifact = new LinkedHashMap<>();
                artifact.put("path", registered.get("path"));
                artifact.put("artifactId", registered.get("artifactId"));
                artifact.put("name", registered.get("name"));
                artifact.put("bytes", registered.get("bytes"));
                artifact.put("registered", Boolean.TRUE);
                artifacts.add(artifact);
            } catch (Exception registrationFailure) {
                skipped.add(skipRow(context, path, CliArtifactFailure.CAPTURE_REGISTRATION_FAILED, size));
                if (firstFailure == CliArtifactFailure.NONE) {
                    firstFailure = CliArtifactFailure.CAPTURE_REGISTRATION_FAILED;
                }
            }
        }
        if (firstFailure == CliArtifactFailure.NONE) {
            return new CaptureOutcome(artifacts, skipped, null, null);
        }
        return new CaptureOutcome(artifacts, skipped, firstFailure.code(), firstFailure.message());
    }

    private Map<String, Object> skipRow(AgentContext context, Path path,
                                        CliArtifactFailure reason, Long bytes) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("path", displayPath(context, path));
        row.put("name", path.getFileName() == null ? "file" : path.getFileName().toString());
        row.put("reason", reason.code());
        row.put("message", reason.message());
        if (bytes != null && bytes >= 0) row.put("bytes", bytes);
        return row;
    }

    /** 结果里只出现工作区相对路径；无法相对化时退化到 basename，绝不泄露绝对路径。 */
    private String displayPath(AgentContext context, Path path) {
        try {
            Path root = workspace.root(context).toAbsolutePath().normalize();
            Path absolute = path.toAbsolutePath().normalize();
            if (absolute.startsWith(root)) {
                return root.relativize(absolute).toString().replace('\\', '/');
            }
        } catch (RuntimeException ignored) {
            // 工作区不可用时仍只展示 basename。
        }
        return path.getFileName() == null ? "file" : path.getFileName().toString();
    }

    private static Path realOrNormalized(Path path) {
        try {
            return path.toRealPath();
        } catch (IOException ignored) {
            return path.toAbsolutePath().normalize();
        }
    }

    public record CaptureOutcome(List<Map<String, Object>> artifacts,
                                 List<Map<String, Object>> skipped,
                                 String errorCode, String errorMessage) {
        public boolean hasError() {
            return errorCode != null && !errorCode.isBlank();
        }
    }
}
