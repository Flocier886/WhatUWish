package com.flocier.test.domain.react;

import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskExecutor;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskRequest;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskResponse;
import org.junit.Assert;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.junit4.SpringRunner;

import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/**
 * T-51 S2 真实模型证据：一轮 think 必须能返回多个独立 tool call。
 *
 * <p>本测试不执行工具，只验证模型网关是否接受 parallel_tool_calls 并返回 ≥2 个调用。</p>
 */
@RunWith(SpringRunner.class)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("dev")
public class ReActParallelToolCallsLiveTest {

    @Autowired
    private ToolAskExecutor toolAskExecutor;

    @Test
    public void shouldReturnAtLeastTwoIndependentToolCallsInOneRound() {
        Map<String, Object> definitions = Map.of(
                "echo_one", Map.of(
                        "name", "echo_one",
                        "description", "回显第一个独立查询",
                        "params", Map.of("type", "object",
                                "properties", Map.of("query", Map.of("type", "string")),
                                "required", List.of("query"))),
                "echo_two", Map.of(
                        "name", "echo_two",
                        "description", "回显第二个独立查询",
                        "params", Map.of("type", "object",
                                "properties", Map.of("query", Map.of("type", "string")),
                                "required", List.of("query")))
        );
        ToolAskRequest request = ToolAskRequest.builder()
                .model("workbuddy-chat")
                .messages(List.of(LlmMessage.builder()
                        .role(LlmMessageRole.USER)
                        .content("请在同一轮同时调用 echo_one 和 echo_two 两个工具，分别查询“Spring Boot”和“FastAPI”。"
                                + "两个调用相互独立，必须一次返回两个 tool call。")
                        .build()))
                .toolDefinitions(definitions)
                .currentStep(1)
                .maxStep(5)
                .build();

        ToolAskResponse response = toolAskExecutor.execute(request);

        String names = response.getToolCalls() == null ? "" : response.getToolCalls().stream()
                .map(call -> call.getFunction() == null ? null : call.getFunction().getName())
                .collect(Collectors.joining(","));
        System.out.println("[T-51-S2-EVIDENCE] model=workbuddy-chat toolCalls="
                + (response.getToolCalls() == null ? 0 : response.getToolCalls().size())
                + " names=" + names);
        Assert.assertNotNull(response.getToolCalls());
        Assert.assertTrue("真实模型必须一次返回至少两个 tool call，实际=" + response.getToolCalls().size(),
                response.getToolCalls().size() >= 2);
        Assert.assertTrue(response.getToolCalls().stream()
                .allMatch(call -> call.getFunction() != null && call.getFunction().getName() != null));
    }
}
