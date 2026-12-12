package com.flocier.domain.agent.runtime.agent.tool.cli;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.agent.runtime.agent.tool.ToolObservationText;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** T-25：host_cli / browser 的模型可读 observation，不把 fields 整段 JSON 塞给模型。 */
public final class CliObservationText {

    private static final int MAX_SUMMARY_LINES = 8;
    private static final int MAX_LINE_CHARS = 300;
    private static final int MAX_JSON_SUMMARY_CHARS = 1200;
    private static final int MAX_CAPTURE_ITEMS = 5;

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
        String header = (agent ? "Agent 浏览器执行完成" : "浏览器执行完成") + meta(fields);
        String next = fields.get("screenshot") instanceof Map<?, ?>
                ? "下一步：截图已登记到产物；如需更多页面，继续调用浏览器工具。"
                : "下一步：如需继续浏览，可再次调用浏览器工具；私有页需先连接并登录扩展。";
        return join(header, outputSection(fields), artifactSection(fields), factsSection(fields),
                captureSection(fields), screenshotErrorSection(fields), next);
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
            snippet.append(truncate(ToolObservationText.sanitizeForModel(line), MAX_LINE_CHARS));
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
