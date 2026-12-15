package com.flocier.test.domain.react;

import com.flocier.domain.agent.execute.model.ExecuteCommandEntity;
import com.flocier.domain.agent.execute.react.ReactAgentWorkflowExecuteStrategy;
import com.flocier.domain.agent.ledger.service.LedgerFactService;
import com.flocier.domain.agent.runtime.agent.AbstractThinkActAgent;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.plan.ReactThinkResult;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.printer.Printer;
import com.flocier.domain.agent.runtime.stream.AgentResultWriter;
import org.junit.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

/** T-52：步数预算按 think→act 轮次计，耗尽时是未完成失败态而不是成功。 */
public class ReActStepBudgetTest {

    @Test
    public void shouldMarkMaxStepAsIncompleteInsteadOfCompleted() {
        ProbeAgent agent = new ProbeAgent(0);
        AgentContext context = AgentContext.builder().requestId("request-max").maxStep(3).build();

        String result = agent.run(context);

        assertEquals(3, agent.thinkCalls);
        assertEquals(4, context.getCurrentStep().intValue());
        assertFalse("到达步数上限不得记 COMPLETED", Boolean.TRUE.equals(context.getCompleted()));
        assertEquals("max_step_reached", context.getFinishReason());
        assertEquals("", result);
    }

    @Test
    public void shouldNotTruncateNormalLongRunWithinBudget() {
        ProbeAgent agent = new ProbeAgent(12);
        AgentContext context = AgentContext.builder().requestId("request-long").maxStep(400).build();

        agent.run(context);

        assertEquals(12, agent.thinkCalls);
        assertEquals(12, context.getCurrentStep().intValue());
        assertTrue(Boolean.TRUE.equals(context.getCompleted()));
        assertEquals("done", context.getResult());
        assertEquals("llm_completed", context.getFinishReason());
    }

    @Test
    public void shouldUseEffectiveContextBudgetInTerminalText() {
        ReactAgentWorkflowExecuteStrategy strategy = new ReactAgentWorkflowExecuteStrategy();
        LedgerFactService ledger = mock(LedgerFactService.class);
        ReflectionTestUtils.setField(strategy, "ledgerFactService", ledger);

        AgentContext context = AgentContext.builder()
                .requestId("request-effective")
                .sessionId("session-effective")
                .maxStep(1)
                .build();
        context.setFinishReason("max_step_reached");
        ExecuteCommandEntity command = ExecuteCommandEntity.builder()
                .sessionId("session-effective")
                .maxStep(10)
                .build();

        ReflectionTestUtils.invokeMethod(strategy, "recordMaxStepsFailure", context, "partial answer", command);

        verify(ledger).recordRunFinished(eq(context), eq("FAILED"), eq("partial answer"),
                eq(ReactAgentWorkflowExecuteStrategy.MAX_STEPS_REACHED),
                argThat(message -> message.contains("（1 步）") && !message.contains("10 步")));
    }

    @Test
    public void shouldRecordFailedRunWithPartialResultAndNoCompleteResult() {
        ReactAgentWorkflowExecuteStrategy strategy = new ReactAgentWorkflowExecuteStrategy();
        LedgerFactService ledger = mock(LedgerFactService.class);
        ReflectionTestUtils.setField(strategy, "ledgerFactService", ledger);

        Printer printer = mock(Printer.class);
        AgentResultWriter writer = mock(AgentResultWriter.class);
        AgentContext context = AgentContext.builder()
                .requestId("request-record")
                .sessionId("session-record")
                .maxStep(5)
                .printer(printer)
                .resultWriter(writer)
                .build();
        context.setFinishReason("max_step_reached");
        context.setMemory(new ArrayList<>(List.of(
                LlmMessage.builder().role(LlmMessageRole.TOOL).content("tool done").build())));

        ExecuteCommandEntity command = ExecuteCommandEntity.builder()
                .sessionId("session-record")
                .maxStep(5)
                .build();

        ReflectionTestUtils.invokeMethod(strategy, "recordMaxStepsFailure", context, "partial answer", command);

        verify(ledger).recordRunFinished(eq(context), eq("FAILED"), eq("partial answer"),
                eq(ReactAgentWorkflowExecuteStrategy.MAX_STEPS_REACHED),
                argThat(message -> message.contains("任务尚未完成") && message.contains("继续")));
        verify(printer).send("result", "partial answer");
        verify(printer, never()).send(eq("complete"), any());
        verify(writer).write(any());
    }

    /** KI-AGENT-001：max-step 部分结果含 DSML 块时只保留正常文本。 */
    @Test
    public void shouldStripRawToolMarkerFromMaxStepsPartialResult() {
        ReactAgentWorkflowExecuteStrategy strategy = new ReactAgentWorkflowExecuteStrategy();
        LedgerFactService ledger = mock(LedgerFactService.class);
        ReflectionTestUtils.setField(strategy, "ledgerFactService", ledger);
        Printer printer = mock(Printer.class);
        AgentResultWriter writer = mock(AgentResultWriter.class);
        AgentContext context = AgentContext.builder()
                .requestId("request-max-marker")
                .sessionId("session-max-marker")
                .maxStep(5)
                .printer(printer)
                .resultWriter(writer)
                .build();
        context.setFinishReason("max_step_reached");
        context.setMemory(new ArrayList<>(List.of(
                LlmMessage.builder().role(LlmMessageRole.TOOL).content("tool done").build())));
        ExecuteCommandEntity command = ExecuteCommandEntity.builder()
                .sessionId("session-max-marker")
                .maxStep(5)
                .build();
        String partial = "已完成第一阶段。\n<｜｜DSML｜｜ calls>\n"
                + "<｜｜DSML｜｜ invoke name=\"workspace_list\"></｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>";

        ReflectionTestUtils.invokeMethod(strategy, "recordMaxStepsFailure", context, partial, command);

        verify(ledger).recordRunFinished(eq(context), eq("FAILED"), eq("已完成第一阶段。"),
                eq(ReactAgentWorkflowExecuteStrategy.MAX_STEPS_REACHED),
                argThat(message -> message.contains("任务尚未完成")));
        verify(printer).send("result", "已完成第一阶段。");
        verify(writer).write(argThat(entity -> entity != null && entity.toString().contains("已完成第一阶段。")));
    }

    /** KI-AGENT-001：max-step 部分结果只剩 DSML 标记时回退既有受控步数上限摘要。 */
    @Test
    public void shouldFallbackToControlledMaxStepSummaryWhenPartialResultOnlyContainsMarker() {
        ReactAgentWorkflowExecuteStrategy strategy = new ReactAgentWorkflowExecuteStrategy();
        LedgerFactService ledger = mock(LedgerFactService.class);
        ReflectionTestUtils.setField(strategy, "ledgerFactService", ledger);
        Printer printer = mock(Printer.class);
        AgentResultWriter writer = mock(AgentResultWriter.class);
        AgentContext context = AgentContext.builder()
                .requestId("request-max-only-marker")
                .sessionId("session-max-only-marker")
                .maxStep(5)
                .printer(printer)
                .resultWriter(writer)
                .build();
        context.setFinishReason("max_step_reached");
        context.setMemory(new ArrayList<>(List.of(
                LlmMessage.builder().role(LlmMessageRole.TOOL).content("tool done").build())));
        ExecuteCommandEntity command = ExecuteCommandEntity.builder()
                .sessionId("session-max-only-marker")
                .maxStep(5)
                .build();

        ReflectionTestUtils.invokeMethod(strategy, "recordMaxStepsFailure", context,
                "<｜｜DSML｜｜ calls> <｜｜DSML｜｜ invoke name=\"file_read\">", command);

        String expected = "运行在完成前达到步数上限；已完成 1 个工具调用，已产生的文件与产物保留。";
        verify(ledger).recordRunFinished(eq(context), eq("FAILED"), eq(expected),
                eq(ReactAgentWorkflowExecuteStrategy.MAX_STEPS_REACHED),
                argThat(message -> message.contains("任务尚未完成")));
        verify(printer).send("result", expected);
        assertFalse(expected.contains("DSML"));
        verify(writer).write(any());
    }

    private static final class ProbeAgent extends AbstractThinkActAgent {
        private final int completeAt;
        private int thinkCalls;

        private ProbeAgent(int completeAt) {
            this.completeAt = completeAt;
        }

        @Override
        protected ReactThinkResult think(AgentContext context) {
            thinkCalls++;
            if (completeAt > 0 && context.getCurrentStep() >= completeAt) {
                return ReactThinkResult.builder()
                        .completed(true)
                        .thought("done")
                        .finishReason("llm_completed")
                        .build();
            }
            return ReactThinkResult.builder().completed(false).thought("step-" + context.getCurrentStep()).build();
        }

        @Override
        protected void act(AgentContext context, ReactThinkResult thinkResult) {
            // 无工具，只验证步数预算。
        }

        @Override
        protected String finalizeRun(AgentContext context, ReactThinkResult thinkResult) {
            if (thinkResult != null && thinkResult.isCompleted()) {
                context.setCompleted(Boolean.TRUE);
                context.setFinishReason("llm_completed");
            }
            return super.finalizeRun(context, thinkResult);
        }
    }
}
