package com.flocier.test.domain.llm;

import cn.bugstack.wrench.design.framework.tree.StrategyHandler;
import com.flocier.domain.agent.execute.model.ExecuteCommandEntity;
import com.flocier.domain.agent.execute.react.ReactAgentWorkflowExecuteStrategy;
import com.flocier.domain.agent.execute.react.step.factory.DefaultReactWorkflowStrategyFactory;
import com.flocier.domain.agent.file.ConversationRunInputRecorder;
import com.flocier.domain.agent.ledger.service.LedgerFactService;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.ReactFinalAnswerResolver;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRepository;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopSessionPort;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.runtime.llm.LlmCallException;
import com.flocier.domain.agent.runtime.llm.retry.LlmErrorCode;
import com.flocier.domain.agent.runtime.llm.retry.LlmFailureClassification;
import com.flocier.domain.agent.runtime.llm.retry.LlmFailureReason;
import com.flocier.domain.agent.runtime.memory.MemoryFacade;
import com.flocier.domain.agent.runtime.memory.working.SessionWorkingMemoryRepository;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRepository;
import com.flocier.domain.agent.runtime.workspace.RunWorkspaceService;
import org.junit.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.fail;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.ArgumentMatchers.same;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * CUTE-D02：Run 失败终态只落稳定错误码与中文文案，不落 provider 原文。
 */
public class ReactWorkflowLlmFailureMappingTest {

    @Test
    public void shouldRecordStableCodeAndCuratedMessageOnLlmFailure() throws Exception {
        LedgerFactService ledger = Mockito.mock(LedgerFactService.class);
        ReactAgentWorkflowExecuteStrategy strategy = strategy(ledger);

        AgentContext context = AgentContext.builder()
                .requestId("request-llm-failure")
                .sessionId("session-llm-failure")
                .query("test")
                .task("test")
                .maxStep(3)
                .build();
        ExecuteCommandEntity command = ExecuteCommandEntity.builder()
                .aiAgentId("react-runtime")
                .sessionId("session-llm-failure")
                .message("test")
                .maxStep(3)
                .build();

        try {
            strategy.execute(command, context);
            fail("LLM 失败必须向上抛出");
        } catch (LlmCallException expected) {
            assertEquals("LLM_RATE_LIMITED", expected.getErrorCode());
            assertEquals("大模型请求过于频繁，请稍后重试", expected.getUserMessage());
        }

        verify(ledger).recordRunFinished(same(context), eq("FAILED"), isNull(),
                eq("LLM_RATE_LIMITED"), eq("大模型请求过于频繁，请稍后重试"));
    }

    @SuppressWarnings("unchecked")
    private ReactAgentWorkflowExecuteStrategy strategy(LedgerFactService ledger) throws Exception {
        LlmFailureClassification classification = LlmFailureClassification.of(
                LlmErrorCode.LLM_RATE_LIMITED,
                "Provider rate limited the model request.",
                LlmFailureReason.RATE_LIMITED,
                true,
                1000L,
                429);
        LlmCallException failure = new LlmCallException(classification,
                "大模型请求过于频繁，请稍后重试",
                new RuntimeException("raw provider secret: too many requests"));

        StrategyHandler<ExecuteCommandEntity, DefaultReactWorkflowStrategyFactory.DynamicContext, String> handler =
                Mockito.mock(StrategyHandler.class);
        when(handler.apply(any(), any())).thenThrow(failure);
        DefaultReactWorkflowStrategyFactory factory = Mockito.mock(DefaultReactWorkflowStrategyFactory.class);
        when(factory.workflowStrategyHandler()).thenReturn(handler);

        RunWorkspaceService workspace = Mockito.mock(RunWorkspaceService.class);
        when(workspace.prepare(any(), any())).thenReturn(List.of());
        when(workspace.hasFiles(any())).thenReturn(false);
        MemoryFacade memoryFacade = Mockito.mock(MemoryFacade.class);
        when(memoryFacade.buildMemoryPrompt(anyString(), any(), anyString())).thenReturn(null);

        ReactAgentWorkflowExecuteStrategy strategy = new ReactAgentWorkflowExecuteStrategy();
        ReflectionTestUtils.setField(strategy, "defaultReactWorkflowStrategyFactory", factory);
        ReflectionTestUtils.setField(strategy, "ledgerFactService", ledger);
        ReflectionTestUtils.setField(strategy, "memoryFacade", memoryFacade);
        ReflectionTestUtils.setField(strategy, "workingMemoryRepository",
                Mockito.mock(SessionWorkingMemoryRepository.class));
        ReflectionTestUtils.setField(strategy, "desktopControlRepository",
                Mockito.mock(DesktopControlRepository.class));
        ReflectionTestUtils.setField(strategy, "userInputRequestRepository",
                Mockito.mock(UserInputRequestRepository.class));
        ReflectionTestUtils.setField(strategy, "desktopSessionPort", Mockito.mock(DesktopSessionPort.class));
        ReflectionTestUtils.setField(strategy, "runtimeEventPublisher", Mockito.mock(RuntimeEventPublisher.class));
        ReflectionTestUtils.setField(strategy, "conversationRunInputRecorder",
                Mockito.mock(ConversationRunInputRecorder.class));
        ReflectionTestUtils.setField(strategy, "runWorkspaceService", workspace);
        ReflectionTestUtils.setField(strategy, "reactFinalAnswerResolver", Mockito.mock(ReactFinalAnswerResolver.class));
        ReflectionTestUtils.setField(strategy, "skillReviewService", null);
        ReflectionTestUtils.setField(strategy, "workingMemoryEnabled", false);
        return strategy;
    }
}
