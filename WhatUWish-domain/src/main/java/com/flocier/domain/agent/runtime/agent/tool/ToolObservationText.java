package com.flocier.domain.agent.runtime.agent.tool;

import com.alibaba.fastjson.JSON;
import org.apache.commons.lang3.StringUtils;

import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * T-10b/T-25：工具 observation 的统一可读序列化与脱敏。
 *
 * <p>结构化结果按缩进键值/列表展开，不把 Map/List 整体转成一行 JSON；
 * legacy Object 路径同样走这里，避免模型收到整段转义 JSON。</p>
 */
public final class ToolObservationText {

    private static final Pattern STORAGE_PAIR = Pattern.compile(
            "(?i)\\b(?:storageType|storageKey|storageRef|storage_type|storage_key|storage_ref)\\b\\s*[:=]\\s*"
                    + "(?:\"[^\"]*\"|'[^']*'|[^\\s,;}\\]\"]+)");
    private static final Pattern JSON_STORAGE_PAIR = Pattern.compile(
            "(?i)(\"(?:storageType|storageKey|storageRef|storage_type|storage_key|storage_ref)\"\\s*:\\s*)\"[^\"]*\"");
    private static final Pattern SECRET_PAIR = Pattern.compile(
            "(?i)\\b(?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|token|secret|password|passwd"
                    + "|authorization|client[_-]?secret)\\b\\s*[:=]\\s*(?!\\[)(?:\"[^\"]*\"|'[^']*'|[^\"\\r\\n,;}\\]]+)");
    private static final Pattern BEARER_TOKEN = Pattern.compile(
            "(?i)\\bBearer\\s+[A-Za-z0-9._~+/=-]+");
    private static final Pattern ANSI_ESCAPE = Pattern.compile("\\u001B\\[[0-9;?]*[ -/]*[@-~]");
    private static final Pattern WINDOWS_PATH = Pattern.compile(
            "(?i)(?<![A-Za-z0-9])[A-Z]:[\\\\/][^\\s\"'<>|:]+");
    private static final Pattern POSIX_PATH = Pattern.compile(
            "(?<![A-Za-z0-9])/(?:tmp|home|usr|var|opt|root|etc|app|workspace|private|Users|mnt|srv|data)"
                    + "/[^\\s\"'<>:]*");
    private static final Pattern URL_QUERY = Pattern.compile(
            "(?i)(https?://[^\\s?#\"'<>]+)\\?([^\\s#\"'<>]*)");
    private static final Pattern SENSITIVE_QUERY_KEY = Pattern.compile(
            "(?i)^(?:token|access[_-]?token|refresh[_-]?token|id[_-]?token|api[_-]?key|apikey|key"
                    + "|secret|client[_-]?secret|password|passwd|auth(?:orization)?|sig(?:nature)?"
                    + "|credential|session(?:id)?|code)$");

    private ToolObservationText() {
    }

    public static String serialize(Object payload) {
        if (payload == null) {
            return "";
        }
        StringBuilder text = new StringBuilder();
        append(text, payload, 0);
        return text.toString().stripTrailing();
    }

    /**
     * 若 observation 是整段 JSON，则转成可读键值文本；普通文本原样返回。
     * 已知工具不得把完整 JSON 静默塞给模型。
     */
    public static String readable(String observation) {
        if (!StringUtils.isNotBlank(observation)) {
            return observation;
        }
        String trimmed = observation.strip();
        if (!(trimmed.startsWith("{") && trimmed.endsWith("}")
                || trimmed.startsWith("[") && trimmed.endsWith("]"))) {
            return observation;
        }
        try {
            return serialize(JSON.parse(trimmed));
        } catch (Exception ignored) {
            return observation;
        }
    }

    public static String sanitizeForModel(String value) {
        if (!StringUtils.isNotBlank(value)) {
            return value;
        }
        String sanitized = JSON_STORAGE_PAIR.matcher(value).replaceAll("$1\"[内部定位]\"");
        sanitized = STORAGE_PAIR.matcher(sanitized).replaceAll("[内部定位]");
        sanitized = URL_QUERY.matcher(sanitized).replaceAll(
                match -> match.group(1) + "?" + redactQuery(match.group(2)));
        sanitized = SECRET_PAIR.matcher(sanitized).replaceAll("[密钥]");
        sanitized = BEARER_TOKEN.matcher(sanitized).replaceAll("Bearer [密钥]");
        sanitized = ANSI_ESCAPE.matcher(sanitized).replaceAll("");
        sanitized = WINDOWS_PATH.matcher(sanitized).replaceAll("[内部路径]");
        sanitized = POSIX_PATH.matcher(sanitized).replaceAll("[内部路径]");
        return sanitized;
    }

    private static String redactQuery(String query) {
        if (query == null || query.isEmpty()) {
            return "";
        }
        StringBuilder out = new StringBuilder();
        for (String pair : query.split("&", -1)) {
            if (out.length() > 0) {
                out.append('&');
            }
            int separator = pair.indexOf('=');
            String key = separator < 0 ? pair : pair.substring(0, separator);
            if (SENSITIVE_QUERY_KEY.matcher(key).matches()) {
                out.append(key).append("=[参数已隐藏]");
            } else {
                out.append(pair);
            }
        }
        return out.toString();
    }

    private static void append(StringBuilder out, Object value, int depth) {
        if (value == null) {
            return;
        }
        if (value instanceof Map<?, ?> map) {
            if (map.isEmpty()) {
                out.append("（无字段）");
                return;
            }
            boolean first = true;
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                if (entry.getKey() == null) continue;
                if (!first) out.append('\n');
                first = false;
                indent(out, depth).append(entry.getKey()).append(": ");
                Object nested = entry.getValue();
                if (isScalar(nested)) {
                    out.append(scalar(nested));
                } else {
                    out.append('\n');
                    append(out, nested, depth + 1);
                }
            }
            return;
        }
        if (value instanceof List<?> list) {
            if (list.isEmpty()) {
                out.append("（空列表）");
                return;
            }
            boolean first = true;
            for (Object item : list) {
                if (!first) out.append('\n');
                first = false;
                indent(out, depth).append("- ");
                if (isScalar(item)) {
                    out.append(scalar(item));
                } else {
                    out.append('\n');
                    append(out, item, depth + 1);
                }
            }
            return;
        }
        out.append(scalar(value));
    }

    private static StringBuilder indent(StringBuilder out, int depth) {
        return out.append("  ".repeat(Math.max(0, depth)));
    }

    private static boolean isScalar(Object value) {
        return value == null || value instanceof CharSequence || value instanceof Number
                || value instanceof Boolean || value instanceof Character;
    }

    private static String scalar(Object value) {
        if (value == null) return "";
        if (value instanceof CharSequence || value instanceof Number || value instanceof Boolean
                || value instanceof Character) {
            return String.valueOf(value);
        }
        try {
            return JSON.toJSONString(value);
        } catch (Exception ignored) {
            return StringUtils.defaultString(String.valueOf(value));
        }
    }
}
