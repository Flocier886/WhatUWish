package com.flocier.application.agent.execute.inject;

import com.flocier.domain.agent.runtime.RuntimeDependencies;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.inject.RunInjectRegistry;
import com.flocier.domain.agent.runtime.agent.react.ReActAgent;
import com.flocier.domain.agent.runtime.agent.react.plan.ReactThinkResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.config.ReactorConfig;
import com.flocier.domain.agent.runtime.llm.LLM;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskRequest;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskResponse;
import com.flocier.domain.agent.runtime.memory.injection.SessionContextCompactionService;
import com.flocier.domain.agent.runtime.memory.working.SessionWorkingMemoryRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.ArrayList;
import java.util.List;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * ReAct step 边界的 drain 行为：模型调用前只写一次、按提交顺序、system-reminder 包裹；
 * 无注入时不产生任何额外消息。
 */
class ReActMidRunInjectTest {

    private static final String RUN_ID = "run-1";

    private RunInjectRegistry injections;
    private SessionWorkingMemoryRepository workingMemory;
    private List<ToolAskRequest> requests;
    private ExposedReActAgent agent;

    @BeforeEach
    void setUp() {
        injections = new RunInjectRegistry();
        workingMemory = mock(SessionWorkingMemoryRepository.class);
        requests = new ArrayList<>();

        LLM llm = mock(LLM.class);
        when(llm.toolAsk(any(ToolAskRequest.class))).thenAnswer(invocation -> {
            requests.add(invocation.getArgument(0));
            return ToolAskResponse.builder()
                    .completed(true)
                    .thought("done")
                    .toolCalls(List.of())
                    .build();
        });
        SessionContextCompactionService compaction = mock(SessionContextCompactionService.class);
        // ReActAgent 现在调用带 runId/agentId 的重载，消息列表是第 7 个参数。
        when(compaction.applyIfNeeded(any(), any(), any(), any(), any(), any(), any()))
                .thenAnswer(invocation -> invocation.getArgument(6));

        agent = new ExposedReActAgent();
        ReflectionTestUtils.setField(agent, "llm", llm);
        ReflectionTestUtils.setField(agent, "runtimeDependencies", new RuntimeDependencies(new ReactorConfig()));
        ReflectionTestUtils.setField(agent, "contextCompactionService", compaction);
        ReflectionTestUtils.setField(agent, "workingMemoryRepository", workingMemory);
        ReflectionTestUtils.setField(agent, "workingMemoryEnabled", true);
        ReflectionTestUtils.setField(agent, "runInjectRegistry", injections);
    }

    @Test
    void guidanceIsDrainedOnceBeforeModelCallInSubmissionOrder() {
        injections.offer(RUN_ID, "先查官方文档");
        injections.offer(RUN_ID, "不要用二手博客");
        AgentContext context = context();

        agent.thinkNow(context);

        List<LlmMessage> firstCall = requests.get(0).getMessages();
        assertEquals(4, firstCall.size());
        assertEquals(LlmMessageRole.SYSTEM, firstCall.get(0).getRole());
        assertEquals("task", firstCall.get(1).getContent());
        assertEquals(RunInjectRegistry.formatGuidance("先查官方文档"), firstCall.get(2).getContent());
        assertEquals(RunInjectRegistry.formatGuidance("不要用二手博客"), firstCall.get(3).getContent());
        assertTrue(firstCall.get(2).getContent().startsWith("<system-reminder>"));
        assertTrue(firstCall.get(2).getContent().endsWith("</system-reminder>"));
        assertTrue(firstCall.get(2).getContent().contains("mid-run guidance: 先查官方文档"));
        assertEquals(0, injections.pending(RUN_ID));

        // 第二次 step 不得重复写入已 drain 的指导。
        agent.thinkNow(context);

        List<String> guidanceInSecondCall = requests.get(1).getMessages().stream()
                .map(LlmMessage::getContent)
                .filter(content -> content != null && content.contains("mid-run guidance"))
                .collect(Collectors.toList());
        assertEquals(2, guidanceInSecondCall.size());

        // 指导走既有 appendPersisted 写入路径，并且只写这两条。
        verify(workingMemory, times(2)).appendMessage(eq("session-1"), anyString(), eq(RUN_ID), anyInt(),
                argThat(message -> message != null
                        && message.getRole() == LlmMessageRole.USER
                        && message.getContent() != null
                        && message.getContent().contains("mid-run guidance")));
    }

    @Test
    void noQueuedGuidanceLeavesModelInputUnchanged() {
        AgentContext context = context();

        agent.thinkNow(context);

        List<LlmMessage> messages = requests.get(0).getMessages();
        assertEquals(2, messages.size());
        assertEquals(LlmMessageRole.SYSTEM, messages.get(0).getRole());
        assertEquals("task", messages.get(1).getContent());
        assertFalse(messages.stream().anyMatch(message -> message.getContent() != null
                && message.getContent().contains("mid-run guidance")));
        assertEquals(0, injections.pending(RUN_ID));
    }

    private AgentContext context() {
        AgentContext context = AgentContext.builder()
                .requestId("request-1")
                .userId("user-1")
                .sessionId("session-1")
                .traceId("trace-1")
                .currentStep(2)
                .maxStep(5)
                .build();
        context.setAttribute("runId", RUN_ID);
        context.setToolCollection(new ToolCollection(List.of()));
        context.setAttribute(ReActAgent.REACT_TRACE_KEY, new ArrayList<String>());
        context.getMemory().add(LlmMessage.builder()
                .role(LlmMessageRole.USER)
                .content("task")
                .build());
        return context;
    }

    /** think 是 protected；测试子类只暴露调用，不改变执行语义。 */
    private static final class ExposedReActAgent extends ReActAgent {
        ReactThinkResult thinkNow(AgentContext context) {
            return think(context);
        }
    }
}
