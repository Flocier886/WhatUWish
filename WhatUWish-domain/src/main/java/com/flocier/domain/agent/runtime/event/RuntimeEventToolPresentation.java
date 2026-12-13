package com.flocier.domain.agent.runtime.event;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import org.springframework.util.StringUtils;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Runtime Event 面向用户的工具文本投影。
 *
 * <p>工具的 observation 是 Agent 决策上下文，可以包含内部 Artifact 定位信息和受限正文；
 * Runtime Event 与 History Replay 不是该上下文的镜像，只能展示受控摘要。</p>
 */
public final class RuntimeEventToolPresentation {

    private static final String ARTIFACT_READ_TOOL = "artifact_read";
    private static final String ARTIFACT_READ_ARGUMENTS = "Artifact 的内部读取定位参数不在运行展示中提供。";
    private static final String ARTIFACT_READ_OBSERVATION = "Agent 已分段读取既有 Artifact；正文仅用于当前运行决策，不在运行记录中展示。";
    private static final String ARTIFACT_READ_FAILURE_OBSERVATION = "产物读取未成功；正文与内部定位不在运行记录中展示，详情见错误码与 toolResult。";
    private static final String SENSITIVE_ARGUMENTS = "工具参数可能包含正文或本地定位信息，不在运行展示中提供。";
    private static final int MAX_OBSERVATION_LENGTH = 1_200;
    /** T-22：展开体完整结果的字符上限（UTF-8 近似）。 */
    public static final int MAX_TOOL_RESULT_CHARS = 16 * 1024;
    private static final String TRUNCATION_HINT = " [结果较长，已显示前 16 KB；完整内容见文件或账本]";
    private static final Pattern STORAGE_REFERENCE_LINE = Pattern.compile(
            "(?im)^.*(?:storageType|storageKey|storageRef|storage_type|storage_key|storage_ref).*(?:\\R|$)"
    );
    private static final Pattern STORAGE_REFERENCE_CALL = Pattern.compile(
            "(?i)artifact_read\\(\\s*(?:storageType|storageKey|storageRef|storage_type|storage_key|storage_ref)\\s*=\\s*[^)]*\\)"
    );
    private static final Pattern STORAGE_VALUE = Pattern.compile(
            "(?i)\\b(?:storageType|storageKey|storageRef|storage_type|storage_key|storage_ref)\\b\\s*[:=]\\s*"
                    + "(?:\"[^\"]*\"|'[^']*'|[^\\s,;}\\]\"]+)");
    private static final Pattern JSON_STORAGE_VALUE = Pattern.compile(
            "(?i)(\"(?:storageType|storageKey|storageRef|storage_type|storage_key|storage_ref)\"\\s*:\\s*)"
                    + "\"[^\"]*\"");
    private static final Pattern SECRET_PAIR = Pattern.compile(
            "(?i)\\b(?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|token|secret|password|passwd"
                    + "|authorization|client[_-]?secret)\\b\\s*[:=]\\s*(?:\"[^\"]*\"|'[^']*'|[^\"\\r\\n,;}\\]]+)");
    private static final Pattern JSON_SECRET_PAIR = Pattern.compile(
            "(?i)(\"(?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|token|secret|password|passwd"
                    + "|authorization|client[_-]?secret)\"\\s*:\\s*)\"[^\"]*\"");
    private static final Pattern BEARER_TOKEN = Pattern.compile(
            "(?i)\\bBearer\\s+[A-Za-z0-9._~+/=-]+");
    private static final Pattern SK_TOKEN = Pattern.compile("\\b(?:sk|pk)-[A-Za-z0-9]{8,}\\b");
    private static final Pattern ANSI_ESCAPE = Pattern.compile("\\u001B\\[[0-9;?]*[ -/]*[@-~]");
    private static final Pattern WINDOWS_PATH = Pattern.compile(
            "(?i)(?<![A-Za-z0-9])[A-Z]:[\\\\/][^\\s\"'<>|:]+");
    private static final Pattern POSIX_PATH = Pattern.compile(
            "(?<![A-Za-z0-9])/(?:tmp|home|usr|var|opt|root|etc|app|workspace|private|Users|mnt|srv|data)"
                    + "/[^\\s\"'<>:]*");
    /**
     * artifact ID 只匹配 UUID 与 24–63 位 legacy 十六进制 ID。
     *
     * <p>64 位十六进制是 SHA-256 内容 hash（{@code oldHash/newHash/fileHash} 等），属于工具结果事实，
     * 不能被当作内部产物定位替换。这里用长度上界精确排除，而不是放开所有长十六进制串。</p>
     */
    private static final Pattern ARTIFACT_ID = Pattern.compile(
            "(?i)\\b(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{24,63})\\b");
    /** 字段名明确表达内容 hash 时，字段值即使是 24–63 位也不按 artifact ID 脱敏。 */
    private static final Pattern HASH_FIELD_VALUE = Pattern.compile(
            "(?i)(\"(?:oldHash|newHash|fileHash|hash)\"\\s*:\\s*\")([0-9a-f]+)(\")");

    private RuntimeEventToolPresentation() {
    }

    public static String arguments(String toolName, String arguments) {
        if ("emit_ui_tree".equals(toolName)) return "发布交互画布";
        if ("emit_ui_patch".equals(toolName)) return "更新交互画布";
        if (ARTIFACT_READ_TOOL.equals(toolName)) {
            return ARTIFACT_READ_ARGUMENTS;
        }
        if (containsArtifactBodyOrLocalWriteArguments(toolName)) {
            return SENSITIVE_ARGUMENTS;
        }
        return redactStorageReferences(arguments);
    }

    /**
     * T-30b r1：artifact_read 的展示投影必须跟随终态。
     * 成功时隐藏正文；失败时给出可读失败语义，不能把失败投影成“已分段读取”。
     */
    public static String observation(String toolName, String status, String observation) {
        if (ARTIFACT_READ_TOOL.equals(toolName)) {
            return "SUCCEEDED".equalsIgnoreCase(status)
                    ? ARTIFACT_READ_OBSERVATION : ARTIFACT_READ_FAILURE_OBSERVATION;
        }
        return limit(redactStorageReferences(observation));
    }

    public static String errorMessage(String errorMessage) {
        return redactStorageReferences(errorMessage);
    }

    public static String summary(String summary) {
        return redactStorageReferences(summary);
    }

    /** T-10c：供受控摘要复用同一 storage 脱敏口径。 */
    public static String sanitizeStorage(String value) {
        return redactStorageReferences(value);
    }

    /**
     * T-142a：工具参数增量脱敏。
     *
     * <p>参数是流式 JSON 片段，不能套用整行删除或 artifact_read 整段替换；这里只替换明确的
     * 密钥值与内部定位值，保留 JSON 结构与增量文本。逐帧调用，因此跨帧拆开的敏感值无法在此层
     * 完整识别。</p>
     */
    public static String sanitizeArgumentsDelta(String value) {
        if (!StringUtils.hasText(value)) {
            return value;
        }
        String sanitized = JSON_STORAGE_VALUE.matcher(value).replaceAll("$1\"[内部定位]\"");
        sanitized = STORAGE_VALUE.matcher(sanitized).replaceAll("[内部定位]");
        sanitized = JSON_SECRET_PAIR.matcher(sanitized).replaceAll("$1\"[密钥]\"");
        sanitized = SECRET_PAIR.matcher(sanitized).replaceAll("[密钥]");
        sanitized = BEARER_TOKEN.matcher(sanitized).replaceAll("Bearer [密钥]");
        sanitized = SK_TOKEN.matcher(sanitized).replaceAll("[密钥]");
        sanitized = ANSI_ESCAPE.matcher(sanitized).replaceAll("");
        return sanitized;
    }

    /** T-22：live 与 ledger 共用的 canonical 结果投影。 */
    public static Object canonicalResult(ToolExecutionResult result) {
        if (result == null) {
            return null;
        }
        Object structured = result.getStructuredOutput();
        if (structured != null && (!(structured instanceof Map<?, ?> map) || !map.isEmpty())) {
            return structured;
        }
        if (StringUtils.hasText(result.getOutputText())) {
            return Map.of("text", result.getOutputText());
        }
        if (result.getLedgerFacts() != null && !result.getLedgerFacts().isEmpty()) {
            return Map.of("ledgerFacts", result.getLedgerFacts());
        }
        return Map.of();
    }

    /** 从 ledger responsePayloadJson 的 result 读取完整结果；缺字段/坏 JSON 返回空视图。 */
    public static ToolResultView toolResultFromLedger(String responsePayloadJson) {
        if (!StringUtils.hasText(responsePayloadJson)) {
            return ToolResultView.EMPTY;
        }
        try {
            JSONObject payload = JSON.parseObject(responsePayloadJson);
            if (payload == null || !payload.containsKey("result")) {
                return ToolResultView.EMPTY;
            }
            return toolResult(payload.get("result"));
        } catch (RuntimeException ignored) {
            return ToolResultView.EMPTY;
        }
    }

    /** 把 canonical structured/text 结果转为 display-safe、有上限的展开体文本。 */
    public static ToolResultView toolResult(Object canonical) {
        String text = displayText(canonical);
        if (!StringUtils.hasText(text)) {
            return ToolResultView.EMPTY;
        }
        text = sanitizeToolResult(text);
        if (!StringUtils.hasText(text)) {
            return ToolResultView.EMPTY;
        }
        if (text.length() <= MAX_TOOL_RESULT_CHARS) {
            return new ToolResultView(text, false);
        }
        int keep = Math.max(0, MAX_TOOL_RESULT_CHARS - TRUNCATION_HINT.length());
        return new ToolResultView(text.substring(0, keep) + TRUNCATION_HINT, true);
    }

    private static String displayText(Object canonical) {
        if (canonical == null) {
            return null;
        }
        if (canonical instanceof Map<?, ?> map) {
            if (map.isEmpty()) {
                return null;
            }
            if (map.size() == 1 && map.containsKey("ledgerFacts")) {
                return null;
            }
            if (map.size() == 1 && map.get("text") instanceof String text) {
                // T-28：canonical 的 {text:"..."} 壳在投影层解包，T-24 不再处理 JSON 壳。
                return StringUtils.hasText(text) ? text : null;
            }
        }
        if (canonical instanceof List<?> list && list.isEmpty()) {
            return null;
        }
        if (canonical instanceof CharSequence chars) {
            return StringUtils.hasText(chars) ? chars.toString() : null;
        }
        try {
            return JSON.toJSONString(canonical);
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    private static String sanitizeToolResult(String value) {
        String sanitized = value;
        if (sanitized.indexOf('\n') >= 0 || sanitized.indexOf('\r') >= 0) {
            sanitized = redactStorageReferences(sanitized);
        }
        // 先保护 hash 字段值（任意长度的十六进制），避免 24–63 位 hash 被误判为 legacy artifact ID；
        // 其余脱敏规则保持原有顺序。占位符本身不含十六进制/路径/密钥特征。
        Map<String, String> protectedHashes = new LinkedHashMap<>();
        sanitized = protectHashFieldValues(sanitized, protectedHashes);
        sanitized = JSON_STORAGE_VALUE.matcher(sanitized).replaceAll("$1\"[内部定位]\"");
        sanitized = STORAGE_VALUE.matcher(sanitized).replaceAll("[内部定位]");
        sanitized = JSON_SECRET_PAIR.matcher(sanitized).replaceAll("$1\"[密钥]\"");
        sanitized = SECRET_PAIR.matcher(sanitized).replaceAll("[密钥]");
        sanitized = BEARER_TOKEN.matcher(sanitized).replaceAll("Bearer [密钥]");
        sanitized = SK_TOKEN.matcher(sanitized).replaceAll("[密钥]");
        sanitized = ANSI_ESCAPE.matcher(sanitized).replaceAll("");
        sanitized = WINDOWS_PATH.matcher(sanitized).replaceAll("[内部路径]");
        sanitized = POSIX_PATH.matcher(sanitized).replaceAll("[内部路径]");
        sanitized = ARTIFACT_ID.matcher(sanitized).replaceAll("[产物]");
        sanitized = restoreHashFieldValues(sanitized, protectedHashes);
        return sanitized.trim();
    }

    private static String protectHashFieldValues(String value, Map<String, String> protectedHashes) {
        Matcher matcher = HASH_FIELD_VALUE.matcher(value);
        StringBuilder protectedText = new StringBuilder();
        while (matcher.find()) {
            String placeholder = "__WU_HASH_" + protectedHashes.size() + "_QZ__";
            protectedHashes.put(placeholder, matcher.group(2));
            matcher.appendReplacement(protectedText,
                    Matcher.quoteReplacement(matcher.group(1) + placeholder + matcher.group(3)));
        }
        matcher.appendTail(protectedText);
        return protectedText.toString();
    }

    private static String restoreHashFieldValues(String value, Map<String, String> protectedHashes) {
        String restored = value;
        for (Map.Entry<String, String> entry : protectedHashes.entrySet()) {
            restored = restored.replace(entry.getKey(), entry.getValue());
        }
        return restored;
    }

    /** T-22：展开体完整结果及截断标记。 */
    public record ToolResultView(String text, boolean truncated) {
        public static final ToolResultView EMPTY = new ToolResultView(null, false);
    }

    private static String redactStorageReferences(String value) {
        if (!StringUtils.hasText(value)) {
            return value;
        }
        String withoutLines = STORAGE_REFERENCE_LINE.matcher(value).replaceAll("");
        return STORAGE_REFERENCE_CALL.matcher(withoutLines).replaceAll("artifact_read(artifactId=已关联产物)").trim();
    }

    private static boolean containsArtifactBodyOrLocalWriteArguments(String toolName) {
        return "artifact_save".equals(toolName);
    }

    private static String limit(String value) {
        if (!StringUtils.hasText(value) || value.length() <= MAX_OBSERVATION_LENGTH) {
            return value;
        }
        return value.substring(0, MAX_OBSERVATION_LENGTH) + "\n[运行展示已截断]";
    }
}
