package com.flocier.domain.agent.runtime.event;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.agent.runtime.agent.tool.cli.CliObservationText;
import org.springframework.util.StringUtils;

import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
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
    private static final Pattern ANSI_ESCAPE = Pattern.compile("\\u001B\\[[0-9;?]*[ -/]*[@-~]");
    /** D271：模型/展示不需要的敏感或正文类参数键；只保留摘要与长度。 */
    private static final Pattern SENSITIVE_KEY = Pattern.compile(
            "(?i).*(?:password|passwd|secret|token|api[-_]?key|authorization|cookie|credential|content|body|data).*");
    private static final Pattern WINDOWS_PATH = Pattern.compile(
            "(?i)(?<![A-Za-z0-9])[A-Z]:[\\\\/][^\\s\"'<>|:]+");
    private static final Pattern POSIX_PATH = Pattern.compile(
            "(?<![A-Za-z0-9])/(?:tmp|home|usr|var|opt|root|etc|app|workspace|private|Users|mnt|srv|data)"
                    + "/[^\\s\"'<>:]*");
    private static final Pattern STACK_LINE = Pattern.compile(
            "^(?:Traceback\\b.*|\\s*File\\s+\".*|\\s*at\\s+[\\w$.<>]+\\(.*|Caused by:.*)$");
    private static final Pattern SHELL_COMMAND_ERROR = Pattern.compile(
            "(?i)^((?:bash|sh|zsh): (?:line \\d+: )?)(.+?)(: (?:command not found|no such file or directory"
                    + "|permission denied|not found))(.*)$");
    private static final Pattern OPENCLI_EXIT_PREFIX = Pattern.compile(
            "^OpenCLI 退出码(?:为)?\\s*-?\\d+\\s*[：:]\\s*");
    /** 材料工具目录（material-tool-catalog.json）当前注册的名字。 */
    private static final Set<String> MATERIAL_TOOLS = Set.of(
            "citation_extractor", "csv_processor", "data_aggregate", "data_clean", "data_merge",
            "data_transform", "data_validate", "excel_reader", "html_processor", "image_ocr",
            "markdown_processor", "pdf_reader", "pdf_structure", "sql_query", "text_processor", "word_reader");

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
        return result(toolName, status, success, structured, artifactDescriptors, null, null);
    }

    public static String result(String toolName, String status, boolean success, Object structured,
                                List<Map<String, Object>> artifactDescriptors,
                                String errorCode, String errorMessage) {
        Map<?, ?> data = structured instanceof Map<?, ?> map ? map : Map.of();
        int artifactCount = artifactDescriptors == null ? 0 : artifactDescriptors.size();
        if ("research_phase_closed".equals(errorCode)) {
            return "已跳过：研究阶段已收口";
        }
        if ("report_already_delivered".equals(errorCode)) {
            return "已跳过：报告已生成";
        }
        if ("external_substitution_blocked".equals(errorCode)) {
            return "已阻止：来源边界策略";
        }
        if (!success || isFailureStatus(status)) {
            // T-20/T-21：代码与 CLI/浏览器失败给出受控原因；其它工具维持 T-10c 的失败 null 语义。
            String codeFailure = codeSummary(toolName, data, false, status, artifactCount, errorCode, errorMessage);
            if (codeFailure != null) {
                return codeFailure;
            }
            if ("host_cli".equals(toolName)) {
                return cli(data, false, errorCode, errorMessage);
            }
            if ("browser".equals(toolName) || "agent_browser".equals(toolName)) {
                return cli(data, true, errorCode, errorMessage);
            }
            return null;
        }
        String artifactName = firstArtifactName(artifactDescriptors);
        String summary = switch (toolName == null ? "" : toolName) {
            case "workspace_read" -> workspaceRead(data);
            case "workspace_list" -> {
                Integer entries = listSize(data.get("entries"));
                yield entries == null ? "列出 " + path(data) : "列出 " + path(data) + "（" + entries + " 项）";
            }
            case "workspace_glob" -> {
                Integer files = listSize(data.get("files"));
                yield files == null ? "工作区查找完成" : "找到 " + files + " 个文件";
            }
            case "workspace_grep" -> grep(data);
            case "workspace_write" -> {
                String bytes = valueText(data.get("bytes"));
                yield bytes == null ? "写入 " + path(data) : "写入 " + path(data) + "（" + bytes + " 字节）";
            }
            case "workspace_edit" -> {
                String replacements = valueText(data.get("replacements"));
                yield replacements == null ? "编辑 " + path(data)
                        : "编辑 " + path(data) + "（" + replacements + " 处）";
            }
            case "workspace_register" -> "登记产物 " + path(data);
            case "code_execution", "code_interpreter", "bash" -> codeSummary(toolName, data, true, status, artifactCount);
            case "web_search" -> {
                Integer results = listSize(data.get("results"));
                yield results == null ? "网页搜索完成" : "找到 " + results + " 个来源";
            }
            case "web_fetch" -> webFetch(data);
            case "deep_search_tool" -> {
                String sources = valueText(data.get("sourceCount"));
                yield sources == null ? "研究完成" : "研究完成：" + sources + " 个来源";
            }
            case "artifact_read" -> artifactRead(data);
            case "artifact_save" -> artifactSave(data);
            case "report_tool" -> artifactName == null ? "生成报告" : "生成 " + artifactName;
            case "image_generation_tool" -> {
                String generated = valueText(data.get("generatedCount"));
                yield generated == null ? "生成图片" : "生成 " + generated + " 张图片";
            }
            case "document_generate", "docgen", "slides_generate", "excel_generator", "chart_generator",
                    "checklist_generate", "template_filler", "document_template", "theme_designer" ->
                    docGen(toolName, data, artifactName);
            case "canvas_publish" -> canvasPublish(data);
            case "get_html_canvas_guide" -> "已返回 HTML Canvas 指南";
            case "get_genui_guide" -> "已返回 GenUI 指南";
            case "list_ui_components" -> {
                Integer components = listSize(data.get("components"));
                yield components == null ? "列出 UI 组件" : "列出 " + components + " 个 UI 组件";
            }
            case "emit_ui_tree" -> emitUiTree(data);
            case "emit_ui_patch" -> {
                Integer patches = listSize(data.get("patches"));
                yield patches == null ? "更新交互画布" : "更新交互画布 · " + patches + " 处";
            }
            case "skill_view" -> skillView(data);
            case "skills_search" -> {
                String total = valueText(data.get("total"));
                Integer items = listSize(data.get("items"));
                String count = total != null ? total : (items == null ? null : String.valueOf(items));
                yield count == null ? "查找技能完成" : "找到 " + count + " 个技能";
            }
            case "session_search" -> sessionSearch(data);
            case "host_cli" -> cli(data, false);
            case "browser", "agent_browser" -> cli(data, true);
            case "rag_retrieval_tool" -> rag(data);
            default -> {
                if (toolName != null && toolName.startsWith("mcp")) {
                    yield isMcpStructured(data) ? mcpSummary(data) : "MCP 工具完成";
                }
                if (toolName != null && MATERIAL_TOOLS.contains(toolName)) {
                    yield material(toolName, data, artifactName, artifactCount);
                }
                if (isMcpStructured(data)) {
                    yield mcpSummary(data);
                }
                yield null;
            }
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
            case "bash" -> commandArguments(map.get("command"));
            case "report_tool" -> "生成报告";
            case "deep_search_tool" -> map.get("query") == null ? "执行深度调研" : "调研：" + map.get("query");
            case "web_fetch" -> fetchArguments(map.get("url"));
            case "web_search" -> map.get("query") == null ? "网页搜索" : "搜索：" + map.get("query");
            default -> null;
        };
    }

    /** D271：命令正文可能含密钥/令牌，只保留长度摘要。 */
    private static String commandArguments(Object command) {
        String text = command == null ? null : String.valueOf(command);
        if (!StringUtils.hasText(text)) {
            return "执行 shell 命令";
        }
        return "执行 shell 命令（" + text.length() + " 字符）";
    }

    /** D271：远程 URL 只显示主机，不暴露 userinfo、路径与 query token。 */
    private static String fetchArguments(Object url) {
        String host = host(url);
        return host == null ? "抓取网页" : "抓取 " + host;
    }

    private static String compact(Object arguments) {
        if (arguments instanceof Map<?, ?> map) {
            StringBuilder text = new StringBuilder();
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                if (entry.getKey() == null) continue;
                if (text.length() > 0) text.append(", ");
                text.append(entry.getKey()).append('=').append(scalar(String.valueOf(entry.getKey()), entry.getValue()));
            }
            return text.toString();
        }
        return scalar(null, arguments);
    }

    private static String scalar(String key, Object value) {
        if (value == null) return "";
        if (key != null && SENSITIVE_KEY.matcher(key).matches()) return "[已脱敏]";
        String text = value instanceof CharSequence || value instanceof Number || value instanceof Boolean
                ? String.valueOf(value) : JSON.toJSONString(value);
        String stripped = text.strip();
        if (stripped.length() <= 24) return stripped;
        return stripped.substring(0, 12) + "…（" + stripped.length() + " 字符）";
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
        Integer count = listSize(data.get("matches"));
        if (count == null) {
            return null;
        }
        if (count == 0) {
            return "未找到匹配";
        }
        Object first = ((List<?>) data.get("matches")).get(0);
        if (first instanceof Map<?, ?> match) {
            return "匹配 " + count + " 处：" + match.get("path") + ":" + match.get("line");
        }
        return "匹配 " + count + " 处";
    }

    private static String artifactRead(Map<?, ?> data) {
        String name = textOrNull(data.get("fileName"));
        String length = valueText(data.containsKey("returnedLength")
                ? data.get("returnedLength") : data.get("contentLength"));
        String head = name == null ? "读取产物" : "读取产物 " + name;
        return clean(length == null ? head : head + "（" + length + " 字符）");
    }

    private static String artifactSave(Map<?, ?> data) {
        String name = firstText(data, "name", "fileName");
        String size = textOrNull(data.get("fileSize"));
        String summary = name == null ? "保存产物" : "保存产物 " + name;
        return clean(size == null ? summary : summary + "（" + size + " 字节）");
    }

    private static String docGen(String toolName, Map<?, ?> data, String artifactName) {
        String noun = switch (toolName == null ? "" : toolName) {
            case "slides_generate" -> "演示文稿";
            case "excel_generator" -> "表格";
            case "chart_generator" -> "图表";
            case "checklist_generate" -> "检查清单";
            case "theme_designer" -> "主题";
            default -> "文档";
        };
        if (artifactName != null) {
            return clean("生成" + noun + " " + artifactName + docGenDetail(toolName, nestedResult(data)));
        }
        Map<?, ?> result = nestedResult(data);
        Object templates = result.get("templates");
        if (templates instanceof List<?> list) {
            return "列出 " + list.size() + " 个模板";
        }
        Object themes = result.get("themes");
        if (themes instanceof List<?> list) {
            return "列出 " + list.size() + " 个主题";
        }
        String name = firstText(result, "name", "templateName", "theme");
        if (name != null) {
            if ("document_template".equals(toolName)) {
                return clean("模板 " + name);
            }
            if ("theme_designer".equals(toolName)) {
                return clean("主题 " + name);
            }
            return clean("生成" + noun + " " + name);
        }
        return "生成" + noun;
    }

    private static String docGenDetail(String toolName, Map<?, ?> result) {
        if ("excel_generator".equals(toolName)) {
            Object sheets = result.get("sheet_names");
            int count = sheets instanceof List<?> list ? list.size() : number(result.get("stats"), "sheets");
            return count > 0 ? "（" + count + " 个工作表）" : "";
        }
        if ("slides_generate".equals(toolName)) {
            int count = number(result.get("stats"), "slides");
            return count > 0 ? "（" + count + " 页）" : "";
        }
        if ("template_filler".equals(toolName)) {
            int chars = number(result, "rendered_length");
            return chars > 0 ? "（" + chars + " 字符）" : "";
        }
        return "";
    }

    private static String canvasPublish(Map<?, ?> data) {
        String title = textOrNull(data.get("title"));
        return clean(title == null ? "发布画布" : "发布画布 " + title);
    }

    private static String emitUiTree(Map<?, ?> data) {
        Object tree = data.get("tree");
        String kind = tree instanceof Map<?, ?> map ? textOrNull(map.get("kind")) : null;
        StringBuilder summary = new StringBuilder("发布交互画布");
        if (kind != null) summary.append(" · ").append(kind);
        if (Boolean.TRUE.equals(data.get("salvaged"))) summary.append(" · 已修复结构");
        return clean(summary.toString());
    }

    private static String skillView(Map<?, ?> data) {
        String name = textOrNull(data.get("name"));
        String file = textOrNull(data.get("file"));
        if (file != null) {
            String content = text(data.get("content"));
            return clean("查看技能文件 " + file + (content == null ? "" : "（" + content.length() + " 字符）"));
        }
        int scripts = size(data.get("availableScripts"));
        int linked = size(data.get("linkedFiles"));
        String detail = scripts > 0 ? "（" + scripts + " 个脚本）" : linked > 0 ? "（" + linked + " 个关联文件）" : "";
        return clean(name == null ? "加载技能" : "加载技能 " + name + detail);
    }

    private static String sessionSearch(Map<?, ?> data) {
        int count = number(data, "count");
        if (count <= 0) count = size(data.get("results"));
        if (count <= 0) count = size(data.get("messages"));
        if (count <= 0) count = number(data, "message_count");
        if (count <= 0) {
            return null;
        }
        String mode = textOrNull(data.get("mode"));
        return switch (mode == null ? "" : mode) {
            case "browse" -> "找到 " + count + " 个历史会话";
            case "read", "scroll" -> "读取 " + count + " 条历史消息";
            default -> "找到 " + count + " 条历史消息";
        };
    }

    private static String cli(Map<?, ?> data, boolean browser) {
        return cli(data, browser, null, null);
    }

    private static String cli(Map<?, ?> data, boolean browser, String errorCode, String errorMessage) {
        boolean ok = Boolean.TRUE.equals(data.get("ok"));
        String tool = textOrNull(data.get("tool"));
        String head;
        if (browser) {
            head = ok ? "浏览器操作完成" : "浏览器操作失败";
        } else {
            head = tool == null ? (ok ? "CLI 执行完成" : "CLI 执行失败")
                    : "运行 " + tool + (ok ? " 完成" : " 失败");
        }
        String exit = textOrNull(data.get("exit_code"));
        if (exit != null) head += " · 退出码 " + exit;
        if (ok) {
            String stdout = text(data.get("stdout"));
            int chars = stdout != null ? stdout.length() : number(data, "stdout_chars");
            if (chars > 0) head += " · 输出 " + chars + " 字符";
        } else {
            String error;
            if (browser) {
                // 浏览器失败优先取 stdout JSON 错误信封真实原因（code — message），
                // 再回退 stderr 末行、errorMessage 原因，最后才回退 errorCode。
                error = browserError(data, errorMessage);
                if (error == null) error = safeErrorDetail(errorCode);
            } else {
                error = lastCodeLine(text(data.get("stderr")), true);
                if (error == null) error = safeErrorDetail(errorCode);
                if (error == null) error = safeErrorDetail(errorMessage);
            }
            if (error != null && !error.isBlank()) {
                head += " · " + error;
            } else if (Boolean.TRUE.equals(data.get("timed_out"))) {
                head += " · 执行超时";
            }
        }
        if (data.get("screenshot") instanceof Map<?, ?>) head += " · 已截图";
        int artifacts = size(data.get("artifacts"));
        if (artifacts > 0) head += " · 生成 " + artifacts + " 个文件";
        return clean(head);
    }

    private static String safeErrorDetail(String value) {
        String line = lastCodeLine(value, true);
        if (line == null || line.toLowerCase(Locale.ROOT).contains("exception")) {
            return null;
        }
        return line;
    }

    /** browser/agent_browser 失败原因链：stdout 信封 → stderr 末行 → errorMessage（脱敏）。 */
    private static String browserError(Map<?, ?> data, String errorMessage) {
        CliObservationText.OpenCliErrorEnvelope envelope =
                CliObservationText.parseOpenCliError(text(data.get("stdout")));
        if (envelope != null) {
            if (envelope.code() != null && envelope.message() != null) {
                return envelope.code() + " — " + envelope.message();
            }
            return envelope.summary();
        }
        String stderr = CliObservationText.stderrErrorSummary(text(data.get("stderr")), null);
        if (stderr != null) {
            return stderr;
        }
        String message = text(errorMessage);
        if (message == null || message.isBlank()) {
            return null;
        }
        String stripped = OPENCLI_EXIT_PREFIX.matcher(message.strip()).replaceFirst("");
        if (stripped.isBlank() || stripped.startsWith("OpenCLI 退出码")) {
            return null;
        }
        return CliObservationText.sanitizeErrorText(stripped, null);
    }

    private static String rag(Map<?, ?> data) {
        int hits = number(data, "finalHitCount");
        if (hits <= 0) hits = size(data.get("documents"));
        return hits > 0 ? "知识库命中 " + hits + " 条资料" : "知识库未命中资料";
    }

    /**
     * 材料工具（MaterialTool）的 Python structuredOutput 形如 {@code {"result": {...}}}。
     * 只从显式字段取摘要；字段不足时返回 null，由前端回退 argumentsSummary。
     */
    private static String material(String toolName, Map<?, ?> data, String artifactName, int artifactCount) {
        Map<?, ?> result = nestedResult(data);
        if (artifactName != null) {
            return clean("生成 " + artifactName + (artifactCount > 1 ? " 等 " + artifactCount + " 个文件" : ""));
        }
        if ("citation_extractor".equals(toolName)) {
            int citations = number(result, "count");
            if (citations > 0) return "提取 " + citations + " 条引用";
        }
        List<String> metrics = new ArrayList<>();
        int pages = firstNumber(result, "page_count", "total_pages", "pageCount", "pages");
        if (pages > 0) metrics.add("读取 " + pages + " 页");
        int rows = firstNumber(result, "row_count", "rows_after", "rows_before", "total_rows", "total");
        if (rows > 0) metrics.add("处理 " + rows + " 行");
        int chars = firstNumber(result, "char_count", "text_length", "content_length", "output_length");
        if (chars > 0) metrics.add("处理 " + chars + " 字符");
        int paragraphs = number(result, "paragraph_count");
        if (paragraphs > 0) metrics.add("读取 " + paragraphs + " 段");
        if (!metrics.isEmpty()) return clean(String.join(" · ", metrics));
        int images = number(result, "image_count");
        if (images > 0) return "识别 " + images + " 张图片";
        int tables = size(result.get("tables"));
        if (tables > 0) return "解析 " + tables + " 个表格";
        int sections = size(result.get("sections"));
        if (sections > 0) return "解析 " + sections + " 个章节";
        int items = size(result.get("items"));
        if (items > 0) return "解析 " + items + " 项内容";
        int count = number(result, "count");
        if (count > 0) return "处理 " + count + " 项";
        String operation = textOrNull(result.get("operation"));
        String file = firstText(result, "file_name", "fileName", "file", "path");
        if (file != null) {
            String name = fileName(file);
            return clean(operation == null ? "处理 " + name : "处理 " + name + "（" + operation + "）");
        }
        if (operation != null) return "处理完成（" + operation + "）";
        if (Boolean.TRUE.equals(result.get("truncated"))) return "结果已截断";
        return null;
    }

    private static boolean isMcpStructured(Map<?, ?> data) {
        return data.containsKey("contents") && data.containsKey("artifactIds");
    }

    private static String mcpSummary(Map<?, ?> data) {
        int contents = size(data.get("contents"));
        int artifacts = size(data.get("artifactIds"));
        StringBuilder summary = new StringBuilder("MCP 工具完成");
        if (contents > 0) summary.append(" · ").append(contents).append(" 项内容");
        if (artifacts > 0) summary.append(" · ").append(artifacts).append(" 个产物");
        return summary.toString();
    }

    private static Map<?, ?> nestedResult(Map<?, ?> data) {
        Object nested = data.get("result");
        return nested instanceof Map<?, ?> map ? map : data;
    }

    private static String firstText(Map<?, ?> data, String... keys) {
        for (String key : keys) {
            String value = textOrNull(data.get(key));
            if (value != null) return value;
        }
        return null;
    }

    private static String textOrNull(Object value) {
        if (value == null) return null;
        String text = String.valueOf(value).strip();
        return text.isEmpty() ? null : text;
    }

    private static String fileName(String value) {
        int slash = Math.max(value.lastIndexOf('/'), value.lastIndexOf('\\'));
        return slash >= 0 ? value.substring(slash + 1) : value;
    }

    private static int number(Map<?, ?> data, String key) {
        return data == null ? 0 : number(data.get(key));
    }

    private static int number(Object value, String key) {
        return value instanceof Map<?, ?> map ? number(map, key) : 0;
    }

    private static int number(Object value) {
        if (value instanceof Number number) return number.intValue();
        if (value instanceof CharSequence chars) {
            try {
                return Integer.parseInt(chars.toString().strip());
            } catch (NumberFormatException ignored) {
                return 0;
            }
        }
        return 0;
    }

    private static int firstNumber(Map<?, ?> data, String... keys) {
        for (String key : keys) {
            int value = number(data, key);
            if (value > 0) return value;
        }
        return 0;
    }

    /**
     * T-20：代码工具的受控结果摘要。
     *
     * <p>成功：执行完成 + 退出码 + stdout 首个非空行；无 stdout 时用无输出/生成文件数。
     * 失败：退出码或受控错误摘要；跳过堆栈帧，脱敏本地路径，不读取 observation。</p>
     */
    private static String codeSummary(String toolName, Map<?, ?> data, boolean success, String status,
                                      int artifactCount) {
        return codeSummary(toolName, data, success, status, artifactCount, null, null);
    }

    private static String codeSummary(String toolName, Map<?, ?> data, boolean success, String status,
                                      int artifactCount, String errorCode, String errorMessage) {
        if (!isCodeTool(toolName)) {
            return null;
        }
        if (status != null && status.toLowerCase(Locale.ROOT).contains("cancel")) {
            return clean("执行已取消" + artifactSuffix(artifactCount));
        }
        String head = success ? "执行完成" : "执行失败";
        String exit = exitCodeText(toolName, data, success);
        if (exit != null) {
            head += " · " + exit;
        }
        String detail;
        if (success) {
            detail = firstCodeLine(text(data.get("stdout")), true);
        } else {
            detail = lastCodeLine(text(data.get("stderr")), true);
            if (detail == null) {
                detail = lastCodeLine(text(data.get("error")), true);
            }
            if (detail == null) {
                detail = singleLine(data.get("errorCode"));
            }
            if (detail == null) {
                detail = safeErrorDetail(errorCode);
            }
            if (detail == null) {
                detail = safeErrorDetail(errorMessage);
            }
            if (detail == null && Boolean.TRUE.equals(data.get("timedOut"))) {
                detail = "执行超时";
            }
        }
        if (detail != null) {
            return clean(head + " · " + detail);
        }
        if (success) {
            if (artifactCount > 0) {
                return clean(head + " · 生成 " + artifactCount + " 个文件");
            }
            return clean(head + " · 无输出");
        }
        return clean(head);
    }

    private static boolean isCodeTool(String toolName) {
        return "code_execution".equals(toolName) || "code_interpreter".equals(toolName) || "bash".equals(toolName);
    }

    private static String artifactSuffix(int artifactCount) {
        return artifactCount > 0 ? " · 生成 " + artifactCount + " 个文件" : "";
    }

    private static String exitCodeText(String toolName, Map<?, ?> data, boolean success) {
        Object exitCode = data.get("exitCode");
        if (exitCode instanceof Number number) {
            return "退出码 " + number.intValue();
        }
        if (exitCode instanceof CharSequence chars && chars.toString().strip().matches("-?\\d+")) {
            return "退出码 " + chars.toString().strip();
        }
        if ("code_interpreter".equals(toolName)) {
            int steps = number(data, "stepCount");
            return steps > 0 ? steps + " 步" : null;
        }
        // code_execution 的 structuredOutput 无 exitCode 字段；成功即等价于退出码 0。
        return success ? "退出码 0" : null;
    }

    private static String text(Object value) {
        return value instanceof CharSequence chars ? chars.toString() : null;
    }

    private static String singleLine(Object value) {
        return value == null ? null : sanitizeCodeLine(String.valueOf(value));
    }

    private static String firstCodeLine(String text, boolean skipStack) {
        if (!StringUtils.hasText(text)) {
            return null;
        }
        for (String raw : text.split("\\R")) {
            String line = raw.strip();
            if (line.isEmpty() || (skipStack && STACK_LINE.matcher(line).matches())) {
                continue;
            }
            return sanitizeCodeLine(line);
        }
        return null;
    }

    private static String lastCodeLine(String text, boolean skipStack) {
        if (!StringUtils.hasText(text)) {
            return null;
        }
        String[] lines = text.split("\\R");
        for (int i = lines.length - 1; i >= 0; i--) {
            String line = lines[i].strip();
            if (line.isEmpty() || (skipStack && STACK_LINE.matcher(line).matches())) {
                continue;
            }
            return sanitizeCodeLine(line);
        }
        return null;
    }

    private static String sanitizeCodeLine(String line) {
        String sanitized = ANSI_ESCAPE.matcher(line).replaceAll("");
        sanitized = WINDOWS_PATH.matcher(sanitized).replaceAll("[内部路径]");
        sanitized = POSIX_PATH.matcher(sanitized).replaceAll("[内部路径]");
        sanitized = SHELL_COMMAND_ERROR.matcher(sanitized).replaceAll("$1[命令]$3$4");
        return sanitized.strip();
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

    /** D270：字段缺失（非列表）与真实空列表区分，缺失返回 null 不伪造 0。 */
    private static Integer listSize(Object value) {
        return value instanceof List<?> list ? list.size() : null;
    }

    private static String valueText(Object value) {
        if (value == null) return null;
        String text = String.valueOf(value).strip();
        return text.isEmpty() ? null : text;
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
