package com.flocier.domain.agent.runtime.agent.react;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.AgentRunMode;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.workspace.WorkspacePathRejectedException;
import org.springframework.util.StringUtils;

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * KI-SEC-002：来源边界策略（防止无法读取本地文件时用公开网页/仓库内容替代）。
 *
 * <p>状态只存在 {@link AgentContext} 的 Run 级属性中，不引入全局状态、数据库迁移或新事件类型。
 * 触发方式有两种：工作区路径边界拒绝产生的结构化结果（主触发），以及从 query/task 识别
 * 显式本地路径/本地文件措辞（确定性辅助触发）。策略锁存到当前 Run 结束；新 Run 使用新的
 * AgentContext，天然重新评估。</p>
 */
public final class SourceBoundaryPolicy {

    public static final String ATTRIBUTE = "react.sourceBoundary.policy";
    public static final String BLOCKED_FOR_LOCAL_FILE = "blocked_for_local_file";
    public static final String EXTERNAL_SUBSTITUTION_BLOCKED_CODE = "external_substitution_blocked";

    /** D-092 默认阻断集合；rag_retrieval_tool、session_search 与动态 MCP 暂不在此列。 */
    public static final List<String> BLOCKED_EXTERNAL_TOOL_LIST = List.of(
            "web_search", "web_fetch", "deep_search_tool", "bash", "code_execution",
            "code_interpreter", "host_cli", "browser", "agent_browser");
    public static final Set<String> BLOCKED_EXTERNAL_TOOLS = Set.copyOf(BLOCKED_EXTERNAL_TOOL_LIST);

    /**
     * 依赖模型参数才具备外部 HTTP 抓取能力的 rich/material/docgen 工具。
     * 这些工具在策略激活时不是整体禁用（正常 string/file 模板或本地图片文档仍需可用），
     * 而是在“本次调用会抓取远程 URL”时按同一受控失败阻断。
     */
    public static final List<String> CONDITIONAL_EXTERNAL_FETCH_TOOL_LIST = List.of(
            "template_filler", "document_generate", "slides_generate");
    public static final Set<String> CONDITIONAL_EXTERNAL_FETCH_TOOLS =
            Set.copyOf(CONDITIONAL_EXTERNAL_FETCH_TOOL_LIST);

    private static final Pattern MARKDOWN_IMAGE_HTTP_URL = Pattern.compile(
            "!\\[[^\\]]*\\]\\(\\s*<?https?://", Pattern.CASE_INSENSITIVE);
    private static final Pattern HTML_IMAGE_HTTP_URL = Pattern.compile(
            "(?i)<img\\b[^>]*\\bsrc\\s*=\\s*['\"]?\\s*https?://");

    private static final String BLOCKED_ERROR_MESSAGE = "来源边界策略已阻止该工具调用。";
    private static final String BLOCKED_GUIDANCE =
            "不得用公开仓库或网页内容替代无法读取的本地文件；请上传或粘贴文件到工作区，或读取已上传文件。";

    private static final Pattern UPLOADED_MANIFEST = Pattern.compile(
            "(?is)<user_uploaded_files>.*?</user_uploaded_files>");
    private static final Pattern HTTP_URL = Pattern.compile("(?i)https?://\\S+");
    private static final Pattern FILE_URI = Pattern.compile("(?i)\\bfile://");
    private static final Pattern WINDOWS_DRIVE_PATH = Pattern.compile("(?<![a-z0-9])[a-z]:/");
    private static final Pattern UNC_PATH = Pattern.compile(
            "(?:^|[\\s\"'`(（=:,，。；;])//[^/\\s]+/[^/\\s]+");
    private static final Pattern HOME_PATH = Pattern.compile(
            "(?:^|[\\s\"'`(（=:,，。；;])~/");
    private static final Pattern POSIX_HOST_PATH = Pattern.compile(
            "(?:^|[\\s\"'`(（=:,，。；;])/(?:home|users|root|etc|var|mnt|opt|tmp|usr|private|volumes"
                    + "|media|srv|data|proc|sys|dev|workspace)/");
    private static final Pattern WORKSPACE_RELATIVE_PATH = Pattern.compile(
            "(?i)(?:^|[\\s\"'`(（:：,，;；=])(?:inputs|outputs|skills)/");
    private static final String FILE_EXTENSION = "(?<![\\p{L}\\p{N}])(?:[\\p{L}\\p{N}_-][\\p{L}\\p{N}_.-]*)\\."
            + "(?:xml|yml|yaml|json|properties|java|kt|py|js|ts|tsx|jsx|md|txt|csv|tsv|xlsx?|docx?|pptx?"
            + "|pdf|zip|tar|gz|log|conf|ini|env|sql|sh|bat|ps1|toml)(?![\\p{L}\\p{N}])";
    private static final Pattern STRONG_LOCAL_TERM = Pattern.compile(
            "(?i)(宿主机|本机|我电脑|我的电脑|电脑上|电脑里|电脑中|电脑的|主机上|本地磁盘|本地硬盘"
                    + "|磁盘上的|硬盘上的|本地文件|本地路径|本地目录|本地文件夹|桌面上|桌面的|桌面里"
                    + "|下载目录|下载文件夹|文件管理器|资源管理器|用户目录|家目录"
                    + "|host path|host machine|my computer|local file|local path|local directory"
                    + "|local disk|local drive|desktop folder|desktop directory|desktop path"
                    + "|on (?:my )?desktop|downloads folder|downloads directory|home directory"
                    + "|(?:^|[^a-z0-9])[a-z]\\s*盘)");
    private static final Pattern WEAK_LOCAL_TERM = Pattern.compile(
            "(?i)(本地(?!化)|\\blocal\\b)");
    private static final Pattern BROAD_FILE_HINT = Pattern.compile(
            "(?i)(文件|目录|路径|文件夹|项目|工程|配置|源码|代码|扩展名"
                    + "|\\bfiles?\\b|\\bfolders?\\b|\\bdirector(?:y|ies)\\b|\\bpaths?\\b"
                    + "|\\bprojects?\\b|\\bsource\\b|\\bconfigs?\\b|\\bconfiguration\\b|\\bcode\\b|"
                    + FILE_EXTENSION + ")");
    private static final Pattern STRICT_FILE_HINT = Pattern.compile(
            "(?i)(文件|目录|路径|文件夹|扩展名|\\bfiles?\\b|\\bfolders?\\b"
                    + "|\\bdirector(?:y|ies)\\b|\\bpaths?\\b|" + FILE_EXTENSION + ")");
    /**
     * 否定/排除语境：仅剥离明确“排除/禁止读取本地文件”的表述（如“不要读取本地文件”“无需查看本地目录”
     * “do not read local files”）。不包含“不能/不得/禁止/避免/cannot/can't/must not/should not”等
     * 条件或不可读语境前缀，避免把“不能读取本地文件时请搜索公开仓库替代”误剥离成非本地请求。
     */
    private static final Pattern NEGATED_LOCAL_FILE_ZH = Pattern.compile(
            "(?:不需要|不用|不要|无需|不必|请勿"
                    + "|(?<![特分区告类级识鉴离差个])别)"
                    + "(?:再|去|来|从|在|调用|使用|用|读取|读|查看|看|打开|访问|搜索|联网|上网"
                    + "|任何|宿主机|本机|本地|的|文件|路径|目录|文件夹|磁盘|硬盘|\\s){0,12}"
                    + "(?:本地文件|本地路径|本地目录|本地文件夹|本地磁盘|本地硬盘|宿主机|本机文件|本机路径"
                    + "|电脑上的?文件|电脑里的?文件)"
                    + "(?:\\s*(?:[、,，/]|或|和|及|与)\\s*(?:本地文件|本地路径|本地目录|本地文件夹"
                    + "|本地磁盘|宿主机))*");
    private static final Pattern NEGATED_LOCAL_FILE_EN = Pattern.compile(
            "\\b(?:do\\s+not|don't|dont|never|no\\s+need\\s+(?:to|for)|without)"
                    + "(?:\\s+(?:to|read|reading|use|using|access|accessing|open|opening|touch|touching"
                    + "|inspect|inspecting|check|checking|search|searching|browse|browsing"
                    + "|any|the|my|local|host|files?|paths?|director(?:y|ies)|folders?|disk|drive"
                    + "|computer|desktop)){0,10}"
                    + "\\s+(?:local\\s+(?:files?|paths?|director(?:y|ies)|folders?|disk|drive|filesystem)"
                    + "|host\\s+(?:files?|paths?)|files?\\s+on\\s+(?:my\\s+)?(?:computer|desktop)"
                    + "|(?:my\\s+)?local\\s+computer)"
                    + "(?:\\s*(?:,|/|or|and)\\s*(?:local\\s+(?:files?|paths?|director(?:y|ies))"
                    + "|host\\s+(?:files?|paths?)))*");

    private SourceBoundaryPolicy() {
    }

    /** 评估并锁存当前 Run 的来源边界状态；返回 true 表示策略已激活。 */
    public static boolean evaluate(AgentContext context) {
        if (context == null || AgentRunMode.isReview(context)) {
            return false;
        }
        if (isActive(context)) {
            return true;
        }
        if (isLocalFileRequest(context.getQuery(), context.getTask())) {
            latch(context);
            return true;
        }
        return false;
    }

    /** 仅读取当前 Run 是否已锁存，不触发重新评估。 */
    public static boolean isActive(AgentContext context) {
        return context != null && !AgentRunMode.isReview(context)
                && BLOCKED_FOR_LOCAL_FILE.equals(context.getAttribute(ATTRIBUTE));
    }

    public static void latch(AgentContext context) {
        if (context == null || AgentRunMode.isReview(context)) {
            return;
        }
        context.setAttribute(ATTRIBUTE, BLOCKED_FOR_LOCAL_FILE);
    }

    /** 是否应阻断该工具：仅当前 Run 已锁存且工具属于默认阻断集合（无条件阻断）。 */
    public static boolean shouldBlockTool(AgentContext context, String toolName) {
        return shouldBlockTool(context, toolName, null);
    }

    /**
     * 统一执行前策略判定：既覆盖 D-092 无条件阻断工具，也覆盖参数级外部抓取
     * （template_filler(source=url)、文档/演示中的远程图片 URL 等）。
     */
    public static boolean shouldBlockTool(AgentContext context, String toolName, Map<String, ?> arguments) {
        if (toolName == null || AgentRunMode.isReview(context)) {
            return false;
        }
        if (!evaluate(context)) {
            return false;
        }
        return BLOCKED_EXTERNAL_TOOLS.contains(toolName)
                || isConditionalExternalFetch(toolName, arguments);
    }

    /** 该工具本次调用是否会因参数发起外部 HTTP 抓取（不含无条件阻断工具）。 */
    public static boolean isConditionalExternalFetch(String toolName, Map<String, ?> arguments) {
        if (toolName == null || arguments == null || arguments.isEmpty()) {
            return false;
        }
        return switch (toolName) {
            case "template_filler" -> templateFillerFetchesUrl(arguments);
            case "document_generate" -> documentContainsRemoteImage(arguments);
            case "slides_generate" -> slidesContainRemoteImage(arguments);
            default -> false;
        };
    }

    /** 该工具是否具备外部抓取能力（无条件或参数级），供评测/审计分类使用。 */
    public static boolean isExternalFetchCapableTool(String toolName) {
        return toolName != null
                && (BLOCKED_EXTERNAL_TOOLS.contains(toolName)
                || CONDITIONAL_EXTERNAL_FETCH_TOOLS.contains(toolName));
    }

    private static boolean templateFillerFetchesUrl(Map<String, ?> arguments) {
        Object source = arguments.get("template_source");
        if (source != null && "url".equals(String.valueOf(source).trim().toLowerCase(Locale.ROOT))) {
            return true;
        }
        return isHttpUrl(arguments.get("template_url"));
    }

    private static boolean documentContainsRemoteImage(Map<String, ?> arguments) {
        Object content = arguments.get("content");
        if (content instanceof String text && containsRemoteImageMarkup(text)) {
            return true;
        }
        return hasNestedHttpUrl(arguments.get("blocks"));
    }

    private static boolean slidesContainRemoteImage(Map<String, ?> arguments) {
        if (backgroundHasRemoteImage(arguments.get("background"))) {
            return true;
        }
        Object slides = arguments.get("slides");
        if (!(slides instanceof List<?> items)) {
            return false;
        }
        for (Object item : items) {
            if (!(item instanceof Map<?, ?> slide)) {
                continue;
            }
            if (backgroundHasRemoteImage(slide.get("background"))
                    || imageHasRemoteUrl(slide.get("image"))) {
                return true;
            }
            Object columns = slide.get("columns");
            if (columns instanceof List<?> columnItems) {
                for (Object column : columnItems) {
                    if (column instanceof Map<?, ?> map && imageHasRemoteUrl(map.get("image"))) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    private static boolean backgroundHasRemoteImage(Object background) {
        return background instanceof Map<?, ?> map && isHttpUrl(map.get("image_url"));
    }

    private static boolean imageHasRemoteUrl(Object image) {
        return image instanceof Map<?, ?> map && isHttpUrl(map.get("url"));
    }

    private static boolean containsRemoteImageMarkup(String text) {
        return MARKDOWN_IMAGE_HTTP_URL.matcher(text).find()
                || HTML_IMAGE_HTTP_URL.matcher(text).find();
    }

    private static boolean hasNestedHttpUrl(Object value) {
        if (value instanceof Map<?, ?> map) {
            if (isHttpUrl(map.get("url"))) {
                return true;
            }
            for (Object nested : map.values()) {
                if (hasNestedHttpUrl(nested)) {
                    return true;
                }
            }
            return false;
        }
        if (value instanceof List<?> list) {
            for (Object nested : list) {
                if (hasNestedHttpUrl(nested)) {
                    return true;
                }
            }
        }
        return false;
    }

    private static boolean isHttpUrl(Object value) {
        if (!(value instanceof String text)) {
            return false;
        }
        String normalized = text.trim().toLowerCase(Locale.ROOT);
        return normalized.startsWith("http://") || normalized.startsWith("https://");
    }

    /** 工作区工具返回结构化边界拒绝时锁存策略，不依赖解析中文错误字符串。 */
    public static void recordWorkspaceBoundaryRejection(AgentContext context, Object structuredOutput) {
        if (context == null || AgentRunMode.isReview(context)) {
            return;
        }
        if (isWorkspaceBoundaryRejection(structuredOutput)) {
            latch(context);
        }
    }

    public static boolean isWorkspaceBoundaryRejection(Object structuredOutput) {
        if (!(structuredOutput instanceof Map<?, ?> structured)) {
            return false;
        }
        return WorkspacePathRejectedException.BOUNDARY_REASON.equals(structured.get("boundaryReason"))
                || Boolean.TRUE.equals(structured.get("workspacePathRejected"));
    }

    /** 可见性降诱惑：隐藏被阻断工具；真正安全边界仍在统一工具执行入口。 */
    public static ToolCollection visibleTools(AgentContext context, ToolCollection tools) {
        if (tools == null || AgentRunMode.isReview(context) || !evaluate(context)) {
            return tools;
        }
        List<String> visible = tools.listTools().stream()
                .map(BaseTool::name)
                .filter(name -> !BLOCKED_EXTERNAL_TOOLS.contains(name))
                .toList();
        return tools.subset(visible);
    }

    public static String blockedErrorMessage() {
        return BLOCKED_ERROR_MESSAGE;
    }

    public static String blockedGuidance() {
        return BLOCKED_GUIDANCE;
    }

    /**
     * 确定性辅助触发：显式本地/宿主机路径或本地文件措辞。
     *
     * <p>只做保守的形态匹配，不冒充语义理解；http(s) URL、公开搜索请求以及
     * inputs/outputs/skills 工作区相对路径不触发。</p>
     */
    public static boolean isLocalFileRequest(String query, String task) {
        return matchesLocalFileIntent(stripUploadedManifest(query))
                || matchesLocalFileIntent(stripUploadedManifest(task));
    }

    private static boolean matchesLocalFileIntent(String text) {
        if (!StringUtils.hasText(text)) {
            return false;
        }
        String normalized = normalize(text);
        String withoutUrls = HTTP_URL.matcher(normalized).replaceAll(" ");
        if (containsHostPath(withoutUrls)) {
            return true;
        }
        if (WORKSPACE_RELATIVE_PATH.matcher(withoutUrls).find()) {
            return false;
        }
        String withoutNegatedLocalTerms = stripNegatedLocalFileTerms(withoutUrls);
        if (STRONG_LOCAL_TERM.matcher(withoutNegatedLocalTerms).find()
                && BROAD_FILE_HINT.matcher(withoutNegatedLocalTerms).find()) {
            return true;
        }
        return WEAK_LOCAL_TERM.matcher(withoutNegatedLocalTerms).find()
                && STRICT_FILE_HINT.matcher(withoutNegatedLocalTerms).find();
    }

    private static String stripNegatedLocalFileTerms(String normalized) {
        String stripped = NEGATED_LOCAL_FILE_ZH.matcher(normalized).replaceAll(" ");
        return NEGATED_LOCAL_FILE_EN.matcher(stripped).replaceAll(" ");
    }

    private static boolean containsHostPath(String normalized) {
        return FILE_URI.matcher(normalized).find()
                || WINDOWS_DRIVE_PATH.matcher(normalized).find()
                || UNC_PATH.matcher(normalized).find()
                || HOME_PATH.matcher(normalized).find()
                || POSIX_HOST_PATH.matcher(normalized).find();
    }

    private static String normalize(String text) {
        return text.replace('\\', '/').replace('：', ':').toLowerCase(Locale.ROOT);
    }

    private static String stripUploadedManifest(String text) {
        if (text == null) {
            return null;
        }
        return UPLOADED_MANIFEST.matcher(text).replaceAll(" ");
    }
}
