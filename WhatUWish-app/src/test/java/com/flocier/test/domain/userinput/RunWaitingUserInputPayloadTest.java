package com.flocier.test.domain.userinput;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.runtime.event.RunWaitingUserInputPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.RuntimeReplayEventMapper;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestStatuses;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryUserInputRequestRepository;
import org.junit.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Instant;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** T-20261212-146：HITL 快照字段、旧单题兼容与多问选择口径。 */
public class RunWaitingUserInputPayloadTest {

    private static final String MULTI_QUESTIONS = "[{\"id\":\"q1\",\"header\":\"口径\","
            + "\"question\":\"按什么口径？\",\"options\":[{\"id\":\"by-product\",\"label\":\"按产品线\"}],"
            + "\"multiSelect\":true,\"allowOther\":true},"
            + "{\"id\":\"q2\",\"question\":\"要哪些字段？\",\"options\":["
            + "{\"id\":\"name\",\"label\":\"名称\"},{\"id\":\"time\",\"label\":\"时间\"}],"
            + "\"multiSelect\":false,\"allowOther\":false}]";
    private static final String MULTI_ANSWERS = "[{\"questionId\":\"q1\",\"optionIds\":[\"by-product\"],"
            + "\"text\":\"再补客户维度\"},{\"questionId\":\"q2\",\"optionIds\":[\"name\",\"time\"]}]";

    @Test
    public void multiQuestionRecordCarriesQuestionsAnswersAndLifecycle() {
        UserInputRequestRecord record = record("ui_1", "call-1", Instant.EPOCH);
        record.setQuestionsJson(MULTI_QUESTIONS);
        record.setAnswersJson(MULTI_ANSWERS);
        record.setStatus(UserInputRequestStatuses.ANSWERED);
        record.setAnsweredAt(Instant.parse("2026-12-01T12:00:00Z"));
        record.setResumeRequestId("resume-1");
        record.setResumeRunId("run-resumed");

        RunWaitingUserInputPayload payload = RunWaitingUserInputPayload.from(record);

        assertEquals("WAITING_USER_INPUT", payload.getStatus());
        assertEquals("ANSWERED", payload.getRequestStatus());
        assertEquals("2026-12-01T12:00:00Z", payload.getAnsweredAt());
        assertEquals("resume-1", payload.getResumeRequestId());
        assertEquals("run-resumed", payload.getResumeRunId());
        assertEquals(2, payload.getQuestions().size());
        assertEquals("口径", payload.getQuestions().get(0).get("header"));
        assertEquals(Boolean.TRUE, payload.getQuestions().get(0).get("multiSelect"));
        assertEquals(Boolean.FALSE, payload.getQuestions().get(1).get("allowOther"));
        assertEquals(2, payload.getAnswers().size());
        assertEquals("q1", payload.getAnswers().get(0).get("questionId"));
        assertEquals(List.of("by-product"), payload.getAnswers().get(0).get("optionIds"));
        assertEquals("再补客户维度", payload.getAnswers().get(0).get("text"));
        // legacy 字段继续存在，旧客户端仍可读第一题。
        assertEquals("用什么口径？", payload.getQuestion());
        assertEquals("按注册时间", payload.getOptions().get(0).get("label"));
    }

    @Test
    public void legacyAnswerColumnsAreSynthesizedForOldRecords() {
        UserInputRequestRecord record = record("ui_old", "call-old", Instant.EPOCH);
        record.setStatus(UserInputRequestStatuses.ANSWERED);
        record.setAnswerOptionId("opt_1");
        record.setAnswerText("补充说明");
        record.setAnsweredAt(Instant.parse("2026-12-02T08:00:00Z"));

        RunWaitingUserInputPayload payload = RunWaitingUserInputPayload.from(record);

        assertEquals(1, payload.getQuestions().size());
        assertEquals("q1", payload.getQuestions().get(0).get("id"));
        assertEquals(1, payload.getAnswers().size());
        assertEquals("q1", payload.getAnswers().get(0).get("questionId"));
        assertEquals(List.of("opt_1"), payload.getAnswers().get(0).get("optionIds"));
        assertEquals("补充说明", payload.getAnswers().get(0).get("text"));
    }

    @Test
    public void malformedJsonDegradesToEmptyWithoutThrowing() {
        UserInputRequestRecord record = record("ui_bad", "call-bad", Instant.EPOCH);
        record.setQuestionsJson("{not-json");
        record.setAnswersJson("also-not-json");
        record.setStatus(UserInputRequestStatuses.PENDING);

        RunWaitingUserInputPayload payload = RunWaitingUserInputPayload.from(record);

        assertTrue(payload.getQuestions().isEmpty());
        assertTrue(payload.getAnswers().isEmpty());
        assertEquals("PENDING", payload.getRequestStatus());
        assertEquals("用什么口径？", payload.getQuestion());
    }

    @Test
    public void latestPendingRecordIsSelectedInsteadOfFirstAnswer() {
        UserInputRequestRecord first = record("ui_1", "call-1", Instant.EPOCH);
        first.setAnswersJson(MULTI_ANSWERS);
        first.setStatus(UserInputRequestStatuses.ANSWERED);

        UserInputRequestRecord second = record("ui_2", "call-2", Instant.EPOCH.plusSeconds(60));
        second.setQuestion("第二问？");
        second.setStatus(UserInputRequestStatuses.PENDING);

        RunWaitingUserInputPayload payload = RunWaitingUserInputPayload.from(List.of(first, second));

        assertEquals("ui_2", payload.getRequestId());
        assertEquals("第二问？", payload.getQuestion());
        assertTrue("第一问答案不得挂到第二问", payload.getAnswers().isEmpty());
    }

    @Test
    public void latestRecordIsSelectedWhenNoPending() {
        UserInputRequestRecord first = record("ui_1", "call-1", Instant.EPOCH);
        first.setStatus(UserInputRequestStatuses.CANCELLED);
        UserInputRequestRecord second = record("ui_2", "call-2", Instant.EPOCH.plusSeconds(60));
        second.setStatus(UserInputRequestStatuses.CANCELLED);

        RunWaitingUserInputPayload payload = RunWaitingUserInputPayload.from(List.of(first, second));

        assertEquals("ui_2", payload.getRequestId());
        assertEquals("CANCELLED", payload.getRequestStatus());
    }

    @Test
    public void replayWaitingSnapshotUsesLatestPendingRecord() {
        InMemoryUserInputRequestRepository repository = new InMemoryUserInputRequestRepository();
        UserInputRequestRecord first = record("ui_1", "call-1", Instant.EPOCH);
        first.setAnswersJson(MULTI_ANSWERS);
        first.setStatus(UserInputRequestStatuses.ANSWERED);
        repository.insert(first);
        UserInputRequestRecord second = record("ui_2", "call-2", Instant.EPOCH.plusSeconds(60));
        second.setQuestion("第二问？");
        second.setStatus(UserInputRequestStatuses.PENDING);
        repository.insert(second);

        RuntimeReplayEventMapper mapper = new RuntimeReplayEventMapper();
        ReflectionTestUtils.setField(mapper, "hitlEnabled", true);
        ReflectionTestUtils.setField(mapper, "userInputRequestRepository", repository);

        RuntimeEvent waiting = mapper.project(waitingRun(), null).getEvents().stream()
                .filter(event -> event.getEventType() == RuntimeEventType.RUN_WAITING_USER_INPUT)
                .findFirst().orElseThrow();

        RunWaitingUserInputPayload payload = (RunWaitingUserInputPayload) waiting.getPayload();
        assertEquals("ui_2", payload.getRequestId());
        assertEquals("第二问？", payload.getQuestion());
        assertTrue(payload.getAnswers().isEmpty());
    }

    @Test
    public void payloadJsonRoundTripsWithOptionalSnapshotFields() {
        UserInputRequestRecord record = record("ui_1", "call-1", Instant.EPOCH);
        record.setQuestionsJson(MULTI_QUESTIONS);
        record.setAnswersJson(MULTI_ANSWERS);
        record.setStatus(UserInputRequestStatuses.ANSWERED);
        record.setAnsweredAt(Instant.parse("2026-12-01T12:00:00Z"));

        JSONObject json = JSON.parseObject(JSON.toJSONString(RunWaitingUserInputPayload.from(record)));

        assertEquals("WAITING_USER_INPUT", json.getString("status"));
        assertEquals("ANSWERED", json.getString("requestStatus"));
        assertFalse(json.getJSONArray("questions").isEmpty());
        assertFalse(json.getJSONArray("answers").isEmpty());
        assertEquals("用什么口径？", json.getString("question"));
        JSONArray answers = json.getJSONArray("answers");
        assertEquals("q1", answers.getJSONObject(0).getString("questionId"));
        assertNull(json.get("resumeRunId"));
    }

    private UserInputRequestRecord record(String requestId, String toolCallId, Instant createdAt) {
        UserInputRequestRecord record = new UserInputRequestRecord();
        record.setRequestId(requestId);
        record.setRunId("run-1");
        record.setSessionId("session-1");
        record.setUserId("user-a");
        record.setToolCallId(toolCallId);
        record.setKind("QUESTION");
        record.setQuestion("用什么口径？");
        record.setOptionsJson("[{\"id\":\"opt_1\",\"label\":\"按注册时间\"}]");
        record.setAllowFreeText(true);
        record.setStatus(UserInputRequestStatuses.PENDING);
        record.setCreatedAt(createdAt);
        return record;
    }

    private RunLedgerEntity waitingRun() {
        return RunLedgerEntity.builder().runId("run-1").sessionId("session-1").requestId("request-1")
                .agentId("react-runtime").userId("user-a").status("WAITING_USER_INPUT")
                .startedAt(Instant.EPOCH).finishedAt(Instant.EPOCH).build();
    }
}
