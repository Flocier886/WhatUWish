package com.flocier.domain.agent.runtime.agent.react;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import org.springframework.util.StringUtils;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * T-20261207-16：研究型任务的“研究 → 交付”阶段门。
 *
 * <p>只解决编排收口，不改 DeepSearch 研究链、report_tool 协议、事件 schema 或账本。
 * 当用户要求正式交付且研究材料已收口/研究预算耗尽时，服务端进入交付阶段：
 * 隐藏并阻断研究类工具，要求先调用 report_tool，再允许终答。</p>
 */
public final class ResearchDeliveryGate {

    public static final String PHASE_ATTRIBUTE = "react.delivery.phase";
    public static final String PHASE_DELIVERY = "DELIVERY_REQUIRED";
    public static final String NUDGE_ATTRIBUTE = "react.delivery.reportNudges";
    public static final String DIRECTIVE_ATTRIBUTE = "react.delivery.directiveAdded";
    public static final String REPORT_READY_DIRECTIVE_ATTRIBUTE = "react.delivery.reportReadyDirectiveAdded";
    public static final String STARTED_AT_ATTRIBUTE = "react.runStartedAtMillis";
    public static final String RESEARCH_PHASE_CLOSED_CODE = "research_phase_closed";
    public static final String REPORT_ALREADY_DELIVERED_CODE = "report_already_delivered";

    /** 计入研究工具调用预算的研究检索/资料工具。 */
    static final Set<String> RESEARCH_BUDGET_TOOLS = Set.of(
            "web_search", "web_fetch", "deep_search_tool", "pdf_reader", "rag_retrieval_tool");

    /**
     * 代码执行类工具：交付阶段仍隐藏/阻断以收口研究，但不计入研究预算，
     * 避免数据分析型任务因大量 bash/code_execution 调用被提前收口。
     */
    static final Set<String> CODE_EXECUTION_TOOLS = Set.of(
            "bash", "code_execution", "code_interpreter");

    /** 阶段门激活后不再允许执行的研究类工具（检索类 + 代码执行类）。 */
    static final Set<String> RESEARCH_TOOLS = Set.of(
            "web_search", "web_fetch", "deep_search_tool", "bash", "code_execution",
            "code_interpreter", "pdf_reader", "rag_retrieval_tool");

    /**
     * 报告已生成后锁定重复生成与全文读取，避免模型反复搬运同一份材料。
     * 保留只读工作区工具与 skill_view，便于必要的轻量确认。
     */
    static final Set<String> POST_REPORT_LOCKED = Set.of(
            "report_tool", "workspace_write", "workspace_edit", "workspace_register");

    /** 交付意图：明确交付动词 + 交付物；阅读/解释/否定语境不触发。 */
    private static final Pattern DELIVERY_VERB_NOUN = Pattern.compile(
            "(?i)(生成|写|做|制作|整理成|整理为|输出|创建|导出|保存|下载|发|交付|给我"
                    + "|produce|generate|create|make|write|export|download|save|send|deliver)"
                    + "[^，,。；;！？!?\n]{0,60}"
                    + "(报告|文档|文件|附件|markdown|html|ppt|slides|演示|表格|图片|pdf"
                    + "|report|document|slides|file|attachment)");
    private static final Pattern NEGATIVE_DELIVERY = Pattern.compile(
            "(?i)(不要|不需要|不用|无需|不必|别|没有|并没有|从未|未曾|尚未|没|don't|do not|without)"
                    + "[^，,。；;！？!?\n]{0,30}"
                    + "(报告|文档|文件|附件|markdown|html|ppt|slides|演示|表格|图片|pdf"
                    + "|report|document|slides|file|attachment)");
    private static final Pattern READ_ONLY_LEAD = Pattern.compile(
            "(?i)^(请|帮我)?\s*(总结|解释|分析|概括|评价|说明|阅读|看一下|讲讲|如何|怎么|为什么"
                    + "|what|how|why|explain|summari[sz]e|analy[sz]e)");
    private static final Pattern DELIVERY_CONNECTOR = Pattern.compile(
            "(并|然后|再|同时|最后|之后|and then|then|also)");

    static final int MAX_REPORT_NUDGES = 1;

    private ResearchDeliveryGate() {
    }

    public static boolean hasDeliveryIntent(AgentContext context) {
        if (context == null) return false;
        String query = context.getQuery();
        String text = StringUtils.hasText(query) ? query : context.getTask();
        if (!StringUtils.hasText(text)) return false;
        String normalized = text.toLowerCase(Locale.ROOT);
        for (String clause : normalized.split("[，,。；;！？!?\n]+")) {
            if (!StringUtils.hasText(clause)) continue;
            if (NEGATIVE_DELIVERY.matcher(clause).find()) continue;
            String stripped = clause.strip();
            if (READ_ONLY_LEAD.matcher(stripped).find()
                    && !DELIVERY_CONNECTOR.matcher(stripped).find()) continue;
            if (DELIVERY_VERB_NOUN.matcher(clause).find()) return true;
        }
        return false;
    }

    public static boolean isResearchTool(String toolName) {
        return toolName != null && RESEARCH_TOOLS.contains(toolName);
    }

    /** 是否计入研究工具调用预算：仅研究检索/资料工具，不含代码执行类。 */
    public static boolean isResearchBudgetTool(String toolName) {
        return toolName != null && RESEARCH_BUDGET_TOOLS.contains(toolName);
    }

    /** 交付阶段阻断：研究类工具始终阻断；报告生成后额外阻断重复生成/全文读取。 */
    public static boolean isBlockedTool(AgentContext context, String toolName) {
        if (!isDeliveryPhase(context) || toolName == null) return false;
        if (isResearchTool(toolName)) return true;
        return reportDelivered(context) && POST_REPORT_LOCKED.contains(toolName);
    }

    public static boolean isDeliveryPhase(AgentContext context) {
        return context != null && PHASE_DELIVERY.equals(context.getAttribute(PHASE_ATTRIBUTE));
    }

    public static boolean reportToolAvailable(ToolCollection tools) {
        return tools != null && tools.getOptional("report_tool").isPresent();
    }

    /** DeepSearch 已交付终态来源包（带 Artifact），且本 Run 确实拿到了它。 */
    public static boolean researchClosed(AgentContext context) {
        if (context == null || context.getToolExecutionResults() == null) return false;
        for (ToolExecutionResult result : context.getToolExecutionResults()) {
            if (result == null || !"deep_search_tool".equals(result.getToolName()) || !result.isSuccess()) {
                continue;
            }
            if (!(result.getStructuredOutput() instanceof Map<?, ?> structured)) continue;
            String disposition = String.valueOf(structured.get("deliveryDisposition"));
            boolean terminal = "terminal_completed".equalsIgnoreCase(disposition)
                    || "terminal_partial".equalsIgnoreCase(disposition);
            if (terminal && result.getArtifactRefs() != null && !result.getArtifactRefs().isEmpty()) {
                return true;
            }
        }
        return false;
    }

    /** 研究预算计数：只统计检索/资料类工具结果，bash/code_execution 等执行操作不计入。 */
    public static int researchToolCallCount(AgentContext context) {
        if (context == null || context.getToolExecutionResults() == null) return 0;
        int count = 0;
        for (ToolExecutionResult result : context.getToolExecutionResults()) {
            if (result != null && isResearchBudgetTool(result.getToolName())) {
                count++;
            }
        }
        return count;
    }

    /**
     * @return 非空表示应激活阶段门的原因：research_closed / research_tool_budget / research_time_budget
     */
    public static String activationReason(AgentContext context, int toolCallBudget, int timeBudgetSeconds,
                                          long nowMillis) {
        if (context == null || isDeliveryPhase(context) || !hasDeliveryIntent(context)) return null;
        if (researchClosed(context)) return "research_closed";
        int researchCalls = researchToolCallCount(context);
        if (researchCalls == 0) return null;
        if (researchCalls >= Math.max(1, toolCallBudget)) return "research_tool_budget";
        Object startedAt = context.getAttribute(STARTED_AT_ATTRIBUTE);
        if (startedAt instanceof Number number
                && nowMillis - number.longValue() >= Math.max(1, timeBudgetSeconds) * 1000L) {
            return "research_time_budget";
        }
        return null;
    }

    /**
     * 只允许第一次进入交付阶段时注入指令；返回 true 表示本次发生状态转换。
     */
    public static boolean activate(AgentContext context, String reason) {
        if (context == null || !StringUtils.hasText(reason) || isDeliveryPhase(context)) return false;
        context.setAttribute(PHASE_ATTRIBUTE, PHASE_DELIVERY);
        return true;
    }

    public static String directive(boolean reportToolAvailable) {
        if (!reportToolAvailable) {
            return "[服务端阶段指令：研究收口]\n"
                    + "研究材料已收口，进入交付阶段。当前 Run 没有可用的 report_tool：\n"
                    + "1. 禁止再调用 web_search/web_fetch/deep_search_tool/bash/code_execution 等研究工具；\n"
                    + "2. 直接给出终答，明确说明报告未生成以及资料限制；不得伪造报告或数据。";
        }
        return "[服务端阶段指令：研究收口]\n"
                + "研究材料已收口（DeepSearch 已交付来源包或研究预算已耗尽），现在进入交付阶段：\n"
                + "1. 立即调用 report_tool 生成正式 Markdown 报告；它会自动使用本次 Run 的研究 Artifact，"
                + "不要先读取全文或重调研究；\n"
                + "2. 报告须含标题、正文、至少 1 个表格、3 条建议；资料不足必须在报告中列明限制；\n"
                + "3. 报告成功后用简短终答引用报告，不重贴全文；\n"
                + "4. 禁止再调用 web_search/web_fetch/deep_search_tool/bash/code_execution 等研究工具。";
    }

    public static String reportReadyDirective(AgentContext context) {
        return "[服务端阶段指令：报告已生成]\n"
                + "正式 Markdown 报告已生成为可下载 Artifact（ID：" + firstReportArtifactId(context) + "）。\n"
                + "1. 不要重复生成报告、不要另存同内容副本、不要读取全文；\n"
                + "2. 直接给出简短终答，说明报告已生成、包含表格与三条建议，并明确资料限制；\n"
                + "3. 终答不要重贴报告全文。";
    }

    public static String firstReportArtifactId(AgentContext context) {
        if (context == null || context.getToolExecutionResults() == null) return "";
        for (ToolExecutionResult result : context.getToolExecutionResults()) {
            if (result != null && "report_tool".equals(result.getToolName()) && result.isSuccess()
                    && result.getArtifactRefs() != null && !result.getArtifactRefs().isEmpty()) {
                return result.getArtifactRefs().get(0);
            }
        }
        return "";
    }

    public static String finalNudge() {
        return "[服务端阶段指令：先交付报告]\n"
                + "你尚未生成可下载的报告。请先调用 report_tool 生成 Markdown 报告；"
                + "若报告工具失败，再直接给出终答并明确说明限制。不要继续研究。";
    }

    /** 交付阶段可见工具：过滤研究类工具；报告生成后过滤重复生成/全文读取工具。 */
    public static ToolCollection visibleTools(AgentContext context, ToolCollection tools) {
        if (!isDeliveryPhase(context) || tools == null) return tools;
        List<String> visible = tools.listTools().stream()
                .map(BaseTool::name)
                .filter(name -> !isBlockedTool(context, name))
                .toList();
        return tools.subset(visible);
    }

    public static boolean reportDelivered(AgentContext context) {
        if (context == null || context.getToolExecutionResults() == null) return false;
        for (ToolExecutionResult result : context.getToolExecutionResults()) {
            if (result == null || !"report_tool".equals(result.getToolName()) || !result.isSuccess()) continue;
            if (result.getArtifactRefs() != null && !result.getArtifactRefs().isEmpty()) {
                return true;
            }
            if (result.getStructuredOutput() instanceof Map<?, ?> structured
                    && StringUtils.hasText(String.valueOf(structured.get("artifactId")))) {
                return true;
            }
        }
        return false;
    }

    public static boolean shouldNudgeBeforeFinal(AgentContext context, boolean reportToolAvailable) {
        if (!isDeliveryPhase(context) || !reportToolAvailable || reportDelivered(context)) return false;
        Object nudges = context.getAttribute(NUDGE_ATTRIBUTE);
        int used = nudges instanceof Number number ? number.intValue() : 0;
        return used < MAX_REPORT_NUDGES;
    }

    public static void recordNudge(AgentContext context) {
        Object nudges = context.getAttribute(NUDGE_ATTRIBUTE);
        int used = nudges instanceof Number number ? number.intValue() : 0;
        context.setAttribute(NUDGE_ATTRIBUTE, used + 1);
    }

    /** 阶段门阻断的受控工具结果：不执行工具，TOOL 消息仍保持配对。 */
    public static ToolExecutionResult blockedResult(ToolInvokeRequest request) {
        return blockedResult(null, request);
    }

    public static ToolExecutionResult blockedResult(AgentContext context, ToolInvokeRequest request) {
        Instant now = Instant.now();
        String toolName = request == null ? "unknown" : request.getToolName();
        boolean reportReady = reportDelivered(context);
        String errorCode = reportReady ? REPORT_ALREADY_DELIVERED_CODE : RESEARCH_PHASE_CLOSED_CODE;
        String observation = reportReady
                ? "status=skipped\n原因：报告已生成，已跳过重复执行 " + toolName + " 或另存副本。\n"
                        + "下一步：直接给出简短终答，引用已生成的报告产物，不要重贴全文。"
                : "status=skipped\n"
                        + "原因：研究阶段已收口，已跳过 " + toolName + "。\n"
                        + "下一步：调用 report_tool 生成正式报告；若报告工具不可用，直接给出带限制说明的终答。";
        Map<String, Object> structured = new LinkedHashMap<>();
        structured.put("status", "skipped");
        structured.put("toolName", toolName);
        structured.put("errorCode", errorCode);
        structured.put("retryable", false);
        return ToolExecutionResult.builder()
                .toolName(toolName)
                .toolCallId(request == null ? null : request.getToolCallId())
                .sourceType(request == null ? null : request.getSourceHint())
                .success(false)
                .status("skipped")
                .errorCode(errorCode)
                .errorMessage(reportReady ? "报告已生成，工具已跳过。" : "研究阶段已收口，工具已跳过。")
                .arguments(request == null || request.getArguments() == null
                        ? new LinkedHashMap<>() : new LinkedHashMap<>(request.getArguments()))
                .metadata(request == null || request.getMetadata() == null
                        ? new LinkedHashMap<>() : new LinkedHashMap<>(request.getMetadata()))
                .outputText(observation)
                .llmObservation(observation)
                .structuredOutput(structured)
                .ledgerFacts(List.of())
                .artifactRefs(List.of())
                .attributes(new LinkedHashMap<>())
                .startedAt(now)
                .finishedAt(now)
                .durationMs(0L)
                .build();
    }
}
