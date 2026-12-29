package com.flocier.domain.agent.runtime.agent.tool.cli;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.agent.runtime.agent.tool.ToolObservationText;
import org.apache.commons.lang3.StringUtils;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/** T-25：host_cli / browser 的模型可读 observation，不把 fields 整段 JSON 塞给模型。 */
public final class CliObservationText {

    private static final int MAX_SUMMARY_LINES = 8;
    private static final int MAX_LINE_CHARS = 300;
    private static final int MAX_JSON_SUMMARY_CHARS = 1200;
    private static final int MAX_CAPTURE_ITEMS = 5;
    /** 失败摘要上限：errorMessage（约 500 字符，含退出码前缀/help）。 */
    public static final int MAX_ERROR_SUMMARY_CHARS = 500;
    private static final int MAX_STDERR_ERROR_CHARS = 300;
    private static final Pattern URL_QUERY = Pattern.compile(
            "(?i)([a-z][a-z0-9+.-]*://[^\\s?#\"'<>]+)\\?[^\\s#\"'<>]*");
    private static final Pattern CDP_URL = Pattern.compile("(?i)\\bwss?://[^\\s\"'<>]+");
    private static final Pattern JSON_SECRET_PAIR = Pattern.compile(
            "(?i)(\"(?:token|access[_-]?token|refresh[_-]?token|id[_-]?token|api[_-]?key|apikey"
                    + "|secret|client[_-]?secret|password|passwd|authorization|cookie|set-cookie"
                    + "|credential|session[_-]?id)\"\\s*:\\s*)\"[^\"]*\"");
    private static final Pattern COOKIE_PAIR = Pattern.compile(
            "(?i)\\b(cookie|set-cookie)\\b\\s*[:=]\\s*(?:\"[^\"]*\"|'[^']*'|[^\\s,;}\\]]+)");
    private static final Pattern WHITESPACE = Pattern.compile("\\s+");

    /**
     * OpenCLI 结构化错误信封（{@code {ok:false,error:{code,message,help?,exitCode?,cause?}}}）。
     * 所有字段均已脱敏，summary 可直接作为 errorMessage 原因摘录。
     */
    public record OpenCliErrorEnvelope(String code, String message, String help, String summary) {
    }

    private CliObservationText() {
    }

    public static String hostCli(Map<String, Object> fields) {
        String tool = text(fields.get("tool"));
        String header = "CLI 执行完成" + (tool == null ? "" : "：" + tool) + meta(fields);
        return join(header, outputSection(fields), artifactSection(fields), factsSection(fields),
                captureSection(fields),
                "下一步：如需完整输出，请让命令写入 outputs/ 或缩小输出范围。");
    }

    public static String browser(Map<String, Object> fields, boolean agent) {
        boolean failed = Boolean.FALSE.equals(fields.get("ok"));
        String header = (agent ? "Agent 浏览器" : "浏览器") + (failed ? "执行失败" : "执行完成") + meta(fields);
        String next = fields.get("screenshot") instanceof Map<?, ?>
                ? "下一步：截图已登记到产物；如需更多页面，继续调用浏览器工具。"
                : "下一步：如需继续浏览，可再次调用浏览器工具；私有页需先连接并登录扩展。";
        return join(header, errorSection(fields), outputSection(fields), artifactSection(fields),
                factsSection(fields), captureSection(fields), screenshotErrorSection(fields), next);
    }

    /** 失败时把结构化错误原因明确展示给模型，避免 error 对象退化为「对象（N 字段）」。 */
    private static String errorSection(Map<String, Object> fields) {
        if (!Boolean.FALSE.equals(fields.get("ok"))) {
            return "";
        }
        OpenCliErrorEnvelope envelope = parseOpenCliError(text(fields.get("stdout")));
        if (envelope != null) {
            StringBuilder section = new StringBuilder("错误：");
            if (!StringUtils.isBlank(envelope.code()) && !StringUtils.isBlank(envelope.message())) {
                section.append(envelope.code()).append(" — ").append(envelope.message());
            } else if (!StringUtils.isBlank(envelope.message())) {
                section.append(envelope.message());
            } else {
                section.append(envelope.code());
            }
            if (!StringUtils.isBlank(envelope.help())) {
                section.append("\n提示：").append(envelope.help());
            }
            return section.toString();
        }
        String stderr = stderrErrorSummary(text(fields.get("stderr")), null);
        return stderr == null ? "" : "错误：" + stderr;
    }

    /**
     * 解析 OpenCLI 非 0 退出时的 stdout 错误信封。非 JSON / 非错误信封返回 null；
     * message/help 做脱敏（token、secret、cookie、URL query、CDP 地址）并单行限长。
     */
    public static OpenCliErrorEnvelope parseOpenCliError(String stdout) {
        if (StringUtils.isBlank(stdout)) {
            return null;
        }
        String trimmed = stdout.strip();
        int start = trimmed.indexOf('{');
        int end = trimmed.lastIndexOf('}');
        if (start < 0 || end <= start) {
            return null;
        }
        JSONObject json;
        try {
            json = JSON.parseObject(trimmed.substring(start, end + 1));
        } catch (RuntimeException ignored) {
            return null;
        }
        if (json == null) {
            return null;
        }
        Object errorValue = json.get("error");
        String code = null;
        String message = null;
        String help = null;
        if (errorValue instanceof Map<?, ?> error) {
            code = error.get("code") == null ? null : String.valueOf(error.get("code"));
            message = error.get("message") == null ? null : String.valueOf(error.get("message"));
            help = error.get("help") == null ? null : String.valueOf(error.get("help"));
        } else if (errorValue instanceof String text) {
            message = text;
        }
        if (StringUtils.isBlank(code) && StringUtils.isBlank(message)) {
            return null;
        }
        code = singleLine(sanitizeErrorText(code, null), 80);
        message = singleLine(sanitizeErrorText(message, null), MAX_ERROR_SUMMARY_CHARS);
        help = singleLine(sanitizeErrorText(help, null), MAX_LINE_CHARS);
        StringBuilder summary = new StringBuilder();
        if (!StringUtils.isBlank(code) && !StringUtils.isBlank(message)) {
            summary.append(code).append(" — ").append(message);
        } else if (!StringUtils.isBlank(message)) {
            summary.append(message);
        } else {
            summary.append(code);
        }
        if (!StringUtils.isBlank(help)) {
            summary.append("；提示：").append(help);
        }
        String bounded = truncate(summary.toString(), MAX_ERROR_SUMMARY_CHARS);
        return new OpenCliErrorEnvelope(blankToNull(code), blankToNull(message), blankToNull(help), bounded);
    }

    /** 非 JSON 失败时回退到 stderr 最后一行非噪声信息（已脱敏、限长）；无有效行返回 null。 */
    public static String stderrErrorSummary(String stderr, String secret) {
        String filtered = filterNoise(stderr);
        if (StringUtils.isBlank(filtered)) {
            return null;
        }
        String last = null;
        for (String raw : filtered.split("\\R")) {
            String line = singleLine(sanitizeErrorText(raw, secret), MAX_STDERR_ERROR_CHARS);
            if (!line.isBlank()) {
                last = line;
            }
        }
        return last;
    }

    /**
     * 错误摘要/日志脱敏：移除 CDP 地址与 URL query，隐藏 token/secret/cookie/
     * Authorization/storageKey 等敏感值；不抛异常。
     */
    public static String sanitizeErrorText(String text, String secret) {
        if (StringUtils.isBlank(text)) {
            return "";
        }
        String value = text;
        if (StringUtils.isNotBlank(secret)) {
            value = value.replace(secret, "[redacted]");
        }
        value = ToolObservationText.sanitizeForModel(value);
        value = CDP_URL.matcher(value).replaceAll("[内部地址]");
        value = JSON_SECRET_PAIR.matcher(value).replaceAll("$1\"[密钥]\"");
        value = COOKIE_PAIR.matcher(value).replaceAll("$1: [密钥]");
        value = URL_QUERY.matcher(value).replaceAll("$1?[参数已隐藏]");
        return value.strip();
    }

    private static String singleLine(String value, int maxChars) {
        if (StringUtils.isBlank(value)) {
            return "";
        }
        String collapsed = WHITESPACE.matcher(value).replaceAll(" ").strip();
        return truncate(collapsed, maxChars);
    }

    private static String blankToNull(String value) {
        return StringUtils.isBlank(value) ? null : value;
    }

    /** 捕获上限/越界/登记失败只给路径 basename 或工作区相对路径，不泄露本地绝对路径。 */
    private static String captureSection(Map<String, Object> fields) {
        StringBuilder text = new StringBuilder();
        Object skipped = fields.get("skipped");
        if (skipped instanceof List<?> list && !list.isEmpty()) {
            text.append("产物捕获：跳过 ").append(list.size()).append(" 个文件（文件仍保留，可下载）");
            int shown = 0;
            for (Object raw : list) {
                if (shown++ >= MAX_CAPTURE_ITEMS || !(raw instanceof Map<?, ?> item)) break;
                String path = value(item.get("path"));
                String name = value(item.get("name"));
                String reason = value(item.get("reason"));
                String message = value(item.get("message"));
                text.append("\n- ").append(path.isBlank() ? name : path);
                if (!reason.isBlank()) text.append("（").append(reason).append("）");
                if (!message.isBlank()) text.append(" ").append(message);
            }
            if (list.size() > MAX_CAPTURE_ITEMS) text.append("\n- …");
        }
        if (fields.get("capture") instanceof Map<?, ?> capture) {
            Object code = capture.get("errorCode");
            if (code != null) {
                if (text.length() > 0) text.append('\n');
                text.append("捕获限制：").append(code);
                String message = value(capture.get("errorMessage"));
                if (!message.isBlank()) text.append(" ").append(message);
            }
        }
        return text.toString();
    }

    /** 保留既有 screenshot_error 字段语义，并附加结构化 reason。 */
    private static String screenshotErrorSection(Map<String, Object> fields) {
        String error = value(fields.get("screenshot_error"));
        if (error.isBlank()) return "";
        Object code = fields.get("screenshot_error_code");
        return "截图：登记失败（screenshot_error" + (code == null ? "" : "：" + code) + "）" + error;
    }

    private static String meta(Map<String, Object> fields) {
        StringBuilder meta = new StringBuilder("（");
        Object exitCode = fields.get("exit_code");
        if (exitCode != null) meta.append("退出码 ").append(exitCode);
        Object duration = fields.get("duration_ms");
        if (duration instanceof Number number) {
            if (meta.length() > 1) meta.append("，");
            meta.append(String.format(java.util.Locale.ROOT, "%.1f s", number.doubleValue() / 1000.0));
        }
        if (Boolean.TRUE.equals(fields.get("timed_out"))) {
            if (meta.length() > 1) meta.append("，");
            meta.append("超时");
        }
        return meta.length() == 1 ? "" : meta.append("）").toString();
    }

    private static String outputSection(Map<String, Object> fields) {
        if (fields.get("redacted") != null) {
            Object chars = fields.get("stdout_chars");
            return "输出摘要：敏感命令，仅保留" + (chars == null ? "" : " " + chars + " 字符") + "，不展示正文。";
        }
        String summary = summary(fields.get("stdout"));
        if (summary != null && Boolean.FALSE.equals(fields.get("ok"))) {
            summary = sanitizeErrorText(summary, null);
        }
        StringBuilder text = new StringBuilder("输出摘要：").append(summary == null ? "无 stdout" : "\n" + summary);
        String stderr = filterNoise(value(fields.get("stderr")));
        if (!stderr.isBlank()) {
            text.append("\n错误输出：\n").append(snippet(stderr, 3));
        }
        if (Boolean.TRUE.equals(fields.get("truncated"))) {
            text.append("\n[原始输出已截断]");
        }
        return text.toString();
    }

    private static String summary(Object raw) {
        String stdout = raw == null ? "" : String.valueOf(raw);
        if (stdout.isBlank()) {
            return null;
        }
        String trimmed = stdout.strip();
        if ((trimmed.startsWith("{") && trimmed.endsWith("}"))
                || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
            try {
                Object parsed = JSON.parse(trimmed);
                String summary = fromJson(parsed);
                if (!summary.isBlank()) {
                    return ToolObservationText.sanitizeForModel(summary);
                }
            } catch (RuntimeException ignored) {
                // JSON 解析失败时按文本摘要降级，不把转义 JSON 原样交给模型。
            }
        }
        return snippet(stdout, MAX_SUMMARY_LINES);
    }

    private static String fromJson(Object parsed) {
        if (parsed instanceof JSONObject object) {
            StringBuilder text = new StringBuilder();
            int count = 0;
            for (Map.Entry<String, Object> entry : object.entrySet()) {
                if (count++ >= MAX_SUMMARY_LINES) {
                    text.append("\n…");
                    break;
                }
                if (text.length() > 0) text.append('\n');
                text.append(entry.getKey()).append(": ").append(jsonValue(entry.getValue()));
            }
            return truncate(text.toString(), MAX_JSON_SUMMARY_CHARS);
        }
        if (parsed instanceof JSONArray array) {
            return truncate("返回 " + array.size() + " 项：" + jsonValue(array), MAX_JSON_SUMMARY_CHARS);
        }
        return truncate(String.valueOf(parsed), MAX_JSON_SUMMARY_CHARS);
    }

    private static String jsonValue(Object value) {
        if (value instanceof Map<?, ?> map) {
            Object title = map.get("title");
            Object name = map.get("name");
            Object status = map.get("status");
            if (title != null) return String.valueOf(title);
            if (name != null) return String.valueOf(name);
            if (status != null) return String.valueOf(status);
            Object code = map.get("code");
            Object message = map.get("message");
            if (code != null && message != null) {
                return truncate(sanitizeErrorText(code + " — " + message, null), MAX_LINE_CHARS);
            }
            if (map.size() <= 3) {
                StringBuilder nested = new StringBuilder("{");
                int count = 0;
                for (Map.Entry<?, ?> entry : map.entrySet()) {
                    if (count++ > 0) nested.append(", ");
                    nested.append(entry.getKey()).append(": ").append(jsonValue(entry.getValue()));
                }
                return truncate(nested.append('}').toString(), MAX_LINE_CHARS);
            }
            return "对象（" + map.size() + " 字段）";
        }
        if (value instanceof List<?> list) {
            if (list.size() > 5) {
                return "列表（" + list.size() + " 项）";
            }
            StringBuilder items = new StringBuilder("[");
            for (int index = 0; index < list.size(); index++) {
                if (index > 0) items.append(", ");
                items.append(jsonValue(list.get(index)));
            }
            return truncate(items.append(']').toString(), MAX_LINE_CHARS);
        }
        return value == null ? "" : truncate(String.valueOf(value), MAX_LINE_CHARS);
    }

    private static String artifactSection(Map<String, Object> fields) {
        Object screenshot = fields.get("screenshot");
        if (screenshot instanceof Map<?, ?> map) {
            String name = value(map.get("name"));
            return "产物：" + artifact(name.isBlank() ? "浏览器截图" : name, map, false);
        }
        Object artifacts = fields.get("artifacts");
        if (!(artifacts instanceof List<?> list) || list.isEmpty()) {
            return "";
        }
        StringBuilder text = new StringBuilder("产物：");
        int count = 0;
        for (Object item : list) {
            if (!(item instanceof Map<?, ?> map) || !Boolean.TRUE.equals(map.get("registered"))) continue;
            if (count++ > 0) text.append("、");
            text.append(artifact(value(map.get("name")), map, true));
        }
        return count == 0 ? "" : text.toString();
    }

    private static String artifact(String name, Map<?, ?> map, boolean withPath) {
        StringBuilder text = new StringBuilder(name.isBlank() ? "文件" : name).append("（已登记");
        String path = withPath ? value(map.get("path")) : "";
        if (!path.isBlank()) text.append("；").append(path);
        String artifactId = value(map.get("artifactId"));
        if (!artifactId.isBlank()) text.append("；产物 ").append(artifactId);
        return text.append("）").toString();
    }

    /** 只给模型一行确定性事实，避免整段 JSON 进入 observation。 */
    private static String factsSection(Map<String, Object> fields) {
        Map<String, Object> facts = new LinkedHashMap<>();
        Object exitCode = fields.get("exit_code");
        if (exitCode != null) facts.put("exit_code", exitCode);
        Object duration = fields.get("duration_ms");
        if (duration != null) facts.put("duration_ms", duration);
        if (fields.get("timed_out") != null) facts.put("timed_out", fields.get("timed_out"));
        if (fields.get("ok") != null) facts.put("ok", fields.get("ok"));
        return facts.isEmpty() ? "" : JSON.toJSONString(facts);
    }

    /** 过滤 OpenCLI/插件启动噪声，避免模型把安装提示当成工具错误。 */
    private static String filterNoise(String stderr) {
        if (stderr == null || stderr.isBlank()) {
            return "";
        }
        StringBuilder filtered = new StringBuilder();
        for (String line : stderr.split("\\R")) {
            String stripped = line.strip();
            if (stripped.isEmpty()) continue;
            if (stripped.contains("cmd.js: cli is not defined")
                    || stripped.startsWith("Plugin .plugin-")
                    || stripped.startsWith("Update available:")) {
                continue;
            }
            if (filtered.length() > 0) filtered.append('\n');
            filtered.append(stripped);
        }
        return filtered.toString();
    }

    private static String snippet(String text, int maxLines) {
        StringBuilder snippet = new StringBuilder();
        int lines = 0;
        for (String raw : text.split("\\R")) {
            String line = raw.strip();
            if (line.isEmpty()) continue;
            if (lines++ >= maxLines) {
                snippet.append("\n…");
                break;
            }
            if (snippet.length() > 0) snippet.append('\n');
            snippet.append(truncate(sanitizeErrorText(line, null), MAX_LINE_CHARS));
        }
        return snippet.toString();
    }

    private static String truncate(String value, int max) {
        return value.length() <= max ? value : value.substring(0, max - 1) + "…";
    }

    private static String join(String... lines) {
        StringBuilder text = new StringBuilder();
        for (String line : lines) {
            if (line == null || line.isBlank()) continue;
            if (text.length() > 0) text.append('\n');
            text.append(line);
        }
        return text.toString();
    }

    private static String text(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    private static String value(Object value) {
        return value == null ? "" : String.valueOf(value);
    }
}
