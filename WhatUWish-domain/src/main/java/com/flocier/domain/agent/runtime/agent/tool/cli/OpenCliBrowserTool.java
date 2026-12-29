package com.flocier.domain.agent.runtime.agent.tool.cli;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.agent.adapter.port.AgentBrowserSession;
import com.flocier.domain.agent.adapter.port.AgentBrowserSessionPort;
import com.flocier.domain.agent.adapter.port.BrowserRelaySocketPort;
import com.flocier.domain.agent.adapter.port.cli.CliExecutionPort;
import com.flocier.domain.agent.adapter.port.cli.CliInvocation;
import com.flocier.domain.agent.adapter.port.cli.CliResult;
import com.flocier.domain.agent.browser.LocalBrowserOwner;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolFailureObservation;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.cli.OpenCliArgv;
import com.flocier.domain.agent.runtime.workspace.RunWorkspaceService;
import com.flocier.domain.agent.runtime.workspace.WorkspaceArtifactRegistrationService;
import com.flocier.types.agent.config.BrowserRelayProperties;
import com.flocier.types.agent.config.OpenCliProperties;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;

/**
 * Agent 面向 OpenCLI 的普通工具：本机 browser 经 Relay，agent_browser 经 Kernel CDP。
 * 两条路径共用 argv、CLI 执行和本站 ToolResultPayload；站点命令由外部 OpenCLI 提供。
 */
@Slf4j
public final class OpenCliBrowserTool implements BaseTool {
    /** true 表示 Kernel 远端会话；false 表示当前用户已配对的本机浏览器。 */
    private final boolean remote;
    private final CliExecutionPort cli;
    private final OpenCliProperties opencli;
    private final BrowserRelayProperties relayProperties;
    private final BrowserRelaySocketPort relay;
    private final AgentBrowserSessionPort sessions;
    private final LocalBrowserOwner owner;
    private final RunWorkspaceService workspace;
    private final WorkspaceArtifactRegistrationService artifacts;
    private final String relayUrl;
    private final CliArtifactCaptureLimits captureLimits;

    public OpenCliBrowserTool(boolean remote, CliExecutionPort cli, OpenCliProperties opencli,
                              BrowserRelayProperties relayProperties, BrowserRelaySocketPort relay,
                              AgentBrowserSessionPort sessions, LocalBrowserOwner owner,
                              RunWorkspaceService workspace, WorkspaceArtifactRegistrationService artifacts,
                              String relayUrl) {
        this(remote, cli, opencli, relayProperties, relay, sessions, owner, workspace, artifacts,
                relayUrl, CliArtifactCaptureLimits.defaults());
    }

    /** 测试/特殊部署可注入更小预算；生产默认值由 {@link CliArtifactCaptureLimits#defaults()} 提供。 */
    public OpenCliBrowserTool(boolean remote, CliExecutionPort cli, OpenCliProperties opencli,
                              BrowserRelayProperties relayProperties, BrowserRelaySocketPort relay,
                              AgentBrowserSessionPort sessions, LocalBrowserOwner owner,
                              RunWorkspaceService workspace, WorkspaceArtifactRegistrationService artifacts,
                              String relayUrl, CliArtifactCaptureLimits captureLimits) {
        this.remote = remote;
        this.cli = cli;
        this.opencli = opencli;
        this.relayProperties = relayProperties;
        this.relay = relay;
        this.sessions = sessions;
        this.owner = owner;
        this.workspace = workspace;
        this.artifacts = artifacts;
        this.relayUrl = relayUrl;
        CliArtifactCaptureLimits configured = captureLimits == null
                ? CliArtifactCaptureLimits.defaults() : captureLimits;
        long registrationLimit = 0L;
        if (artifacts != null) {
            try {
                registrationLimit = artifacts.getMaxFileBytes();
            } catch (RuntimeException ignored) {
                registrationLimit = 0L;
            }
        }
        this.captureLimits = configured.cappedBy(registrationLimit);
    }

    @Override public String name() { return remote ? "agent_browser" : "browser"; }
    @Override public String description() {
        return remote
                ? "通过 OpenCLI 操作当前用户的 Agent 云端浏览器；云端登录态与本机浏览器独立。"
                : "通过 OpenCLI 操作已连接的用户浏览器，调用当前浏览器可访问的站点命令。";
    }

    @Override public Object params() {
        return Map.of("type", "object", "properties", Map.of(
                "args", Map.of("type", "array", "items", Map.of("type", "string"),
                        "description", "CLI argv 参数数组，每项单独传入。未知站点名用 [--help] 看站点索引；已知站点用 [<site>, --help] 看命令，再用 [<site>, <command>, --help, -f, yaml] 看参数。list 输出全部站点详细说明，可能被截断。"),
                "timeout_ms", Map.of("type", "integer", "description", "超时毫秒，默认 180000")),
                "required", List.of("args"));
    }

    /**
     * 将 Agent 提供的参数作为 argv 交给 OpenCLI，不通过 shell。
     * 结果保留退出码、标准输出/错误和超时事实；敏感命令在返回 Ledger 前裁掉正文。
     */
    @Override public Object execute(Object input, AgentContext context) {
        if (!(input instanceof ToolInvokeRequest request) || context == null) return failure("browser_invalid_request", "浏览器工具参数无效");
        List<String> args = strings(request.getArguments() == null ? null : request.getArguments().get("args"));
        if (args.isEmpty()) return failure("browser_invalid_request", "args 不能为空");
        if (!opencli.isEnabled() || !cli.isResolvable(opencli.getCommand())) return failure("opencli_unavailable", "OpenCLI 不可用");
        // 浏览器归属来自 Run 的认证用户；未携带身份的本地链路才回退到固定 owner。
        String userId = StringUtils.defaultIfBlank(context.getUserId(), owner.requireOwnerId());
        Map<String, String> env = new LinkedHashMap<>();
        String cdp = null;
        boolean reconstructed = false;
        // 远端只向子进程传 CDP 地址；本机则传 Relay RPC 地址和当前单用户归属。
        if (remote) {
            if (sessions == null || !sessions.isConfigured()) return failure("agent_browser_unavailable", "Agent 浏览器未配置");
            try {
                AgentBrowserSession session = sessions.resolveForUser(userId);
                if (session == null || StringUtils.isBlank(session.getCdpWsUrl())) return failure("agent_browser_unavailable", "Agent 浏览器会话不可用");
                cdp = session.getCdpWsUrl();
                reconstructed = session.isReconstructed();
                env.put("OPENCLI_CDP_ENDPOINT", cdp);
            } catch (RuntimeException e) { return failure("agent_browser_session_failed", "获取 Agent 浏览器会话失败"); }
        } else {
            if (relay == null || !relay.isOnline(userId)) return failure("browser_offline", "浏览器未连接");
            env.put("OPENCLI_RELAY_URL", StringUtils.defaultIfBlank(opencli.getRelayUrl(), relayUrl));
            env.put("OPENCLI_RELAY_VISITOR_ID", userId);
            if (StringUtils.isNotBlank(relayProperties.getInternalRpcSecret())) env.put("OPENCLI_RELAY_SECRET", relayProperties.getInternalRpcSecret());
        }
        String cacheRoot = StringUtils.defaultIfBlank(opencli.getCacheDir(), Path.of(System.getProperty("java.io.tmpdir"), "reactor-opencli").toString());
        env.put("OPENCLI_CACHE_DIR", Path.of(cacheRoot, userId).toString());
        List<String> rewritten = OpenCliArgv.rewrite(args, opencli.getExtraArgs());
        Path workspaceRoot;
        try {
            workspaceRoot = workspace.root(context);
        } catch (RuntimeException unavailable) {
            return failure("browser_workspace_unavailable", "当前会话工作区未就绪");
        }
        Path screenshotPath;
        try {
            screenshotPath = screenshotPath(context, rewritten);
        } catch (CliCaptureException rejected) {
            return failure(rejected.code(), rejected.getMessage(), rejected.details());
        } catch (Exception e) {
            return failure("browser_invalid_screenshot_path", "截图路径必须位于当前工作区内");
        }
        // 只有会产生截图的调用才持锁：命令行截图覆盖执行期；base64 截图在执行后单独取锁。
        CliArtifactLease lease = null;
        if (screenshotPath != null) {
            try {
                lease = CliArtifactLease.acquire(workspaceRoot.toAbsolutePath().normalize(),
                        captureLimits.leaseTimeoutMs());
            } catch (CliCaptureException busy) {
                return failure(busy.code(), busy.getMessage(), busy.details());
            }
        }
        try {
            List<String> argv = new ArrayList<>(opencli.getPrefixArgs() == null ? List.of() : opencli.getPrefixArgs());
            argv.addAll(rewritten);
            long timeout = timeout(request.getArguments().get("timeout_ms"));
            CliResult result;
            try {
                result = cli.exec(CliInvocation.builder().tool(opencli.getCommand()).args(argv)
                        .cwd(workspaceRoot.toString()).env(env)
                        .unsetEnv(remote ? List.of("KERNEL_API_KEY") : List.of())
                        .timeoutMs(timeout).capture("both").maxOutputChars(opencli.getMaxOutputChars()).build());
            } catch (RuntimeException e) { return failure("opencli_execution_failed", "OpenCLI 执行失败"); }
            if (result == null) return failure("opencli_execution_failed", "OpenCLI 未返回结果");

            Map<String, Object> fields = new LinkedHashMap<>();
            boolean ok = result.isOk();
            boolean sensitive = OpenCliArgv.isSensitive(rewritten);
            fields.put("ok", ok); fields.put("tool", name()); fields.put("exit_code", result.getExitCode());
            fields.put("stdout", redact(result.getStdout(), cdp)); fields.put("stderr", redact(result.getStderr(), cdp));
            fields.put("duration_ms", result.getDurationMs()); fields.put("timed_out", result.isTimedOut());
            fields.put("truncated", result.isTruncated());
            if (reconstructed) fields.put("notice", "Agent 浏览器已重建，之前的页面状态已丢失。");
            List<String> artifactRefs = screenshotPath == null
                    ? screenshotWithLease(context, request, fields)
                    : registerScreenshot(context, request, fields, screenshotPath, result.isOk());
            if (sensitive) {
                // 本站 Ledger 会同时持久化 observation；敏感命令只留下状态与长度。
                fields.put("stdout_chars", StringUtils.length(result.getStdout()));
                fields.put("redacted", OpenCliArgv.sensitiveKind(rewritten));
                fields.remove("stdout"); fields.remove("stderr");
            }
            String errorCode = ok ? null : failureCode(result);
            String errorMessage = ok ? null : failureMessage(result, failureReason(result, sensitive, cdp), sensitive);
            if (!ok) {
                logFailure(result, errorCode, errorMessage);
            }
            String output = JSON.toJSONString(fields);
            return ToolResultPayload.builder().success(ok)
                    .status(ok ? "success" : "failed")
                    .errorCode(errorCode)
                    .errorMessage(errorMessage)
                    .toolResult(output).llmObservation(CliObservationText.browser(fields, remote))
                    .structuredOutput(fields).artifactRefs(artifactRefs).build();
        } finally {
            if (lease != null) lease.close();
        }
    }

    /** OpenCLI exit 77 表示站点未登录：稳定映射为 login_required，避免只能从退出码猜。 */
    static final String LOGIN_REQUIRED_ERROR_CODE = "login_required";

    private static String failureCode(CliResult result) {
        if (result.isTimedOut()) return "browser_timeout";
        if (result.getExitCode() == 77) return LOGIN_REQUIRED_ERROR_CODE;
        return "opencli_execution_failed";
    }

    /**
     * 非 0 退出原因：stdout JSON 错误信封优先（code/message/help），
     * 否则回退 stderr 最后一行非噪声信息；敏感命令不读取任何输出正文。
     */
    private static String failureReason(CliResult result, boolean sensitive, String cdp) {
        if (sensitive) {
            return null;
        }
        CliObservationText.OpenCliErrorEnvelope envelope = CliObservationText.parseOpenCliError(result.getStdout());
        if (envelope != null) {
            // parseOpenCliError 已脱敏；cdp 若出现在消息中仍需额外隐藏。
            return envelope.summary().replace(cdpOrEmpty(cdp), "[redacted]");
        }
        return CliObservationText.stderrErrorSummary(result.getStderr(), cdp);
    }

    private static String cdpOrEmpty(String cdp) {
        return StringUtils.isBlank(cdp) ? "\u0000" : cdp;
    }

    private static String failureMessage(CliResult result, String reason, boolean sensitive) {
        if (result.isTimedOut()) return "OpenCLI 执行超时";
        if (result.getExitCode() == 77) return "需要登录站点后再试";
        if (sensitive || StringUtils.isBlank(reason)) return "OpenCLI 退出码为 " + result.getExitCode();
        String message = "OpenCLI 退出码 " + result.getExitCode() + "：" + reason;
        return message.length() <= CliObservationText.MAX_ERROR_SUMMARY_CHARS
                ? message : message.substring(0, CliObservationText.MAX_ERROR_SUMMARY_CHARS - 1) + "…";
    }

    /** 失败时记录一条脱敏 warn；不含命令参数正文，成功不刷屏。 */
    private void logFailure(CliResult result, String errorCode, String errorMessage) {
        String safeMessage = CliObservationText.sanitizeErrorText(errorMessage, null)
                .replaceAll("[\\r\\n]+", " ");
        log.warn("opencli tool failed tool={} exitCode={} timedOut={} durationMs={} errorCode={} errorMessage={}",
                name(), result.getExitCode(), result.isTimedOut(), result.getDurationMs(), errorCode, safeMessage);
    }

    /** 通用 browser screenshot 在固定版 OpenCLI 中将 PNG 写到指定路径。 */
    private Path screenshotPath(AgentContext context, List<String> args) throws CliCaptureException {
        if (args.size() < 3 || !"browser".equals(args.get(0)) || !"screenshot".equals(args.get(2))
                || args.contains("--help") || args.contains("-h"))
            return null;
        String relative = null;
        for (int i = 3; i < args.size(); i++) {
            String arg = args.get(i);
            if (List.of("--tab", "--width", "--height").contains(arg)) {
                i++;
            } else if (!arg.startsWith("-")) {
                relative = arg;
            }
        }
        if (relative == null) {
            relative = "outputs/browser-" + UUID.randomUUID() + ".png";
            args.add(relative);
        }
        Path path;
        try {
            path = workspace.writable(context, relative);
        } catch (RuntimeException rejected) {
            throw new CliCaptureException(CliArtifactFailure.CAPTURE_OUTSIDE_WORKSPACE,
                    "截图路径必须位于当前工作区内", Map.of());
        }
        try {
            Files.createDirectories(path.getParent());
            Path realParent = path.getParent().toRealPath();
            if (!realParent.startsWith(workspace.root(context).toRealPath())) {
                throw new CliCaptureException(CliArtifactFailure.CAPTURE_OUTSIDE_WORKSPACE,
                        "截图路径必须位于当前工作区内", Map.of());
            }
        } catch (IOException unavailable) {
            throw new CliCaptureException(CliArtifactFailure.CAPTURE_REGISTRATION_FAILED,
                    "截图目录不可用", Map.of());
        }
        return path;
    }

    private List<String> registerScreenshot(AgentContext context, ToolInvokeRequest request,
                                            Map<String, Object> fields, Path path, boolean succeeded) {
        if (!succeeded) return List.of();
        try {
            if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) throw new IOException("missing screenshot");
            long size = Files.size(path);
            if (size > captureLimits.maxFileBytes()) {
                screenshotFailure(context, fields, path, CliArtifactFailure.CAPTURE_FILE_TOO_LARGE, size);
                return List.of();
            }
            if (outputsBytes(context, path) + size > captureLimits.totalBytes()) {
                screenshotFailure(context, fields, path, CliArtifactFailure.CAPTURE_TOTAL_TOO_LARGE, size);
                return List.of();
            }
            Map<String, Object> registered = artifacts.registerBrowserScreenshot(context, path,
                    request.getToolCallId(), name());
            fields.put("screenshot", Map.of("artifactId", registered.get("artifactId"), "name", registered.get("name")));
            return List.of(String.valueOf(registered.get("artifactId")));
        } catch (Exception e) {
            screenshotFailure(context, fields, path, CliArtifactFailure.CAPTURE_REGISTRATION_FAILED, null);
            return List.of();
        }
    }

    /**
     * OpenCLI 若返回截图 base64，则移出 observation，写入会话 outputs 并登记 Artifact。
     * 普通站点 JSON（包括 data 数组）保持原样；登记失败只标记截图失败，不伪造 artifactId。
     */
    private List<String> screenshotWithLease(AgentContext context, ToolInvokeRequest request,
                                             Map<String, Object> fields) {
        Object stdout = fields.get("stdout");
        if (!(stdout instanceof String text)) return List.of();
        JSONObject json;
        String trimmed = text.trim();
        int start = trimmed.indexOf('{');
        int end = trimmed.lastIndexOf('}');
        if (start < 0 || end <= start) return List.of();
        try { json = JSON.parseObject(trimmed.substring(start, end + 1)); } catch (RuntimeException e) { return List.of(); }
        if (json == null) return List.of();
        Object nested = json.get("data");
        JSONObject data = nested instanceof JSONObject object ? object : null;
        JSONObject source = data == null ? json : data;
        String image = source.getString("imageBase64");
        if (StringUtils.isBlank(image)) return List.of();
        source.remove("imageBase64");
        json.remove("imageBase64");
        fields.put("stdout", json.toJSONString());
        // 只有确实出现 base64 截图才取锁，导航/点击等非截图动作不进入串行区。
        CliArtifactLease lease;
        try {
            lease = CliArtifactLease.acquire(workspace.root(context).toAbsolutePath().normalize(),
                    captureLimits.leaseTimeoutMs());
        } catch (CliCaptureException busy) {
            screenshotFailure(context, fields, null, CliArtifactFailure.CAPTURE_BUSY, null);
            return List.of();
        }
        try {
            byte[] bytes = Base64.getDecoder().decode(image);
            if (bytes.length < 8 ||
                    !Arrays.equals(Arrays.copyOf(bytes, 8), new byte[] {(byte) 0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10}))
                throw new IllegalArgumentException("截图不是有效 PNG");
            if (bytes.length > captureLimits.maxFileBytes()) {
                screenshotFailure(context, fields, null, CliArtifactFailure.CAPTURE_FILE_TOO_LARGE,
                        (long) bytes.length);
                return List.of();
            }
            if (outputsBytes(context, null) + bytes.length > captureLimits.totalBytes()) {
                screenshotFailure(context, fields, null, CliArtifactFailure.CAPTURE_TOTAL_TOO_LARGE,
                        (long) bytes.length);
                return List.of();
            }
            Path path = workspace.writable(context, "outputs/browser-" + UUID.randomUUID() + ".png");
            Files.write(path, bytes);
            Map<String, Object> registered = artifacts.registerBrowserScreenshot(context, path, request.getToolCallId(), name());
            fields.put("screenshot", Map.of("artifactId", registered.get("artifactId"), "name", registered.get("name")));
            return List.of(String.valueOf(registered.get("artifactId")));
        } catch (Exception e) {
            screenshotFailure(context, fields, null, CliArtifactFailure.CAPTURE_REGISTRATION_FAILED, null);
            return List.of();
        } finally {
            lease.close();
        }
    }

    /** 截图失败只展示工作区相对路径或固定名称，不泄露本地绝对路径。 */
    private void screenshotFailure(AgentContext context, Map<String, Object> fields, Path path,
                                   CliArtifactFailure reason, Long bytes) {
        String message = screenshotFailureMessage(reason);
        fields.put("screenshot_error", message);
        fields.put("screenshot_error_code", reason.code());
        Map<String, Object> row = new LinkedHashMap<>();
        String display = path == null ? "browser-screenshot.png" : displayPath(context, path);
        row.put("path", display);
        row.put("name", path == null ? display : path.getFileName().toString());
        row.put("reason", reason.code());
        row.put("message", message);
        if (bytes != null) row.put("bytes", bytes);
        fields.put("skipped", List.of(row));
    }

    /**
     * D027：browser 截图总量按当前工作区 outputs/ 全量（含历史文件）累计，
     * 不是“本次生成”总量；文案必须明确工作区口径，避免误以为只算本次截图。
     */
    private static String screenshotFailureMessage(CliArtifactFailure reason) {
        if (reason == CliArtifactFailure.CAPTURE_TOTAL_TOO_LARGE) {
            return "当前工作区 outputs 总量（含历史文件）超过上限，截图未登记";
        }
        return reason.message();
    }

    private String displayPath(AgentContext context, Path path) {
        try {
            Path root = workspace.root(context).toAbsolutePath().normalize();
            Path absolute = path.toAbsolutePath().normalize();
            if (absolute.startsWith(root)) {
                return root.relativize(absolute).toString().replace('\\', '/');
            }
        } catch (RuntimeException ignored) {
            // 工作区不可用时只展示 basename。
        }
        return path.getFileName() == null ? "browser-screenshot.png" : path.getFileName().toString();
    }

    private long outputsBytes(AgentContext context, Path exclude) {
        long total = 0;
        try {
            Path outputs = workspace.root(context).resolve("outputs");
            if (!Files.isDirectory(outputs, LinkOption.NOFOLLOW_LINKS)) return 0;
            try (Stream<Path> walk = Files.walk(outputs, 4)) {
                for (Path path : walk.toList()) {
                    if (path.equals(exclude) || Files.isSymbolicLink(path)) continue;
                    if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) continue;
                    total += Files.size(path);
                    if (total > captureLimits.totalBytes()) return total;
                }
            }
        } catch (Exception ignored) {
            return total;
        }
        return total;
    }

    private long timeout(Object raw) {
        long max = Math.max(1, opencli.getMaxTimeoutMs());
        long value = raw instanceof Number n ? n.longValue() : opencli.getDefaultTimeoutMs();
        return Math.min(value > 0 ? value : opencli.getDefaultTimeoutMs(), max);
    }

    private static String redact(String text, String secret) {
        return text == null ? "" : StringUtils.isBlank(secret) ? text : text.replace(secret, "[redacted]");
    }

    private static List<String> strings(Object value) {
        if (!(value instanceof List<?> list)) return List.of();
        List<String> out = new ArrayList<>();
        for (Object item : list) { if (!(item instanceof String s)) return List.of(); out.add(s); }
        return out;
    }

    private static ToolResultPayload failure(String code, String message) {
        return failure(code, message, Map.of());
    }

    private static ToolResultPayload failure(String code, String message, Map<String, Object> details) {
        Map<String, Object> fields = new LinkedHashMap<>(details);
        fields.put("ok", false);
        fields.put("error", message);
        String output = JSON.toJSONString(fields);
        return ToolResultPayload.builder().success(false).status("failed").errorCode(code).errorMessage(message)
                .toolResult(output).llmObservation(ToolFailureObservation.format(code, message, null)).structuredOutput(fields).build();
    }
}
