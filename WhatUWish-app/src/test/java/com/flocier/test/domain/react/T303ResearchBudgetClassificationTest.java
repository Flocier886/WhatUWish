package com.flocier.test.domain.react;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.ResearchDeliveryGate;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import org.junit.Assert;
import org.junit.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;

/** T-20261217-303（OM-13）：研究预算工具分类与预算边界测试。 */
public class T303ResearchBudgetClassificationTest {

    private static final String TASK =
            "帮我调研一下“团队为什么总在最后一周赶进度”，整理成一份能直接发同事的 Markdown 报告，"
                    + "带一个表格和三条建议，最后给我一个能下载的文件。";

    @Test
    public void researchBudgetClassificationSeparatesRetrievalAndCodeExecutionTools() {
        for (String retrieval : List.of("web_search", "web_fetch", "deep_search_tool",
                "pdf_reader", "rag_retrieval_tool")) {
            Assert.assertTrue("合法检索工具应计入研究预算: " + retrieval,
                    ResearchDeliveryGate.isResearchBudgetTool(retrieval));
            Assert.assertTrue(ResearchDeliveryGate.isResearchTool(retrieval));
        }
        for (String execution : List.of("bash", "code_execution", "code_interpreter")) {
            Assert.assertFalse("代码执行工具不应计入研究预算: " + execution,
                    ResearchDeliveryGate.isResearchBudgetTool(execution));
            Assert.assertTrue("代码执行工具仍在交付阶段受控: " + execution,
                    ResearchDeliveryGate.isResearchTool(execution));
        }
        Assert.assertFalse(ResearchDeliveryGate.isResearchBudgetTool("report_tool"));
        Assert.assertFalse(ResearchDeliveryGate.isResearchBudgetTool("workspace_read"));
        Assert.assertFalse(ResearchDeliveryGate.isResearchBudgetTool("unknown_tool"));
        Assert.assertFalse(ResearchDeliveryGate.isResearchBudgetTool(null));
    }

    @Test
    public void researchToolCallCountIgnoresCodeExecutionAndNonResearchTools() {
        AgentContext context = context(TASK);
        context.appendToolExecutionResult(toolResult("web_search", true));
        context.appendToolExecutionResult(toolResult("web_search", false));
        context.appendToolExecutionResult(toolResult("web_fetch", true));
        context.appendToolExecutionResult(toolResult("deep_search_tool", true));
        context.appendToolExecutionResult(toolResult("pdf_reader", true));
        context.appendToolExecutionResult(toolResult("rag_retrieval_tool", true));
        context.appendToolExecutionResult(toolResult("bash", true));
        context.appendToolExecutionResult(toolResult("bash", true));
        context.appendToolExecutionResult(toolResult("code_execution", true));
        context.appendToolExecutionResult(toolResult("code_interpreter", true));
        context.appendToolExecutionResult(toolResult("report_tool", true));
        context.appendToolExecutionResult(toolResult("workspace_write", true));

        Assert.assertEquals(6, ResearchDeliveryGate.researchToolCallCount(context));
    }

    @Test
    public void activationReasonBoundaryOnlyCountsRetrievalAndCodeExecutionDoesNotTrigger() {
        AgentContext below = context(TASK);
        for (int index = 0; index < 11; index++) {
            below.appendToolExecutionResult(toolResult(
                    index % 2 == 0 ? "web_search" : "web_fetch", true));
        }
        for (int index = 0; index < 14; index++) {
            below.appendToolExecutionResult(toolResult(index % 2 == 0 ? "bash" : "code_execution", true));
        }
        Assert.assertEquals(11, ResearchDeliveryGate.researchToolCallCount(below));
        Assert.assertNull("bash/code_execution 不应把 11 次研究检索推过预算",
                ResearchDeliveryGate.activationReason(below, 12, 300, System.currentTimeMillis()));

        below.appendToolExecutionResult(toolResult("deep_search_tool", true));
        Assert.assertEquals(12, ResearchDeliveryGate.researchToolCallCount(below));
        Assert.assertEquals("research_tool_budget",
                ResearchDeliveryGate.activationReason(below, 12, 300, System.currentTimeMillis()));
    }

    @Test
    public void legitimateRetrievalStillTriggersToolAndTimeBudgets() {
        AgentContext toolBudget = context(TASK);
        for (int index = 0; index < 12; index++) {
            toolBudget.appendToolExecutionResult(toolResult(
                    index % 5 == 0 ? "deep_search_tool"
                            : index % 5 == 1 ? "rag_retrieval_tool"
                            : index % 5 == 2 ? "pdf_reader" : "web_fetch", true));
        }
        Assert.assertEquals(12, ResearchDeliveryGate.researchToolCallCount(toolBudget));
        Assert.assertEquals("research_tool_budget",
                ResearchDeliveryGate.activationReason(toolBudget, 12, 300, System.currentTimeMillis()));

        AgentContext timeBudget = context(TASK);
        timeBudget.setAttribute(ResearchDeliveryGate.STARTED_AT_ATTRIBUTE,
                System.currentTimeMillis() - 301_000L);
        timeBudget.appendToolExecutionResult(toolResult("web_search", true));
        Assert.assertEquals("research_time_budget",
                ResearchDeliveryGate.activationReason(timeBudget, 12, 300, System.currentTimeMillis()));
    }

    @Test
    public void codeExecutionOnlyRunDoesNotActivateToolOrTimeBudget() {
        AgentContext context = context(TASK);
        context.setAttribute(ResearchDeliveryGate.STARTED_AT_ATTRIBUTE,
                System.currentTimeMillis() - 301_000L);
        for (int index = 0; index < 15; index++) {
            context.appendToolExecutionResult(toolResult(
                    index % 3 == 0 ? "bash" : index % 3 == 1 ? "code_execution" : "code_interpreter", true));
        }

        Assert.assertEquals(0, ResearchDeliveryGate.researchToolCallCount(context));
        Assert.assertNull("没有任何研究检索结果时不应按研究预算收口",
                ResearchDeliveryGate.activationReason(context, 12, 300, System.currentTimeMillis()));
    }

    @Test
    public void deliveryPhaseStillBlocksCodeExecutionToolsWithoutCountingThem() {
        AgentContext context = context(TASK);
        ResearchDeliveryGate.activate(context, "research_closed");
        ToolCollection all = new ToolCollection(List.of(
                new FakeTool("bash"), new FakeTool("code_execution"), new FakeTool("web_search"),
                new FakeTool("report_tool"), new FakeTool("workspace_read")));

        Assert.assertTrue(ResearchDeliveryGate.isBlockedTool(context, "bash"));
        Assert.assertTrue(ResearchDeliveryGate.isBlockedTool(context, "code_execution"));
        Assert.assertTrue(ResearchDeliveryGate.isBlockedTool(context, "code_interpreter"));
        Assert.assertFalse(ResearchDeliveryGate.isBlockedTool(context, "report_tool"));

        List<String> visible = ResearchDeliveryGate.visibleTools(context, all).listTools().stream()
                .map(BaseTool::name).toList();
        Assert.assertFalse(visible.contains("bash"));
        Assert.assertFalse(visible.contains("code_execution"));
        Assert.assertFalse(visible.contains("web_search"));
        Assert.assertTrue(visible.contains("report_tool"));
        Assert.assertTrue(visible.contains("workspace_read"));

        context.appendToolExecutionResult(toolResult("bash", true));
        context.appendToolExecutionResult(toolResult("code_execution", true));
        Assert.assertEquals(0, ResearchDeliveryGate.researchToolCallCount(context));
    }

    private static AgentContext context(String query) {
        return AgentContext.builder()
                .requestId("request-t303").sessionId("session-t303").query(query).task(query)
                .currentStep(1).build();
    }

    private static ToolExecutionResult toolResult(String name, boolean success) {
        return ToolExecutionResult.builder()
                .toolName(name).toolCallId("call-" + name).sourceType("test")
                .success(success).status(success ? "success" : "failed")
                .artifactRefs(List.of())
                .structuredOutput(Map.of("status", success ? "success" : "failed"))
                .llmObservation(name).arguments(Map.of()).metadata(Map.of())
                .ledgerFacts(List.of()).attributes(Map.of())
                .startedAt(Instant.EPOCH).finishedAt(Instant.EPOCH).durationMs(1L).build();
    }

    private record FakeTool(String name) implements BaseTool {
        @Override public String description() { return name; }
        @Override public Object params() { return Map.of(); }
        @Override public Object execute(Object input, AgentContext context) { return null; }
    }
}
