package com.flocier.domain.agent.runtime.agent.tool.builtin;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.cli.CliArtifactLease;
import com.flocier.domain.agent.runtime.agent.tool.python.PythonToolClient;
import com.flocier.domain.agent.runtime.agent.tool.python.PythonToolResponseEntity;
import com.flocier.domain.agent.runtime.workspace.RunWorkspaceService;
import lombok.RequiredArgsConstructor;
import org.springframework.util.StringUtils;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * T-20261208-29：web_fetch 工作区优先。
 *
 * <p>Python 只负责抓取与提炼正文；Java 代理把正文写入会话工作区 outputs/web/，
 * 不登记可见 artifact。用户需要交付时再显式调用 workspace_register。</p>
 */
@RequiredArgsConstructor
public class WebFetchTool implements BaseTool {

    private static final int OBSERVATION_LIMIT = 500;
    private static final int SLUG_LIMIT = 40;

    private final String name;
    private final String description;
    private final Object params;
    private final String pythonService;
    private final String pythonEndpoint;
    private final PythonToolClient pythonToolClient;
    private final RunWorkspaceService workspace;

    @Override
    public String name() {
        return name;
    }

    @Override
    public String description() {
        return description;
    }

    @Override
    public Object params() {
        return params;
    }

    @Override
    public Object execute(Object input, AgentContext context) {
        if (!(input instanceof ToolInvokeRequest request)) {
            return ToolResultPayload.failure("web_fetch_invalid_argument", "网页抓取参数无效。",
                    "网页抓取失败：调用参数无效。");
        }
        if (!StringUtils.hasText(pythonService) || !StringUtils.hasText(pythonEndpoint)) {
            return ToolResultPayload.failure("web_fetch_config_missing", "网页抓取服务配置缺失。",
                    "网页抓取当前不可用。");
        }

        PythonToolResponseEntity response = pythonToolClient.execute(
                pythonService, pythonEndpoint, name, request, context);
        if (response == null) {
            return ToolResultPayload.failure("web_fetch_upstream_failed", "网页抓取服务未返回结果。",
                    "网页抓取当前不可用。");
        }
        if (!response.isSuccess()) {
            return failure(response, context);
        }
        return writeWorkspace(request, response, context);
    }

    private ToolResultPayload writeWorkspace(ToolInvokeRequest request, PythonToolResponseEntity response,
                                             AgentContext context) {
        Map<String, Object> source = response.getStructured() == null
                ? Map.of() : response.getStructured();
        Object rawContent = source.get("workspaceContent");
        if (!(rawContent instanceof String content) || content.isEmpty()) {
            return ToolResultPayload.failure("web_fetch_workspace_payload_missing",
                    "网页抓取成功，但缺少可写入工作区的正文。",
                    "网页正文未返回，未写入会话工作区。请重试该 URL。");
        }
        String finalUrl = stringValue(source.get("finalUrl"));
        String title = firstNonBlank(stringValue(source.get("title")), finalUrl, stringValue(source.get("url")));
        String relative = "outputs/web/" + hash(finalUrl) + "-" + slug(title, finalUrl) + ".md";
        byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
        try {
            if (context == null) throw new IllegalArgumentException("缺少会话上下文");
            Path target = workspace.writable(context, relative);
            workspace.checkWriteBudget(context, target, bytes.length);
            // OM-08：并行 CLI 捕获期间登记本工具写入，避免被 workspace-diff 误归属。
            CliArtifactLease.claimExternalWrite(workspace.root(context), target);
            Files.createDirectories(target.getParent());
            Files.write(target, bytes, StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING,
                    StandardOpenOption.WRITE);
        } catch (Exception failure) {
            return ToolResultPayload.failure("web_fetch_workspace_write_failed",
                    "网页正文已提取，但无法写入会话工作区，内容未保存。",
                    "网页正文已提取，但工作区写入失败；不得视为已保存。请重试该 URL 或检查工作区容量。");
        }

        Map<String, Object> structured = publicStructured(source);
        structured.put("workspacePath", relative);
        String observation = observation(title, finalUrl, content, relative, source);
        String output = "已抓取网页并保存到工作区：" + relative;
        return ToolResultPayload.builder()
                .success(true)
                .status("success")
                .toolResult(output)
                .llmObservation(observation)
                .structuredOutput(structured)
                .metadata(response.getMetadata() == null
                        ? new LinkedHashMap<>() : new LinkedHashMap<>(response.getMetadata()))
                .artifactRefs(List.of())
                .artifactDescriptors(List.of())
                .build();
    }

    private ToolResultPayload failure(PythonToolResponseEntity response, AgentContext context) {
        String code = firstNonBlank(response.getErrorCode(), "web_fetch_failed");
        String message = firstNonBlank(response.getErrorMessage(), "网页抓取失败。");
        String detail = StringUtils.hasText(response.getLlmObservation())
                ? response.getLlmObservation() : "网页抓取失败，未写入会话工作区。";
        return ToolResultPayload.failure(code, message, detail);
    }

    private Map<String, Object> publicStructured(Map<String, Object> source) {
        Map<String, Object> projected = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : source.entrySet()) {
            if ("workspaceContent".equals(entry.getKey()) || "artifactId".equals(entry.getKey())) {
                continue;
            }
            projected.put(entry.getKey(), entry.getValue());
        }
        return projected;
    }

    private String observation(String title, String finalUrl, String content, String relative,
                               Map<String, Object> source) {
        List<String> lines = new ArrayList<>();
        lines.add("已抓取网页：" + title);
        lines.add("最终 URL：" + finalUrl);
        lines.add("已保存到会话工作区：" + relative);
        lines.add("正文长度：" + content.length() + " 字符。");
        lines.add("摘要：");
        lines.add(clip(content, OBSERVATION_LIMIT));
        lines.add("后续建议：读取正文用 workspace_read 并传 path=\"" + relative + "\"；"
                + "需要保留为交付物时调用 workspace_register 并传同一 path；"
                + "代码分析可将该工作区路径放入 sourceArtifactIds。");
        Object extracted = source.get("extractedContent");
        if (extracted instanceof String text && StringUtils.hasText(text)) {
            boolean degraded = Boolean.TRUE.equals(source.get("extractDegraded"));
            lines.add("按问题提炼" + (degraded ? "（模型失败，以下为原文摘录）" : "") + "：");
            lines.add(text);
            Object errorCode = source.get("extractErrorCode");
            if (errorCode != null && StringUtils.hasText(String.valueOf(errorCode))) {
                lines.add("提炼错误类别：" + errorCode);
            }
        }
        return String.join("\n", lines);
    }

    private String hash(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(StringUtils.hasText(value) ? value.getBytes(StandardCharsets.UTF_8)
                            : new byte[0]);
            return HexFormat.of().formatHex(digest).substring(0, 12);
        } catch (Exception failure) {
            throw new IllegalStateException("无法计算工作区文件名", failure);
        }
    }

    private String slug(String title, String finalUrl) {
        String ascii = Normalizer.normalize(StringUtils.hasText(title) ? title : "", Normalizer.Form.NFKD)
                .replaceAll("[^A-Za-z0-9]+", "-")
                .replaceAll("(^-+|-+$)", "")
                .toLowerCase(Locale.ROOT);
        if (ascii.length() > SLUG_LIMIT) {
            ascii = ascii.substring(0, SLUG_LIMIT).replaceAll("-+$", "");
        }
        if (StringUtils.hasText(ascii)) {
            return ascii;
        }
        try {
            String host = java.net.URI.create(firstNonBlank(finalUrl, "")).getHost();
            String hostSlug = host == null ? "" : host.replaceAll("[^A-Za-z0-9]+", "-")
                    .replaceAll("(^-+|-+$)", "").toLowerCase(Locale.ROOT);
            return StringUtils.hasText(hostSlug) ? hostSlug : "page";
        } catch (RuntimeException ignored) {
            return "page";
        }
    }

    private String clip(String text, int limit) {
        if (text == null) return "";
        if (text.length() <= limit) return text;
        int end = limit;
        if (Character.isHighSurrogate(text.charAt(end - 1))) end--;
        return text.substring(0, end);
    }

    private String stringValue(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    private String firstNonBlank(String... values) {
        for (String value : values) {
            if (StringUtils.hasText(value)) return value;
        }
        return "";
    }
}
