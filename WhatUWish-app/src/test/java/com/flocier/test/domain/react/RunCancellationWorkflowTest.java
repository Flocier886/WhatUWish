package com.flocier.test.domain.react;

import cn.bugstack.wrench.design.framework.tree.StrategyHandler;
import com.flocier.domain.agent.execute.model.ExecuteCommandEntity;
import com.flocier.domain.agent.execute.react.ReactAgentWorkflowExecuteStrategy;
import com.flocier.domain.agent.execute.react.step.factory.DefaultReactWorkflowStrategyFactory;
import com.flocier.domain.agent.file.ConversationRunInputRecorder;
import com.flocier.domain.agent.ledger.service.LedgerFactService;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.RunCancelledException;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRepository;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopSessionPort;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.runtime.memory.MemoryFacade;
import com.flocier.domain.agent.runtime.memory.working.SessionWorkingMemoryRepository;
import com.flocier.domain.agent.runtime.workspace.RunWorkspaceService;
import org.junit.Before;
import org.junit.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;

import static org.junit.Assert.fail;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.same;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** 工作流成功分支与异常路径的取消收敛：只能落 CANCELLED，不能发成功终态。 */
public class RunCancellationWorkflowTest {

    private ReactAgentWorkflowExecuteStrategy strategy;
    private LedgerFactService ledger;
    private RunWorkspaceService runWorkspaceService;
    private StrategyHandler<ExecuteCommandEntity, DefaultReactWorkflowStrategyFactory.DynamicContext, String> handler;

    @Before
    @SuppressWarnings("unchecked")
    public void setUp() {
        ledger = mock(LedgerFactService.class);
        runWorkspaceService = mock(RunWorkspaceService.class);
        when(runWorkspaceService.prepare(any(), any())).thenReturn(List.of());
        when(runWorkspaceService.hasFiles(any())).thenReturn(false);

        DefaultReactWorkflowStrategyFactory factory = mock(DefaultReactWorkflowStrategyFactory.class);
        handler = (StrategyHandler<ExecuteCommandEntity, DefaultReactWorkflowStrategyFactory.DynamicContext, String>)
                mock(StrategyHandler.class);
        when(factory.workflowStrategyHandler()).thenReturn(handler);
        MemoryFacade memoryFacade = mock(MemoryFacade.class);
        when(memoryFacade.buildMemoryPrompt(anyString(), any(), anyString())).thenReturn(null);

        strategy = new ReactAgentWorkflowExecuteStrategy();
        ReflectionTestUtils.setField(strategy, "defaultReactWorkflowStrategyFactory", factory);
        ReflectionTestUtils.setField(strategy, "ledgerFactService", ledger);
        ReflectionTestUtils.setField(strategy, "memoryFacade", memoryFacade);
        ReflectionTestUtils.setField(strategy, "workingMemoryRepository", mock(SessionWorkingMemoryRepository.class));
        ReflectionTestUtils.setField(strategy, "desktopControlRepository", mock(DesktopControlRepository.class));
        ReflectionTestUtils.setField(strategy, "desktopSessionPort", mock(DesktopSessionPort.class));
        ReflectionTestUtils.setField(strategy, "runtimeEventPublisher", mock(RuntimeEventPublisher.class));
        ReflectionTestUtils.setField(strategy, "conversationRunInputRecorder", mock(ConversationRunInputRecorder.class));
        ReflectionTestUtils.setField(strategy, "runWorkspaceService", runWorkspaceService);
        ReflectionTestUtils.setField(strategy, "skillReviewService", null);
        ReflectionTestUtils.setField(strategy, "workingMemoryEnabled", false);
    }

    @Test
    public void cancelledTokenBeforeSuccessBranchRecordsCancelledTerminal() throws Exception {
        when(handler.apply(any(), any())).thenReturn("done");
        AgentContext context = context(true);
        context.getMemory().add(com.flocier.domain.agent.runtime.llm.LlmMessage.builder()
                .role(com.flocier.domain.agent.runtime.llm.LlmMessageRole.TOOL).content("工具结果").build());
        context.getMemory().add(com.flocier.domain.agent.runtime.llm.LlmMessage.builder()
                .role(com.flocier.domain.agent.runtime.llm.LlmMessageRole.TOOL).content("已取消，未执行。").build());

        assertCancelled(context);

        verify(ledger).recordRunFinished(same(context), eq("CANCELLED"),
                Mockito.argThat(summary -> summary != null
                        && summary.contains("运行已由用户停止")
                        && summary.contains("已完成 1 个工具调用")),
                eq("RUN_CANCELLED"), eq("用户已停止运行"));
        verify(ledger, never()).recordRunFinished(same(context), eq("COMPLETED"),
                any(), any(), any());
        verify(runWorkspaceService).finish(context);
    }

    @Test
    public void checkpointExceptionInsideWorkflowAlsoRecordsCancelledAndRethrows() throws Exception {
        when(handler.apply(any(), any())).thenThrow(new RunCancelledException());
        AgentContext context = context(true);

        assertCancelled(context);

        verify(ledger).recordRunFinished(same(context), eq("CANCELLED"),
                Mockito.argThat(summary -> summary != null && summary.contains("已完成 0 个工具调用")),
                eq("RUN_CANCELLED"), eq("用户已停止运行"));
        verify(runWorkspaceService).finish(context);
    }

    @Test
    public void uncancelledRunStillRecordsCompleted() throws Exception {
        when(handler.apply(any(), any())).thenReturn("done");
        AgentContext context = context(false);

        strategy.execute(command(), context);

        verify(ledger).recordRunFinished(same(context), eq("COMPLETED"), eq("done"),
                Mockito.isNull(), Mockito.isNull());
        verify(ledger, never()).recordRunFinished(any(), eq("CANCELLED"), any(), any(), any());
    }

    private void assertCancelled(AgentContext context) {
        try {
            strategy.execute(command(), context);
            fail("expected RunCancelledException");
        } catch (RunCancelledException expected) {
            // expected
        } catch (Exception unexpected) {
            throw new AssertionError("unexpected exception", unexpected);
        }
    }

    private ExecuteCommandEntity command() {
        return ExecuteCommandEntity.builder().aiAgentId("react-runtime").sessionId("session-1")
                .message("请完成任务").maxStep(3).build();
    }

    private AgentContext context(boolean cancelled) {
        AgentContext context = AgentContext.builder().requestId("request-1").sessionId("session-1")
                .traceId("trace-1").query("请完成任务").task("请完成任务").maxStep(3).build();
        context.setAttribute("runId", "run-1");
        context.setAttribute("agentId", "react-runtime");
        context.setCancellationToken(() -> cancelled);
        return context;
    }
}
