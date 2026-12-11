package com.flocier.test.domain.react;

import com.flocier.domain.agent.execute.model.ExecuteCommandEntity;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.ReActAgent;
import com.flocier.domain.agent.runtime.agent.react.ReactFinalAnswerResolver;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.memory.working.SessionWorkingMemoryRepository;
import com.flocier.domain.agent.execute.react.ReactAgentWorkflowExecuteStrategy;
import com.flocier.test.support.TemporarySchemaContextInitializer;
import com.flocier.test.support.TestSchemaGuard;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.env.Environment;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit4.SpringRunner;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@RunWith(SpringRunner.class)
@ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)
@SpringBootTest
@ActiveProfiles("dev")
public class ReactWorkflowLiveTest {

    @Autowired
    private ReactAgentWorkflowExecuteStrategy reactAgentWorkflowExecuteStrategy;
    @Autowired
    private SessionWorkingMemoryRepository workingMemoryRepository;
    @Autowired
    private ReactFinalAnswerResolver reactFinalAnswerResolver;
    @Autowired
    private Environment environment;

    /** 本测试通过正式工作流写 ledger/工作记忆；写库前先证明目标是临时 schema。 */
    @Before
    public void requireTemporarySchema() {
        TestSchemaGuard.assertTemporarySchema(
                environment.getRequiredProperty("spring.datasource.mysql.url"));
    }

    @Test
    public void shouldRunReactWorkflowThroughRealLlm() throws Exception {
        List<Object> outputs = new ArrayList<>();
        String requestId = "react-workflow-live-" + UUID.randomUUID();
        AgentContext context = AgentContext.builder()
                .requestId(requestId)
                .sessionId(requestId)
                .query("请调用工具整理一句简短中文结论，再输出最终回答。")
                .task("请调用工具整理一句简短中文结论，再输出最终回答。")
                .maxStep(3)
                .resultWriter(outputs::add)
                .build();

        ExecuteCommandEntity command = ExecuteCommandEntity.builder()
                .aiAgentId("react-live")
                .message(context.getTask())
                .sessionId(context.getSessionId())
                .maxStep(context.getMaxStep())
                .build();

        reactAgentWorkflowExecuteStrategy.execute(command, context);

        Assert.assertNotNull(context.getAttribute(ReActAgent.REACT_RESULT_KEY));
        String finalAnswer = reactFinalAnswerResolver.resolve(context);
        Assert.assertNotNull(finalAnswer);
        Assert.assertFalse(finalAnswer.isBlank());
        Assert.assertEquals(finalAnswer, context.getResult());
        Assert.assertNotNull(context.getFinishReason());
        Assert.assertTrue(context.getMemory().stream().anyMatch(message ->
                message.getRole() == LlmMessageRole.ASSISTANT
                        && message.getToolCalls() != null
                        && !message.getToolCalls().isEmpty()));
        Assert.assertTrue(context.getMemory().stream().anyMatch(message ->
                message.getRole() == LlmMessageRole.TOOL
                        && message.getToolCallId() != null
                        && !message.getToolCallId().isBlank()));
        List<String> trace = context.getAttribute(ReActAgent.REACT_TRACE_KEY);
        Assert.assertNotNull(trace);
        Assert.assertFalse(trace.isEmpty());
        Assert.assertFalse(outputs.isEmpty());
        var persisted = workingMemoryRepository.loadReadyMessages(requestId, "later-request");
        Assert.assertEquals(context.getReactMemorySnapshot().size(), persisted.size());
        Assert.assertEquals(context.getMemory().stream()
                        .filter(message -> message.getRole() == LlmMessageRole.TOOL)
                        .map(message -> message.getToolCallId()).toList(),
                persisted.stream().filter(message -> message.getRole() == LlmMessageRole.TOOL)
                        .map(message -> message.getToolCallId()).toList());
    }
}
