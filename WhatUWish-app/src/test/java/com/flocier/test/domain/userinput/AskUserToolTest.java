package com.flocier.test.domain.userinput;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.builtin.AskUserTool;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestStatuses;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryUserInputRequestRepository;
import org.junit.Test;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** ask_user 的参数校验与暂停事实：失败不写 PENDING，成功必须带完整问题快照。 */
public class AskUserToolTest {

    @Test
    public void invalidArgumentsNeverWritePending() {
        InMemoryUserInputRequestRepository repository = new InMemoryUserInputRequestRepository();
        AskUserTool tool = new AskUserTool(repository);
        AgentContext context = context();

        assertFalse(result(tool, context, args(" ", null, null, null)).isSuccess());
        assertFalse(result(tool, context, args("问题".repeat(1001), null, null, null)).isSuccess());

        List<Map<String, Object>> seven = new java.util.ArrayList<>();
        for (int i = 0; i < 7; i++) seven.add(Map.of("label", "选项" + i));
        assertFalse(result(tool, context, args("怎么选", seven, null, null)).isSuccess());

        assertFalse(result(tool, context, args("怎么选", List.of(Map.of("description", "没有文案")), null, null)).isSuccess());
        assertFalse(result(tool, context, args("怎么选", List.of(), false, null)).isSuccess());
        assertFalse(result(tool, context, args("怎么选", null, null, 30)).isSuccess());

        assertTrue(repository.listByRunId("run-1").isEmpty());
        assertNull(context.getAttribute(AskUserTool.RECORD_ATTRIBUTE));
    }

    @Test
    public void validQuestionWritesPendingAndWaitingSignal() {
        InMemoryUserInputRequestRepository repository = new InMemoryUserInputRequestRepository();
        AskUserTool tool = new AskUserTool(repository);
        AgentContext context = context();

        ToolResultPayload payload = result(tool, context, args("要用哪个口径？",
                List.of(Map.of("label", "按注册时间", "description", "以账号创建时间为准"),
                        Map.of("id", "opt_login", "label", "按首次登录")), true, 600));

        assertTrue(payload.isSuccess());
        assertEquals("waiting_user_input", payload.getStatus());
        UserInputRequestRecord stored = repository.findByRequestId(
                String.valueOf(((Map<?, ?>) payload.getStructuredOutput()).get("requestId"))).orElseThrow();
        assertEquals(UserInputRequestStatuses.PENDING, stored.getStatus());
        assertEquals("run-1", stored.getRunId());
        assertEquals("session-1", stored.getSessionId());
        assertEquals("user-1", stored.getUserId());
        assertEquals("call-1", stored.getToolCallId());
        assertEquals("QUESTION", stored.getKind());
        assertEquals("要用哪个口径？", stored.getQuestion());
        assertTrue(stored.getOptionsJson().contains("\"opt_1\""));
        assertTrue(stored.getOptionsJson().contains("\"opt_login\""));
        assertNotNull(stored.getExpiresAt());
        assertNotNull(context.getAttribute(AskUserTool.RECORD_ATTRIBUTE));
    }

    private ToolResultPayload result(AskUserTool tool, AgentContext context, Map<String, Object> arguments) {
        ToolInvokeRequest request = ToolInvokeRequest.builder().toolName(AskUserTool.NAME)
                .toolCallId("call-1").arguments(arguments).build();
        return (ToolResultPayload) tool.execute(request, context);
    }

    private Map<String, Object> args(String question, Object options, Object allowFreeText, Object expiresInSeconds) {
        Map<String, Object> arguments = new LinkedHashMap<>();
        arguments.put("question", question);
        if (options != null) arguments.put("options", options);
        if (allowFreeText != null) arguments.put("allowFreeText", allowFreeText);
        if (expiresInSeconds != null) arguments.put("expiresInSeconds", expiresInSeconds);
        return arguments;
    }

    private AgentContext context() {
        AgentContext context = AgentContext.builder()
                .requestId("request-1").sessionId("session-1").userId("user-1").build();
        context.setAttribute("runId", "run-1");
        return context;
    }
}
