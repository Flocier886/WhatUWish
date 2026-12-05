package com.flocier.test.domain.userinput;

import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.replay.CancelledReplayEntry;
import com.flocier.domain.agent.ledger.model.replay.LlmReplayEntry;
import com.flocier.domain.agent.ledger.model.replay.ReplayEntryMetadata;
import com.flocier.domain.agent.ledger.model.replay.RunReplayTimeline;
import com.flocier.domain.agent.runtime.event.LlmResponsePayload;
import com.flocier.domain.agent.runtime.event.RunWaitingUserInputPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.RuntimeReplayEventMapper;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestStatuses;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryUserInputRequestRepository;
import com.alibaba.fastjson.JSON;
import org.junit.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Instant;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** 等待事件 payload 只增不改：HITL 带问题快照，无记录时保持桌面语义。 */
public class UserInputWaitingEventTest {

    private static final String OPTIONS = "[{\"id\":\"opt_1\",\"label\":\"按注册时间\","
            + "\"description\":\"以账号创建时间为准\"}]";

    @Test
    public void liveWaitingEventCarriesQuestionSnapshot() {
        InMemoryUserInputRequestRepository repository = new InMemoryUserInputRequestRepository();
        repository.insert(record("ui_1"));
        RuntimeEventMapper mapper = new RuntimeEventMapper();
        ReflectionTestUtils.setField(mapper, "hitlEnabled", true);
        ReflectionTestUtils.setField(mapper, "userInputRequestRepository", repository);

        RuntimeEventDraft draft = mapper.runFinished(run(), List.of(), null);

        assertEquals(RuntimeEventType.RUN_WAITING_USER_INPUT, draft.getEventType());
        RunWaitingUserInputPayload payload = (RunWaitingUserInputPayload) draft.getPayload();
        assertEquals("等待用户回答", payload.getMessage());
        assertEquals("ui_1", payload.getRequestId());
        assertEquals("QUESTION", payload.getKind());
        assertEquals("用什么口径？", payload.getQuestion());
        assertEquals(1, payload.getOptions().size());
        assertEquals("按注册时间", payload.getOptions().get(0).get("label"));
        assertEquals(Boolean.TRUE, payload.getAllowFreeText());
        assertEquals("2026-12-01T12:00:00Z", payload.getExpiresAt());
    }

    @Test
    public void desktopWaitingWithoutRecordKeepsLegacyPayload() {
        RuntimeEventMapper mapper = new RuntimeEventMapper();
        ReflectionTestUtils.setField(mapper, "hitlEnabled", true);
        ReflectionTestUtils.setField(mapper, "userInputRequestRepository",
                new InMemoryUserInputRequestRepository());

        RunWaitingUserInputPayload payload = (RunWaitingUserInputPayload)
                mapper.runFinished(run(), List.of(), null).getPayload();

        assertEquals("等待用户完成桌面操作", payload.getMessage());
        assertNull(payload.getRequestId());
    }

    @Test
    public void replayFallbackAlsoCarriesQuestionSnapshot() {
        InMemoryUserInputRequestRepository repository = new InMemoryUserInputRequestRepository();
        repository.insert(record("ui_1"));
        RuntimeReplayEventMapper mapper = new RuntimeReplayEventMapper();
        ReflectionTestUtils.setField(mapper, "hitlEnabled", true);
        ReflectionTestUtils.setField(mapper, "userInputRequestRepository", repository);

        List<RuntimeEvent> events = mapper.project(run(), null).getEvents();

        assertEquals(1, events.size());
        assertEquals(RuntimeEventType.RUN_WAITING_USER_INPUT, events.get(0).getEventType());
        RunWaitingUserInputPayload payload = (RunWaitingUserInputPayload) events.get(0).getPayload();
        assertEquals("ui_1", payload.getRequestId());
        assertTrue(payload.getQuestion().contains("口径"));
    }

    @Test
    public void cancelledReplayKeepsWaitingSnapshotBeforeCancelled() {
        InMemoryUserInputRequestRepository repository = new InMemoryUserInputRequestRepository();
        UserInputRequestRecord stored = record("ui_1");
        stored.setStatus(UserInputRequestStatuses.CANCELLED);
        repository.insert(stored);
        RuntimeReplayEventMapper mapper = new RuntimeReplayEventMapper();
        ReflectionTestUtils.setField(mapper, "hitlEnabled", true);
        ReflectionTestUtils.setField(mapper, "userInputRequestRepository", repository);

        List<RuntimeEvent> events = mapper.project(cancelledRun(), null).getEvents();

        assertEquals(2, events.size());
        assertEquals(RuntimeEventType.RUN_WAITING_USER_INPUT, events.get(0).getEventType());
        assertEquals(RuntimeEventType.RUN_CANCELLED, events.get(1).getEventType());
        assertEquals(1, events.get(0).getSequence());
        assertEquals(2, events.get(1).getSequence());
        RunWaitingUserInputPayload payload = (RunWaitingUserInputPayload) events.get(0).getPayload();
        assertEquals("ui_1", payload.getRequestId());
        assertEquals("QUESTION", payload.getKind());
        assertEquals("用什么口径？", payload.getQuestion());
        assertEquals("按注册时间", payload.getOptions().get(0).get("label"));
        assertEquals(Boolean.TRUE, payload.getAllowFreeText());
    }

    @Test
    public void cancelledReplayWithoutHitlRequestKeepsDesktopSemantics() {
        RuntimeReplayEventMapper mapper = new RuntimeReplayEventMapper();
        ReflectionTestUtils.setField(mapper, "hitlEnabled", true);
        ReflectionTestUtils.setField(mapper, "userInputRequestRepository",
                new InMemoryUserInputRequestRepository());

        List<RuntimeEvent> events = mapper.project(cancelledRun(), null).getEvents();

        assertEquals(1, events.size());
        assertEquals(RuntimeEventType.RUN_CANCELLED, events.get(0).getEventType());
    }

    @Test
    public void cancelledReplayDoesNotExposeInternalPlaceholder() {
        RuntimeReplayEventMapper mapper = new RuntimeReplayEventMapper();
        ReflectionTestUtils.setField(mapper, "hitlEnabled", true);
        ReflectionTestUtils.setField(mapper, "userInputRequestRepository",
                new InMemoryUserInputRequestRepository());
        RunReplayTimeline timeline = RunReplayTimeline.builder().sessionId("session-1").runId("run-1")
                .entries(List.of(
                        new LlmReplayEntry(metadata("llm-1", 1), "llm-1", 1, "model", "react", null),
                        new CancelledReplayEntry(metadata("cancel-1", 2), "运行已由用户停止")))
                .build();

        var projection = mapper.project(cancelledRun(), timeline);
        List<RuntimeEvent> events = projection.getEvents();

        assertEquals(RuntimeEventType.LLM_RESPONSE, events.get(0).getEventType());
        assertEquals("", ((LlmResponsePayload) events.get(0).getPayload()).getText());
        assertTrue(projection.isDataIncomplete());
        assertTrue(events.stream().noneMatch(event -> JSON.toJSONString(event.getPayload())
                .contains("历史记录未保存可展示的模型文本")));
    }

    private ReplayEntryMetadata metadata(String eventId, int sequence) {
        return new ReplayEntryMetadata(eventId, sequence, Instant.EPOCH, "run-1", false);
    }

    private RunLedgerEntity cancelledRun() {
        return RunLedgerEntity.builder().runId("run-1").sessionId("session-1").requestId("request-1")
                .agentId("react-runtime").userId("user-a").status("CANCELLED")
                .startedAt(Instant.EPOCH).finishedAt(Instant.EPOCH).build();
    }

    private UserInputRequestRecord record(String requestId) {
        UserInputRequestRecord record = new UserInputRequestRecord();
        record.setRequestId(requestId);
        record.setRunId("run-1");
        record.setSessionId("session-1");
        record.setUserId("user-a");
        record.setToolCallId("call-1");
        record.setKind("QUESTION");
        record.setQuestion("用什么口径？");
        record.setOptionsJson(OPTIONS);
        record.setAllowFreeText(true);
        record.setStatus(UserInputRequestStatuses.PENDING);
        record.setExpiresAt(Instant.parse("2026-12-01T12:00:00Z"));
        record.setCreatedAt(Instant.EPOCH);
        return record;
    }

    private RunLedgerEntity run() {
        return RunLedgerEntity.builder().runId("run-1").sessionId("session-1").requestId("request-1")
                .agentId("react-runtime").userId("user-a").status("WAITING_USER_INPUT")
                .startedAt(Instant.EPOCH).finishedAt(Instant.EPOCH).build();
    }
}
