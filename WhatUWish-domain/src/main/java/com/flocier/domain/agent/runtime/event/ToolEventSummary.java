package com.flocier.domain.agent.runtime.event;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import org.springframework.util.StringUtils;

import java.net.URI;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * T-20261206-10c：工具事件的受控展示摘要。
 *
 * <p>argumentsSummary 来自请求参数的结构化投影；resultSummary 来自工具 structuredOutput
 * 的显式字段，不从 observation 截断。两者都单行、≤80 字符、脱敏；不可信时返回 null。</p>
 */
public final class ToolEventSummary {

    static final int MAX_LENGTH = 80;
    private static final Pattern ARTIFACT_ID = Pattern.compile(
            "(?i)\\b(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{24,})\\b");
    private static final Pattern WHITESPACE = Pattern.compile("\\s+");
    private static final Pattern STORAGE_PAIR = Pattern.compile(
            "(?i)\\b(?:storageType|storageKey|storageRef|storage_type|storage_key|storage_ref)=([^,;\\s]+)");

    private ToolEventSummary() {
    }

    public static String arguments(String toolName, String requestPayloadJson, String fallback) {
        if ("emit_ui_tree".equals(toolName)) return "发布交互画布";
        if ("emit_ui_patch".equals(toolName)) return "更新交互画布";
        if ("artifact_read".equals(toolName)) {
            return "Artifact 的内部读取定位参数不在运行展示中提供。";
        }
        if ("artifact_save".equals(toolName)) {
            return "工具参数可能包含正文或本地定位信息，不在运行展示中提供。";
        }
        Object arguments = argumentsFromPayload(requestPayloadJson);
        if (arguments == null && fallback != null && fallback.strip().startsWith("{")) {
            try {
                arguments = JSON.parseObject(fallback);
            } catch (RuntimeException ignored) {
                // 旧数据不是合法 JSON 时按文本兜底，仍走脱敏与限长。
            }
        }
        if (arguments == null) {
            return clean(fallback);
        }
        String specific = specificArguments(toolName, arguments);
        return clean(specific == null ? compact(arguments) : specific);
    }

    public static String result(String toolName, String status, boolean success, Object structured,
                                List<Map<String, Object>> artifactDescriptors) {
        if (!success || isFailureStatus(status)) {
            return null;
        }
        Map<?, ?> data = structured instanceof Map<?, ?> map ? map : Map.of();
        String artifactName = firstArtifactName(artifactDescriptors);
        int artifactCount = artifactDescriptors == null ? 0 : artifactDescriptors.size();
        String summary = switch (toolName == null ? "" : toolName) {
            case "workspace_read" -> workspaceRead(data);
            case "workspace_list" -> "列出 " + path(data) + "（" + size(data.get("entries")) + " 项）";
            case "workspace_glob" -> "找到 " + size(data.get("files")) + " 个文件";
            case "workspace_grep" -> grep(data);
            case "workspace_write" -> "写入 " + path(data) + "（" + value(data.get("bytes")) + " 字节）";
            case "workspace_edit" -> "编辑 " + path(data) + "（" + value(data.get("replacements")) + " 处）";
            case "workspace_register" -> "登记产物 " + path(data);
            case "code_execution", "bash" -> execution(data, artifactCount);
            case "web_search" -> "找到 " + size(data.get("results")) + " 个来源";
            case "web_fetch" -> webFetch(data);
            case "deep_search_tool" -> "研究完成：" + valueOrDefault(data.get("sourceCount"), "0") + " 个来源";
            case "artifact_read" -> "读取产物（" + valueOrDefault(
                    data.containsKey("returnedLength") ? data.get("returnedLength") : data.get("contentLength"), "0") + " 字符）";
            case "report_tool" -> artifactName == null ? "生成报告" : "生成 " + artifactName;
            case "image_generation_tool" -> "生成 " + valueOrDefault(data.get("generatedCount"), "0") + " 张图片";
            case "document_generate", "docgen" -> artifactName == null ? "生成文档" : "生成 " + artifactName;
            default -> toolName != null && toolName.startsWith("mcp") ? "MCP 工具完成" : null;
        };
        return clean(summary);
    }

    public static String clean(String value) {
        if (!StringUtils.hasText(value)) {
            return null;
        }
        String summary = STORAGE_PAIR.matcher(value).replaceAll("[内部定位]");
        summary = RuntimeEventToolPresentation.sanitizeStorage(summary);
        summary = ARTIFACT_ID.matcher(summary).replaceAll("[产物]");
        summary = WHITESPACE.matcher(summary).replaceAll(" ").strip();
        if (!StringUtils.hasText(summary)) {
            return null;
        }
        return summary.length() <= MAX_LENGTH ? summary : summary.substring(0, MAX_LENGTH - 1) + "…";
    }

    private static boolean isFailureStatus(String status) {
        if (!StringUtils.hasText(status)) {
            return false;
        }
        String normalized = status.toLowerCase(Locale.ROOT);
        return normalized.contains("fail") || normalized.contains("cancel") || normalized.contains("error");
    }

    private static Object argumentsFromPayload(String requestPayloadJson) {
        if (!StringUtils.hasText(requestPayloadJson)) {
            return null;
        }
        try {
            JSONObject payload = JSON.parseObject(requestPayloadJson);
            Object arguments = payload == null ? null : payload.get("arguments");
            if (arguments instanceof Map<?, ?> map && map.isEmpty()) {
                return null;
            }
            return arguments;
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    private static String specificArguments(String toolName, Object arguments) {
        if (!(arguments instanceof Map<?, ?> map)) {
            return null;
        }
        return switch (toolName == null ? "" : toolName) {
            case "workspace_write" -> map.get("path") == null ? "写入工作区文件" : "写入 " + map.get("path");
            case "workspace_edit" -> map.get("path") == null ? "编辑工作区文件" : "编辑 " + map.get("path");
            case "workspace_register" -> map.get("path") == null ? "登记产物" : "登记产物 " + map.get("path");
            case "code_execution" -> "执行 Python 代码";
            case "bash" -> map.get("command") == null ? "执行 shell 命令" : "执行命令：" + map.get("command");
            case "report_tool" -> "生成报告";
            case "deep_search_tool" -> map.get("query") == null ? "执行深度调研" : "调研：" + map.get("query");
            case "web_fetch" -> map.get("url") == null ? "抓取网页" : "抓取 " + map.get("url");
            case "web_search" -> map.get("query") == null ? "网页搜索" : "搜索：" + map.get("query");
            default -> null;
        };
    }

    private static String compact(Object arguments) {
        if (arguments instanceof Map<?, ?> map) {
            StringBuilder text = new StringBuilder();
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                if (entry.getKey() == null) continue;
                if (text.length() > 0) text.append(", ");
                text.append(entry.getKey()).append('=').append(scalar(entry.getValue()));
            }
            return text.toString();
        }
        return String.valueOf(arguments);
    }

    private static String scalar(Object value) {
        if (value == null) return "";
        if (value instanceof CharSequence || value instanceof Number || value instanceof Boolean) {
            return String.valueOf(value);
        }
        return JSON.toJSONString(value);
    }

    private static String workspaceRead(Map<?, ?> data) {
        String path = path(data);
        if (Boolean.TRUE.equals(data.get("unchanged"))) {
            return "文件未变化：" + path;
        }
        String content = data.get("content") instanceof String text ? text : "";
        int lines = content.isEmpty() ? 0 : (int) content.lines().count();
        return "读取 " + path + "（" + lines + " 行）";
    }

    private static String grep(Map<?, ?> data) {
        List<?> matches = data.get("matches") instanceof List<?> list ? list : List.of();
        if (matches.isEmpty()) {
            return "未找到匹配";
        }
        Object first = matches.get(0);
        if (first instanceof Map<?, ?> match) {
            return "匹配 " + matches.size() + " 处：" + match.get("path") + ":" + match.get("line");
        }
        return "匹配 " + matches.size() + " 处";
    }

    private static String execution(Map<?, ?> data, int artifactCount) {
        Object exitCode = data.get("exitCode");
        String prefix = exitCode == null ? "执行完成" : "退出码 " + exitCode;
        return artifactCount > 0 ? prefix + "；生成 " + artifactCount + " 个文件" : prefix;
    }

    private static String webFetch(Map<?, ?> data) {
        String host = host(data.get("finalUrl"));
        if (host == null) host = host(data.get("url"));
        String chars = valueOrDefault(data.get("sourceContentChars"), null);
        if (host == null) return "抓取网页完成";
        return chars == null ? "抓取 " + host : "抓取 " + host + "（" + chars + " 字符）";
    }

    private static String host(Object value) {
        if (value == null) return null;
        try {
            String text = String.valueOf(value);
            String host = URI.create(text).getHost();
            return StringUtils.hasText(host) ? host : null;
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    private static String path(Map<?, ?> data) {
        Object path = data.get("path");
        String value = path == null ? null : String.valueOf(path);
        return value == null || value.isBlank() ? "工作区" : value;
    }

    private static int size(Object value) {
        return value instanceof List<?> list ? list.size() : 0;
    }

    private static String value(Object value) {
        return value == null ? "?" : String.valueOf(value);
    }

    private static String valueOrDefault(Object value, String fallback) {
        return value == null ? fallback : String.valueOf(value);
    }

    private static String firstArtifactName(List<Map<String, Object>> descriptors) {
        if (descriptors == null || descriptors.isEmpty()) return null;
        Map<String, Object> descriptor = descriptors.get(0);
        Object name = descriptor.get("fileName");
        if (name == null) name = descriptor.get("name");
        return name == null ? null : String.valueOf(name);
    }
}
