package com.flocier.domain.agent.runtime.agent.tool.cli;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.workspace.RunWorkspaceService;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * 解析 CLI 输出根并生成受控 capture plan。
 *
 * <p>目录标志（{@code --out-dir/--outdir/--output-dir} 与请求键 outputDir/outDir/output_dir/out_dir）
 * 重写为 capture root；文件标志（{@code -o/-O/--output/--out} 与请求键 output）重写为
 * {@code <captureRoot>/<原 basename>}，保留 curl/wget/yt-dlp 的文件名与模板语义。</p>
 *
 * <p>目录只接受 workspace 内 {@code outputs/} 下；目录逐段检查符号链接，并再次用
 * {@code toRealPath()} 校验真实路径仍在 workspace 内。文件标志的绝对路径只取 basename 后
 * 写入 capture root，不因文件路径本身在 workspace 外而拒绝。</p>
 */
public final class CliArtifactCapturePlanner {
    private static final Set<String> DIRECTORY_FLAGS = Set.of("--out-dir", "--outdir", "--output-dir");
    private static final Set<String> FILE_FLAGS = Set.of("-o", "-O", "--output", "--out");
    private static final List<String> DIRECTORY_INLINE_PREFIXES = List.of(
            "--out-dir=", "--outdir=", "--output-dir=");
    private static final List<String> FILE_INLINE_PREFIXES = List.of("--output=", "--out=");
    private static final List<String> DIRECTORY_REQUEST_KEYS = List.of(
            "outputDir", "output_dir", "outDir", "out_dir");
    private static final String FILE_REQUEST_KEY = "output";

    private final RunWorkspaceService workspace;

    public CliArtifactCapturePlanner(RunWorkspaceService workspace) {
        this.workspace = workspace;
    }

    public CliArtifactCapturePlan plan(AgentContext context, String tool,
                                       Map<String, Object> requestArguments, List<String> args)
            throws CliCaptureException {
        Path workspaceRoot;
        try {
            workspaceRoot = workspace.root(context).toAbsolutePath().normalize();
        } catch (RuntimeException unavailable) {
            throw new CliCaptureException(CliArtifactFailure.CAPTURE_OUTSIDE_WORKSPACE,
                    "当前会话工作区未就绪", Map.of());
        }
        List<String> originalArgs = args == null ? List.of() : List.copyOf(args);
        String captureId = "capture-" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        Path outputs = workspaceRoot.resolve("outputs");

        List<OutputOccurrence> occurrences = occurrences(originalArgs);
        String directoryValue = requestValue(requestArguments, DIRECTORY_REQUEST_KEYS);
        for (OutputOccurrence occurrence : occurrences) {
            if (directoryValue != null) break;
            if (occurrence.kind() == OutputKind.DIRECTORY && !occurrence.value().isBlank()) {
                directoryValue = occurrence.value();
            }
        }
        String fileValue = requestValue(requestArguments, List.of(FILE_REQUEST_KEY));
        for (OutputOccurrence occurrence : occurrences) {
            if (fileValue != null) break;
            if (occurrence.kind() == OutputKind.FILE && !occurrence.value().isBlank()) {
                fileValue = occurrence.value();
            }
        }

        if (directoryValue == null && fileValue == null) {
            // 旧命令不做 argv 重写；captureId 仅用于标识本次调用。
            Path directory = workspaceRoot.resolve(Path.of("outputs", "generated",
                    safeSegment(tool), captureId)).normalize();
            return new CliArtifactCapturePlan(tool, captureId, directory,
                    workspace.relative(context, directory), false, originalArgs);
        }

        Path captureRoot;
        if (directoryValue != null) {
            Path target = resolveDirectory(workspaceRoot, directoryValue);
            if (!target.startsWith(outputs) || target.equals(outputs)) {
                throw new CliCaptureException(CliArtifactFailure.CAPTURE_OUTSIDE_WORKSPACE,
                        "输出根必须位于工作区 outputs/ 下", Map.of());
            }
            captureRoot = secureDirectory(workspaceRoot, workspaceRoot.relativize(target));
        } else {
            captureRoot = secureDirectory(workspaceRoot, Path.of("outputs", "generated",
                    safeSegment(tool), captureId));
        }

        List<String> rewritten = rewrite(originalArgs, occurrences, captureRoot);
        return new CliArtifactCapturePlan(tool, captureId, captureRoot,
                workspace.relative(context, captureRoot), true, rewritten);
    }

    private static String requestValue(Map<String, Object> arguments, List<String> keys) {
        if (arguments == null) return null;
        for (String key : keys) {
            Object value = arguments.get(key);
            if (value instanceof String text && !text.isBlank()) return text.trim();
        }
        return null;
    }

    private static List<OutputOccurrence> occurrences(List<String> args) {
        List<OutputOccurrence> found = new ArrayList<>();
        for (int index = 0; index < args.size(); index++) {
            String token = args.get(index);
            if (token == null) continue;
            if (DIRECTORY_FLAGS.contains(token) && index + 1 < args.size()) {
                String value = args.get(index + 1);
                if (value != null && !value.isBlank()) {
                    found.add(new OutputOccurrence(index, false, value, null, OutputKind.DIRECTORY));
                }
                continue;
            }
            if (FILE_FLAGS.contains(token) && index + 1 < args.size()) {
                String value = args.get(index + 1);
                if (value != null && !value.isBlank()) {
                    found.add(new OutputOccurrence(index, false, value, null, OutputKind.FILE));
                }
                continue;
            }
            for (String prefix : DIRECTORY_INLINE_PREFIXES) {
                if (token.startsWith(prefix)) {
                    String value = token.substring(prefix.length());
                    if (!value.isBlank()) {
                        found.add(new OutputOccurrence(index, true, value, prefix, OutputKind.DIRECTORY));
                    }
                    break;
                }
            }
            for (String prefix : FILE_INLINE_PREFIXES) {
                if (token.startsWith(prefix)) {
                    String value = token.substring(prefix.length());
                    if (!value.isBlank()) {
                        found.add(new OutputOccurrence(index, true, value, prefix, OutputKind.FILE));
                    }
                    break;
                }
            }
        }
        return found;
    }

    private static Path resolveDirectory(Path workspaceRoot, String value) throws CliCaptureException {
        Path declared;
        try {
            declared = Path.of(value);
        } catch (InvalidPathException invalid) {
            throw new CliCaptureException(CliArtifactFailure.CAPTURE_OUTSIDE_WORKSPACE,
                    "输出目录不是有效路径", Map.of());
        }
        Path target;
        if (declared.isAbsolute()) {
            target = declared.normalize();
            if (!target.startsWith(workspaceRoot)) {
                throw new CliCaptureException(CliArtifactFailure.CAPTURE_OUTSIDE_WORKSPACE,
                        CliArtifactFailure.CAPTURE_OUTSIDE_WORKSPACE.message(), Map.of());
            }
        } else {
            target = workspaceRoot.resolve(declared).normalize();
            if (!target.startsWith(workspaceRoot) || target.equals(workspaceRoot)) {
                throw new CliCaptureException(CliArtifactFailure.CAPTURE_OUTSIDE_WORKSPACE,
                        CliArtifactFailure.CAPTURE_OUTSIDE_WORKSPACE.message(), Map.of());
            }
        }
        return target;
    }

    /** 逐段拒绝符号链接；创建后再用真实路径复核，防止 TOCTOU 逃逸。 */
    private static Path secureDirectory(Path workspaceRoot, Path relativeDirectory) throws CliCaptureException {
        Path current = workspaceRoot;
        for (Path segment : relativeDirectory) {
            current = current.resolve(segment);
            if (Files.isSymbolicLink(current)) {
                throw new CliCaptureException(CliArtifactFailure.CAPTURE_SYMLINK_REJECTED,
                        CliArtifactFailure.CAPTURE_SYMLINK_REJECTED.message(), Map.of());
            }
            if (Files.exists(current, LinkOption.NOFOLLOW_LINKS)
                    && !Files.isDirectory(current, LinkOption.NOFOLLOW_LINKS)) {
                throw new CliCaptureException(CliArtifactFailure.CAPTURE_REGISTRATION_FAILED,
                        "捕获目录被非目录文件占用", Map.of());
            }
        }
        try {
            Files.createDirectories(current);
            Path real = current.toRealPath();
            if (!real.startsWith(workspaceRoot.toRealPath())) {
                throw new CliCaptureException(CliArtifactFailure.CAPTURE_OUTSIDE_WORKSPACE,
                        CliArtifactFailure.CAPTURE_OUTSIDE_WORKSPACE.message(), Map.of());
            }
            return real;
        } catch (IOException failure) {
            throw new CliCaptureException(CliArtifactFailure.CAPTURE_REGISTRATION_FAILED,
                    "捕获目录不可用", Map.of());
        }
    }

    private static List<String> rewrite(List<String> args, List<OutputOccurrence> occurrences,
                                        Path captureRoot) {
        List<String> out = new ArrayList<>(args);
        for (OutputOccurrence occurrence : occurrences) {
            Path target = occurrence.kind() == OutputKind.DIRECTORY
                    ? captureRoot : fileTarget(captureRoot, occurrence.value());
            if (occurrence.inline()) {
                out.set(occurrence.index(), occurrence.prefix() + target);
            } else {
                out.set(occurrence.index() + 1, target.toString());
            }
        }
        return out;
    }

    /** 文件标志只保留 basename，防止原目录语义或绝对路径把文件写出 capture root。 */
    private static Path fileTarget(Path captureRoot, String value) {
        String normalized = value.replace('\\', '/');
        int slash = normalized.lastIndexOf('/');
        String name = slash >= 0 ? normalized.substring(slash + 1) : normalized;
        if (name.isBlank() || ".".equals(name) || "..".equals(name)) name = "output";
        Path target = captureRoot.resolve(name).normalize();
        return target.startsWith(captureRoot) ? target : captureRoot.resolve("output");
    }

    private static String safeSegment(String value) {
        String text = value == null ? "cli" : value.toLowerCase(Locale.ROOT)
                .replaceAll("[^a-z0-9._-]", "_");
        if (text.isBlank() || ".".equals(text) || "..".equals(text)) text = "cli";
        return text.length() <= 48 ? text : text.substring(0, 48);
    }

    private enum OutputKind { DIRECTORY, FILE }

    private record OutputOccurrence(int index, boolean inline, String value,
                                    String prefix, OutputKind kind) {
    }
}
