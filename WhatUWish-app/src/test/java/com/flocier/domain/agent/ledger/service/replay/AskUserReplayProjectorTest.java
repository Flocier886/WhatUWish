package com.flocier.domain.agent.ledger.service.replay;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.model.replay.ToolReplayEntry;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestStatuses;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryUserInputRequestRepository;
import org.junit.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Instant;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/** T-20261212-146：ask_user 工具卡按 toolCallId/requestId 匹配各自答案。 */
public class AskUserReplayProjectorTest {

    private final InMemoryUserInputRequestRepository repository = new InMemoryUserInputRequestRepository();
    private final AskUserReplayProjector projector = new AskUserReplayProjector(new DefaultToolReplayProjector());

    public AskUserReplayProjectorTest() {
        ReflectionTestUtils.setField(projector, "repository", repository);
    }

    @Test
    public void twoAsksKeepTheirOwnRequestAndAnswers() {
        repository.insert(record("ui_1", "call-1", "第一问？", "answer-one", Instant.EPOCH));
        repository.insert(record("ui_2", "call-2", "第二问？", "answer-two", Instant.EPOCH.plusSeconds(60)));

        ToolReplayEntry first = project("tool-1", "call-1", "ui_1", "第一问？", Instant.EPOCH);
        ToolReplayEntry second = project("tool-2", "call-2", "ui_2", "第二问？", Instant.EPOCH.plusSeconds(60));

        JSONObject firstJson = JSON.parseObject(first.getToolResult());
        JSONObject secondJson = JSON.parseObject(second.getToolResult());

        assertEquals("ui_1", firstJson.getString("requestId"));
        assertEquals("answer-one", firstJson.getJSONArray("answers").getJSONObject(0).getString("text"));
        assertEquals("ui_2", secondJson.getString("requestId"));
        assertEquals("answer-two", secondJson.getJSONArray("answers").getJSONObject(0).getString("text"));
        assertFalse("第二问不得挂第一问答案", secondJson.toJSONString().contains("answer-one"));
        assertEquals("ANSWERED", secondJson.getString("requestStatus"));
        assertEquals("已回答", substringAfterState(second.getResultSummary()));
    }

    @Test
    public void recordWithoutToolCallIdStillMatchesByRequestId() {
        UserInputRequestRecord record = record("ui_2", null, "第二问？", "answer-two", Instant.EPOCH);
        repository.insert(record);

        ToolReplayEntry entry = project("tool-2", "call-unrelated", "ui_2", "第二问？", Instant.EPOCH);

        JSONObject json = JSON.parseObject(entry.getToolResult());
        assertEquals("ui_2", json.getString("requestId"));
        assertEquals("answer-two", json.getJSONArray("answers").getJSONObject(0).getString("text"));
    }

    @Test
    public void unmatchedToolFallsBackWithoutBorrowingAnotherAnswer() {
        repository.insert(record("ui_1", "call-1", "第一问？", "answer-one", Instant.EPOCH));

        ToolReplayEntry entry = project("tool-2", "call-unknown", "ui-unmatched", "第二问？", Instant.EPOCH.plusSeconds(60));

        assertNotNull(entry.getToolResult());
        assertFalse(entry.getToolResult().contains("answer-one"));
        assertFalse(entry.getToolResult().contains("\"answers\""));
        JSONObject json = JSON.parseObject(entry.getToolResult());
        assertEquals("ui-unmatched", json.getString("requestId"));
    }

    @Test
    public void missingRepositoryFallsBackToDefault() {
        AskUserReplayProjector withoutRepository = new AskUserReplayProjector(new DefaultToolReplayProjector());
        ToolInvocationLedgerEntity tool = tool("tool-1", "call-1", "ui_1", "第一问？", Instant.EPOCH);

        ToolReplayEntry entry = withoutRepository.project(ReplayProjectorTestSupport.view(tool), 1);

        assertNotNull(entry.getToolResult());
        assertTrue(entry.getToolResult().contains("ui_1"));
    }

    private String substringAfterState(String summary) {
        int index = summary == null ? -1 : summary.lastIndexOf('·');
        return index < 0 ? "" : summary.substring(index + 1).trim();
    }

    private ToolReplayEntry project(String toolInvocationId, String toolCallId, String requestId,
                                    String question, Instant createdAt) {
        return projector.project(ReplayProjectorTestSupport.view(
                tool(toolInvocationId, toolCallId, requestId, question, createdAt)), 1);
    }

    private ToolInvocationLedgerEntity tool(String toolInvocationId, String toolCallId, String requestId,
                                            String question, Instant createdAt) {
        String result = "{\"requestId\":\"" + requestId + "\",\"kind\":\"QUESTION\","
                + "\"questions\":[" + questions(question) + "]}";
        ToolInvocationLedgerEntity tool = ReplayProjectorTestSupport.tool(toolInvocationId, "run-1", toolCallId,
                "ask_user", "WAITING_USER_INPUT",
                ReplayProjectorTestSupport.request("ask_user", "{\"question\":\"" + question + "\"}"),
                ReplayProjectorTestSupport.response(result, "已向用户提问"));
        tool.setStartedAt(createdAt);
        tool.setFinishedAt(createdAt);
        return tool;
    }

    private UserInputRequestRecord record(String requestId, String toolCallId, String question,
                                          String answerText, Instant createdAt) {
        UserInputRequestRecord record = new UserInputRequestRecord();
        record.setRequestId(requestId);
        record.setRunId("run-1");
        record.setSessionId("session-1");
        record.setUserId("user-a");
        record.setToolCallId(toolCallId);
        record.setKind("QUESTION");
        record.setQuestion(question);
        record.setQuestionsJson("[" + questions(question) + "]");
        record.setOptionsJson("[{\"id\":\"opt_1\",\"label\":\"选项一\"}]");
        record.setAllowFreeText(true);
        record.setStatus(UserInputRequestStatuses.ANSWERED);
        record.setAnswersJson("[{\"questionId\":\"q1\",\"text\":\"" + answerText + "\"}]");
        record.setAnsweredAt(createdAt.plusSeconds(5));
        record.setCreatedAt(createdAt);
        return record;
    }

    private String questions(String question) {
        return "{\"id\":\"q1\",\"question\":\"" + question + "\","
                + "\"options\":[{\"id\":\"opt_1\",\"label\":\"选项一\"}],"
                + "\"multiSelect\":false,\"allowOther\":true}";
    }
}
