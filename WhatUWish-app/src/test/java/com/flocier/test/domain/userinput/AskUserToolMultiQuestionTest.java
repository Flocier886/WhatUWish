package com.flocier.test.domain.userinput;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.builtin.AskUserTool;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestStatuses;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryUserInputRequestRepository;
import org.junit.Test;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/** 新 questions payload：1–4 题、限长、多选/其他与旧单题兼容。 */
public class AskUserToolMultiQuestionTest {

    @Test
    public void oneAndFourQuestionsAreAcceptedWhileFiveAreRejected() {
        InMemoryUserInputRequestRepository repository = new InMemoryUserInputRequestRepository();
        AskUserTool tool = new AskUserTool(repository);

        ToolResultPayload one = execute(tool, context(), questionsArgs(1));
        ToolResultPayload four = execute(tool, context(), questionsArgs(4));
        ToolResultPayload five = execute(tool, context(), questionsArgs(5));

        assertTrue(one.isSuccess());
        assertTrue(four.isSuccess());
        assertFalse(five.isSuccess());
        assertEquals("questions_invalid", five.getErrorCode());
        assertEquals(2, repository.listByRunId("run-1").size());

        UserInputRequestRecord stored = repository.findByRequestId(String.valueOf(
                ((Map<?, ?>) four.getStructuredOutput()).get("requestId"))).orElseThrow();
        assertEquals("QUESTION", stored.getKind());
        assertEquals(UserInputRequestStatuses.PENDING, stored.getStatus());
        assertNotNull(stored.getQuestionsJson());
        assertTrue(stored.getQuestionsJson().contains("\"q4\""));
    }

    @Test
    public void limitsRejectHeaderQuestionAndOptionOverflow() {
        InMemoryUserInputRequestRepository repository = new InMemoryUserInputRequestRepository();
        AskUserTool tool = new AskUserTool(repository);

        Map<String, Object> longHeader = question("q1", "标".repeat(21), "问题", List.of(), false, true);
        Map<String, Object> longQuestion = question("q1", null, "问".repeat(2001), List.of(), false, true);
        List<Map<String, Object>> sevenOptions = new ArrayList<>();
        for (int i = 0; i < 7; i++) sevenOptions.add(option("opt_" + i, "选项" + i));
        Map<String, Object> seven = question("q1", null, "问题", sevenOptions, false, true);
        Map<String, Object> longLabel = question("q1", null, "问题",
                List.of(option("opt_1", "文".repeat(81))), false, true);
        Map<String, Object> noAnswerMode = question("q1", null, "问题", List.of(), false, false);

        assertFalse(execute(tool, context(), questionsArgs(List.of(longHeader))).isSuccess());
        assertFalse(execute(tool, context(), questionsArgs(List.of(longQuestion))).isSuccess());
        assertFalse(execute(tool, context(), questionsArgs(List.of(seven))).isSuccess());
        assertFalse(execute(tool, context(), questionsArgs(List.of(longLabel))).isSuccess());
        assertFalse(execute(tool, context(), questionsArgs(List.of(noAnswerMode))).isSuccess());
        assertTrue(repository.listByRunId("run-1").isEmpty());
    }

    @Test
    public void duplicateExplicitQuestionIdsAndMissingQuestionTextAreRejected() {
        AskUserTool tool = new AskUserTool(new InMemoryUserInputRequestRepository());

        List<Map<String, Object>> duplicateIds = List.of(
                question("same", null, "第一题", List.of(), false, true),
                question("same", null, "第二题", List.of(), false, true));
        List<Map<String, Object>> missingText = List.of(question("q1", null, "  ", List.of(), false, true));

        assertFalse(execute(tool, context(), questionsArgs(duplicateIds)).isSuccess());
        assertFalse(execute(tool, context(), questionsArgs(missingText)).isSuccess());
    }

    @Test
    public void multiSelectAndAllowOtherArePersistedAndExposed() {
        InMemoryUserInputRequestRepository repository = new InMemoryUserInputRequestRepository();
        AskUserTool tool = new AskUserTool(repository);
        Map<String, Object> question = question("format", "输出", "要哪些格式？",
                List.of(option("md", "Markdown"), option("html", "HTML")), true, false);

        ToolResultPayload payload = execute(tool, context(), questionsArgs(List.of(question)));

        assertTrue(payload.isSuccess());
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> exposed = (List<Map<String, Object>>)
                ((Map<String, Object>) payload.getStructuredOutput()).get("questions");
        assertEquals(1, exposed.size());
        assertEquals(Boolean.TRUE, exposed.get(0).get("multiSelect"));
        assertEquals(Boolean.FALSE, exposed.get(0).get("allowOther"));
        assertEquals("format", exposed.get(0).get("id"));

        UserInputRequestRecord stored = repository.findByRequestId(String.valueOf(
                ((Map<?, ?>) payload.getStructuredOutput()).get("requestId"))).orElseThrow();
        assertTrue(stored.getQuestionsJson().contains("\"multiSelect\":true"));
        assertTrue(stored.getQuestionsJson().contains("\"allowOther\":false"));
        // 旧列写第一题摘要，保证旧客户端仍可展示。
        assertEquals("要哪些格式？", stored.getQuestion());
        assertTrue(stored.getOptionsJson().contains("Markdown"));
        assertEquals(Boolean.FALSE, stored.getAllowFreeText());
    }

    @Test
    public void legacySingleQuestionPayloadRemainsCompatible() {
        InMemoryUserInputRequestRepository repository = new InMemoryUserInputRequestRepository();
        AskUserTool tool = new AskUserTool(repository);
        Map<String, Object> arguments = new LinkedHashMap<>();
        arguments.put("question", "要用哪个口径？");
        arguments.put("options", List.of(Map.of("label", "按注册时间")));
        arguments.put("allowFreeText", true);

        ToolResultPayload payload = execute(tool, context(), arguments);

        assertTrue(payload.isSuccess());
        UserInputRequestRecord stored = repository.findByRequestId(String.valueOf(
                ((Map<?, ?>) payload.getStructuredOutput()).get("requestId"))).orElseThrow();
        assertEquals("要用哪个口径？", stored.getQuestion());
        assertTrue(stored.getOptionsJson().contains("按注册时间"));
        assertEquals(Boolean.TRUE, stored.getAllowFreeText());
        assertNotNull(stored.getQuestionsJson());
        assertTrue(stored.getQuestionsJson().contains("\"q1\""));
        assertTrue(stored.getQuestionsJson().contains("\"multiSelect\":false"));
    }

    @Test
    public void legacyValidationErrorCodesArePreserved() {
        AskUserTool tool = new AskUserTool(new InMemoryUserInputRequestRepository());

        Map<String, Object> missing = new LinkedHashMap<>();
        missing.put("question", " ");
        Map<String, Object> noAnswerMode = new LinkedHashMap<>();
        noAnswerMode.put("question", "怎么选");
        noAnswerMode.put("options", List.of());
        noAnswerMode.put("allowFreeText", false);

        assertEquals("question_missing", execute(tool, context(), missing).getErrorCode());
        assertEquals("answer_mode_missing", execute(tool, context(), noAnswerMode).getErrorCode());
    }

    private ToolResultPayload execute(AskUserTool tool, AgentContext context, Map<String, Object> arguments) {
        ToolInvokeRequest request = ToolInvokeRequest.builder().toolName(AskUserTool.NAME)
                .toolCallId("call-1").arguments(arguments).build();
        return (ToolResultPayload) tool.execute(request, context);
    }

    private Map<String, Object> questionsArgs(int count) {
        List<Map<String, Object>> questions = new ArrayList<>();
        for (int i = 1; i <= count; i++) {
            questions.add(question("q" + i, null, "第 " + i + " 个问题", List.of(), false, true));
        }
        return questionsArgs(questions);
    }

    private Map<String, Object> questionsArgs(List<Map<String, Object>> questions) {
        Map<String, Object> arguments = new LinkedHashMap<>();
        arguments.put("questions", questions);
        return arguments;
    }

    private Map<String, Object> question(String id, String header, String text,
                                         List<Map<String, Object>> options,
                                         boolean multiSelect, boolean allowOther) {
        Map<String, Object> question = new LinkedHashMap<>();
        if (id != null) question.put("id", id);
        if (header != null) question.put("header", header);
        question.put("question", text);
        question.put("options", options);
        question.put("multiSelect", multiSelect);
        question.put("allowOther", allowOther);
        return question;
    }

    private Map<String, Object> option(String id, String label) {
        Map<String, Object> option = new LinkedHashMap<>();
        option.put("id", id);
        option.put("label", label);
        return option;
    }

    private AgentContext context() {
        AgentContext context = AgentContext.builder()
                .requestId("request-1").sessionId("session-1").userId("user-1").build();
        context.setAttribute("runId", "run-1");
        return context;
    }
}
