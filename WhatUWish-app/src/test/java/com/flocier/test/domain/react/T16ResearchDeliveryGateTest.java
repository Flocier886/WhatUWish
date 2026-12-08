package com.flocier.test.domain.react;

import com.flocier.domain.agent.runtime.RuntimeDependencies;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.ReActAgent;
import com.flocier.domain.agent.runtime.agent.react.ResearchDeliveryGate;
import com.flocier.domain.agent.runtime.agent.react.plan.ReactThinkResult;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.PreparedToolExecution;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolRunner;
import com.flocier.domain.agent.runtime.event.ToolEventSummary;
import com.flocier.domain.agent.runtime.config.ReactorConfig;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.ToolCall;
import org.junit.Assert;
import org.junit.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

/** T-20261207-16：研究收口阶段门的意图、收口、预算、工具过滤与阻断。 */
public class T16ResearchDeliveryGateTest {

    private static final String TASK =
            "帮我调研一下“团队为什么总在最后一周赶进度”，整理成一份能直接发同事的 Markdown 报告，"
                    + "带一个表格和三条建议，最后给我一个能下载的文件。";

    @Test
    public void deliveryIntentOnlyMatchesFormalDeliverableTasks() {
        Assert.assertTrue(ResearchDeliveryGate.hasDeliveryIntent(context(TASK)));
        Assert.assertTrue(ResearchDeliveryGate.hasDeliveryIntent(context("帮我写一份 Markdown 文档并下载")));
        Assert.assertTrue(ResearchDeliveryGate.hasDeliveryIntent(context("生成一份报告并下载")));
        Assert.assertTrue(ResearchDeliveryGate.hasDeliveryIntent(context("整理成一份 Markdown 文档发给同事")));
        Assert.assertFalse(ResearchDeliveryGate.hasDeliveryIntent(context("解释一下 ReAct 是什么")));
        Assert.assertFalse(ResearchDeliveryGate.hasDeliveryIntent(context("查一下这个函数的调用方")));
        Assert.assertFalse(ResearchDeliveryGate.hasDeliveryIntent(context("总结这份报告")));
        Assert.assertFalse(ResearchDeliveryGate.hasDeliveryIntent(context("解释这份报告里的图表")));
        Assert.assertFalse(ResearchDeliveryGate.hasDeliveryIntent(context("不要生成报告，只回答")));
        Assert.assertFalse(ResearchDeliveryGate.hasDeliveryIntent(context("不需要文档，直接说明")));
        Assert.assertFalse(ResearchDeliveryGate.hasDeliveryIntent(context("我没有生成报告")));
        Assert.assertFalse(ResearchDeliveryGate.hasDeliveryIntent(context("并没有生成任何报告，只是回答问题")));
        Assert.assertFalse(ResearchDeliveryGate.hasDeliveryIntent(context("还没生成报告")));
    }

    @Test
    public void researchClosedRequiresTerminalDeepSearchWithArtifact() {
        AgentContext context = context(TASK);
        context.appendToolExecutionResult(deepSearch("terminal_completed", List.of("artifact-1")));
        Assert.assertTrue(ResearchDeliveryGate.researchClosed(context));

        AgentContext withoutArtifact = context(TASK);
        withoutArtifact.appendToolExecutionResult(deepSearch("terminal_completed", List.of()));
        Assert.assertFalse(ResearchDeliveryGate.researchClosed(withoutArtifact));

        AgentContext failed = context(TASK);
        failed.appendToolExecutionResult(deepSearch("failed_unrecoverable", List.of("artifact-1")));
        Assert.assertFalse(ResearchDeliveryGate.researchClosed(failed));
    }

    @Test
    public void activationReasonCoversResearchClosureToolBudgetAndTimeBudget() {
        AgentContext closed = context(TASK);
        closed.appendToolExecutionResult(deepSearch("terminal_completed", List.of("artifact-1")));
        Assert.assertEquals("research_closed",
                ResearchDeliveryGate.activationReason(closed, 12, 300, System.currentTimeMillis()));

        AgentContext toolBudget = context(TASK);
        for (int index = 0; index < 12; index++) {
            toolBudget.appendToolExecutionResult(toolResult("web_search", true, List.of()));
        }
        Assert.assertEquals("research_tool_budget",
                ResearchDeliveryGate.activationReason(toolBudget, 12, 300, System.currentTimeMillis()));

        AgentContext timeBudget = context(TASK);
        timeBudget.setAttribute(ResearchDeliveryGate.STARTED_AT_ATTRIBUTE, System.currentTimeMillis() - 301_000L);
        timeBudget.appendToolExecutionResult(toolResult("web_search", true, List.of()));
        Assert.assertEquals("research_time_budget",
                ResearchDeliveryGate.activationReason(timeBudget, 12, 300, System.currentTimeMillis()));

        AgentContext noIntent = context("解释一下 ReAct 是什么");
        for (int index = 0; index < 20; index++) {
            noIntent.appendToolExecutionResult(toolResult("web_search", true, List.of()));
        }
        Assert.assertNull(ResearchDeliveryGate.activationReason(noIntent, 12, 300, System.currentTimeMillis()));
    }

    @Test
    public void deliveryPhaseHidesResearchToolsAndKeepsReportAndWorkspace() {
        AgentContext context = context(TASK);
        ResearchDeliveryGate.activate(context, "research_closed");
        ToolCollection all = new ToolCollection(List.of(
                new FakeTool("web_search"), new FakeTool("deep_search_tool"), new FakeTool("bash"),
                new FakeTool("report_tool"), new FakeTool("workspace_write"), new FakeTool("text_processor")));

        List<String> visible = ResearchDeliveryGate.visibleTools(context, all).listTools().stream()
                .map(BaseTool::name).toList();

        Assert.assertFalse(visible.contains("web_search"));
        Assert.assertFalse(visible.contains("deep_search_tool"));
        Assert.assertFalse(visible.contains("bash"));
        Assert.assertTrue(visible.contains("report_tool"));
        Assert.assertTrue(visible.contains("workspace_write"));
        Assert.assertTrue(visible.contains("text_processor"));
    }

    @Test
    public void reportReadyPhaseLocksDuplicateReportAndFullReadTools() {
        AgentContext context = context(TASK);
        ResearchDeliveryGate.activate(context, "research_closed");
        context.appendToolExecutionResult(toolResult("report_tool", true, List.of("artifact-report")));
        ToolCollection all = new ToolCollection(List.of(
                new FakeTool("web_search"), new FakeTool("report_tool"), new FakeTool("text_processor"),
                new FakeTool("workspace_write"), new FakeTool("workspace_register"),
                new FakeTool("workspace_read"), new FakeTool("skill_view")));

        List<String> visible = ResearchDeliveryGate.visibleTools(context, all).listTools().stream()
                .map(BaseTool::name).toList();

        Assert.assertFalse(visible.contains("web_search"));
        Assert.assertFalse(visible.contains("report_tool"));
        Assert.assertTrue(visible.contains("text_processor"));
        Assert.assertFalse(visible.contains("workspace_write"));
        Assert.assertFalse(visible.contains("workspace_register"));
        Assert.assertTrue(visible.contains("workspace_read"));
        Assert.assertTrue(visible.contains("skill_view"));
        ToolExecutionResult blocked = ResearchDeliveryGate.blockedResult(context,
                ToolInvokeRequest.builder().toolName("report_tool").toolCallId("call-duplicate").build());
        Assert.assertEquals(ResearchDeliveryGate.REPORT_ALREADY_DELIVERED_CODE, blocked.getErrorCode());
        Assert.assertEquals("skipped", blocked.getStatus());
        Assert.assertTrue(blocked.getLlmObservation().startsWith("status=skipped"));
        Assert.assertFalse(blocked.getLlmObservation().startsWith("tool_ok=false"));
        Assert.assertTrue(blocked.getLlmObservation().contains("报告已生成"));
        Assert.assertEquals("已跳过：报告已生成", ToolEventSummary.result(
                "report_tool", "skipped", false, blocked.getStructuredOutput(), List.of(),
                blocked.getErrorCode(), blocked.getErrorMessage()));
    }

    @Test
    public void deliveryPhaseRequiresReportBeforeFinalAndNudgesOnlyOnce() {
        AgentContext context = context(TASK);
        ResearchDeliveryGate.activate(context, "research_closed");
        ToolCollection tools = new ToolCollection(List.of(new FakeTool("report_tool")));

        Assert.assertTrue(ResearchDeliveryGate.shouldNudgeBeforeFinal(context, true));
        ResearchDeliveryGate.recordNudge(context);
        Assert.assertFalse(ResearchDeliveryGate.shouldNudgeBeforeFinal(context, true));

        Assert.assertFalse("没有 report_tool 时不能把任务困死",
                ResearchDeliveryGate.shouldNudgeBeforeFinal(context(TASK), false));

        context.appendToolExecutionResult(toolResult("report_tool", true, List.of("artifact-report")));
        Assert.assertTrue(ResearchDeliveryGate.reportDelivered(context));
        Assert.assertFalse(ResearchDeliveryGate.shouldNudgeBeforeFinal(context, true));
        Assert.assertNotNull(tools);
    }

    @Test
    public void actBlocksResearchToolAndStillExecutesReportTool() {
        RecordingRunner runner = new RecordingRunner();
        TestableAgent agent = new TestableAgent();
        installConfig(agent);
        ReflectionTestUtils.setField(agent, "toolRunner", runner);

        AgentContext context = context(TASK);
        context.setAttribute(ReActAgent.REACT_TRACE_KEY, new ArrayList<String>());
        context.setToolCollection(new ToolCollection(List.of(
                new FakeTool("web_search"), new FakeTool("report_tool"))));
        ResearchDeliveryGate.activate(context, "research_closed");
        ReactThinkResult think = ReactThinkResult.builder()
                .toolCalls(List.of(call("call-search", "web_search"), call("call-report", "report_tool")))
                .build();

        agent.invokeAct(context, think);

        Assert.assertEquals(List.of("report_tool"), runner.executed);
        Assert.assertEquals(2, context.getToolExecutionResults().size());
        ToolExecutionResult blocked = context.getToolExecutionResults().get(0);
        Assert.assertEquals("web_search", blocked.getToolName());
        Assert.assertEquals(ResearchDeliveryGate.RESEARCH_PHASE_CLOSED_CODE, blocked.getErrorCode());
        Assert.assertTrue(blocked.getLlmObservation().contains("研究阶段已收口"));
    }

    @Test
    public void afterThinkNudgesOnceWhenFinalAnswerHasNoReport() {
        TestableAgent agent = new TestableAgent();
        installConfig(agent);
        AgentContext context = context(TASK);
        context.setToolCollection(new ToolCollection(List.of(new FakeTool("report_tool"))));
        ResearchDeliveryGate.activate(context, "research_closed");
        ReactThinkResult completed = ReactThinkResult.builder().completed(true).thought("直接终答").build();

        agent.invokeAfterThink(context, completed);

        Assert.assertFalse(completed.isCompleted());
        Assert.assertTrue(completed.getToolCalls().isEmpty());
        Assert.assertEquals(1, ((Number) context.getAttribute(ResearchDeliveryGate.NUDGE_ATTRIBUTE)).intValue());
        Assert.assertTrue(context.getMemory().stream()
                .anyMatch(message -> message.getRole() == LlmMessageRole.USER
                        && message.getContent().contains("先交付报告")));

        ReactThinkResult second = ReactThinkResult.builder().completed(true).thought("仍然直接终答").build();
        agent.invokeAfterThink(context, second);
        Assert.assertTrue("纠偏只允许一次", second.isCompleted());
        Assert.assertEquals(1, (int) context.getAttribute(ResearchDeliveryGate.NUDGE_ATTRIBUTE));
    }

    @Test
    public void activationInjectsDirectiveAndSetsPhase() {
        TestableAgent agent = new TestableAgent();
        installConfig(agent);
        AgentContext context = context(TASK);
        context.setToolCollection(new ToolCollection(List.of(new FakeTool("report_tool"))));
        context.appendToolExecutionResult(deepSearch("terminal_completed", List.of("artifact-1")));

        ReflectiveOperationException failure = null;
        try {
            ReflectionTestUtils.invokeMethod(agent, "activateDeliveryPhaseIfNeeded", context);
        } catch (RuntimeException exception) {
            failure = new ReflectiveOperationException(exception);
        }

        Assert.assertNull(failure);
        Assert.assertTrue(ResearchDeliveryGate.isDeliveryPhase(context));
        Assert.assertTrue(context.getMemory().stream()
                .anyMatch(message -> message.getRole() == LlmMessageRole.USER
                        && message.getContent().contains("立即调用 report_tool")));
    }

    private static void installConfig(TestableAgent agent) {
        ReactorConfig config = new ReactorConfig();
        ReflectionTestUtils.setField(config, "researchDeliveryGateEnabled", true);
        ReflectionTestUtils.setField(agent, "runtimeDependencies", new RuntimeDependencies(config));
    }

    private static AgentContext context(String query) {
        return AgentContext.builder()
                .requestId("request-t16").sessionId("session-t16").query(query).task(query)
                .currentStep(1).build();
    }

    private static ToolExecutionResult deepSearch(String disposition, List<String> artifactRefs) {
        Map<String, Object> structured = new LinkedHashMap<>();
        structured.put("deliveryDisposition", disposition);
        structured.put("researchOutcome", "evidence_sufficient");
        return ToolExecutionResult.builder()
                .toolName("deep_search_tool").toolCallId("call-deep").sourceType("rich_python")
                .success(disposition.startsWith("terminal")).status(disposition)
                .structuredOutput(structured).artifactRefs(artifactRefs)
                .llmObservation("research package").arguments(Map.of()).metadata(Map.of())
                .ledgerFacts(List.of()).attributes(Map.of())
                .startedAt(Instant.EPOCH).finishedAt(Instant.EPOCH).durationMs(1L).build();
    }

    private static ToolExecutionResult toolResult(String name, boolean success, List<String> artifactRefs) {
        return ToolExecutionResult.builder()
                .toolName(name).toolCallId("call-" + name).sourceType("test")
                .success(success).status(success ? "success" : "failed")
                .artifactRefs(artifactRefs).llmObservation(name)
                .structuredOutput(Map.of("status", success ? "success" : "failed"))
                .arguments(Map.of()).metadata(Map.of()).ledgerFacts(List.of()).attributes(Map.of())
                .startedAt(Instant.EPOCH).finishedAt(Instant.EPOCH).durationMs(1L).build();
    }

    private static ToolCall call(String id, String name) {
        ToolCall toolCall = new ToolCall();
        toolCall.setId(id);
        ToolCall.Function function = new ToolCall.Function();
        function.setName(name);
        function.setArguments("{}");
        toolCall.setFunction(function);
        return toolCall;
    }

    private static final class TestableAgent extends ReActAgent {
        private void invokeAct(AgentContext context, ReactThinkResult thinkResult) {
            super.act(context, thinkResult);
        }

        private void invokeAfterThink(AgentContext context, ReactThinkResult thinkResult) {
            super.afterThink(context, thinkResult);
        }
    }

    private static final class RecordingRunner implements ToolRunner {
        private final List<String> executed = new ArrayList<>();

        @Override
        public ToolExecutionResult run(ToolCollection toolCollection, ToolInvokeRequest request, AgentContext context) {
            return execute(prepare(toolCollection, request, context), context);
        }

        @Override
        public PreparedToolExecution prepare(ToolCollection toolCollection, ToolInvokeRequest request, AgentContext context) {
            return PreparedToolExecution.ready(request, new FakeTool(request.getToolName()), null, Instant.now());
        }

        @Override
        public ToolExecutionResult execute(PreparedToolExecution prepared, AgentContext context) {
            executed.add(prepared.getRequest().getToolName());
            return toolResult(prepared.getRequest().getToolName(), true,
                    "report_tool".equals(prepared.getRequest().getToolName())
                            ? List.of("artifact-report") : List.of());
        }
    }

    private record FakeTool(String name) implements BaseTool {
        @Override public String description() { return name; }
        @Override public Object params() { return Map.of(); }
        @Override public Object execute(Object input, AgentContext context) { return null; }
    }
}
