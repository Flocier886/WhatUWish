package com.flocier.test.domain.userinput;

import com.flocier.application.agent.userinput.UserInputAnswerCommand;
import com.flocier.application.agent.userinput.UserInputAnswerResultDTO;
import com.flocier.application.agent.userinput.UserInputApplicationService;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.agent.runtime.userinput.UserInputAnswer;
import com.flocier.domain.agent.runtime.userinput.UserInputAnswers;
import com.flocier.domain.agent.runtime.userinput.UserInputOptions;
import com.flocier.domain.agent.runtime.userinput.UserInputQuestions;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestStatuses;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryUserInputRequestRepository;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.exception.BadRequestException;
import com.flocier.types.exception.ConflictException;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** 多题回答：整体成功/整体拒绝、旧列摘要、续跑观察与旧客户端兼容。 */
public class UserInputMultiAnswerServiceTest {

    private static final String OWNER = "user-a";
    private static final List<Map<String, Object>> QUESTIONS = List.of(
            question("q1", "研究范围", "覆盖哪些来源？",
                    List.of(option("official", "仅官方文档"), option("community", "社区博客")), false, false),
            question("q2", "时间范围", "统计近多久？", List.of(), false, true),
            question("q3", "输出格式", "要哪些交付格式？",
                    List.of(option("md", "Markdown"), option("html", "HTML")), true, true));

    private InMemoryUserInputRequestRepository repository;
    private IRunLedgerRepository runs;
    private ISessionLedgerRepository sessions;
    private UserInputApplicationService service;

    @Before
    public void setUp() {
        UserRequestContext.bind(new AuthenticatedUser(OWNER, "auth", UserRole.USER));
        repository = new InMemoryUserInputRequestRepository();
        runs = mock(IRunLedgerRepository.class);
        sessions = mock(ISessionLedgerRepository.class);
        when(runs.findByRunId("run-1")).thenReturn(Optional.of(RunLedgerEntity.builder()
                .runId("run-1").sessionId("session-1").requestId("request-1").agentId("react")
                .userId(OWNER).status("WAITING_USER_INPUT").startedAt(Instant.EPOCH).build()));
        when(sessions.findBySessionId("session-1")).thenReturn(Optional.of(SessionLedgerEntity.builder()
                .sessionId("session-1").userId(OWNER).status("ACTIVE").startedAt(Instant.EPOCH)
                .lastActiveAt(Instant.EPOCH).build()));
        service = new UserInputApplicationService(repository, runs, sessions, true);
    }

    @After
    public void tearDown() {
        UserRequestContext.clear();
    }

    @Test
    public void allAnswersPersistTogetherAndLegacyColumnsKeepFirstQuestionSummary() {
        repository.insert(pending("ui_multi", QUESTIONS, Instant.now().plusSeconds(600)));

        UserInputAnswerResultDTO result = service.answer("session-1", "ui_multi",
                new UserInputAnswerCommand(null, null, validAnswers()));

        assertEquals(UserInputRequestStatuses.ANSWERED, result.status());
        assertNotNull(result.resumeRequestId());
        UserInputRequestRecord stored = repository.findByRequestId("ui_multi").orElseThrow();
        assertEquals(UserInputRequestStatuses.ANSWERED, stored.getStatus());
        assertTrue(stored.getAnswersJson().contains("q1"));
        assertTrue(stored.getAnswersJson().contains("q2"));
        assertTrue(stored.getAnswersJson().contains("q3"));
        // 旧列只投影第一题：第一题是选项题，因此 answer_text 为空。
        assertEquals("official", stored.getAnswerOptionId());
        assertNull(stored.getAnswerText());

        String observation = UserInputOptions.answerDisplay(stored);
        assertTrue(observation.contains("覆盖哪些来源？：仅官方文档"));
        assertTrue(observation.contains("统计近多久？：近 30 天"));
        assertTrue(observation.contains("要哪些交付格式？：Markdown、HTML（其他：都可）"));
    }

    @Test
    public void anyInvalidAnswerRejectsWholeSubmissionAndLeavesPending() {
        assertRejected(new UserInputAnswerCommand(null, null, List.of(
                new UserInputAnswer("q1", List.of("official"), null),
                new UserInputAnswer("q2", null, "近 30 天"))),
                UserInputAnswers.CODE_COUNT_MISMATCH);

        assertRejected(new UserInputAnswerCommand(null, null, List.of(
                new UserInputAnswer("q1", List.of("official"), null),
                new UserInputAnswer("q2", null, "近 30 天"),
                new UserInputAnswer("q4", null, "多余"))),
                UserInputAnswers.CODE_COUNT_MISMATCH);

        assertRejected(new UserInputAnswerCommand(null, null, List.of(
                new UserInputAnswer("q1", List.of("official"), null),
                new UserInputAnswer("q1", List.of("official"), null),
                new UserInputAnswer("q3", List.of("md"), null))),
                UserInputAnswers.CODE_COUNT_MISMATCH);

        assertRejected(new UserInputAnswerCommand(null, null, List.of(
                new UserInputAnswer("q1", List.of("missing"), null),
                new UserInputAnswer("q2", null, "近 30 天"),
                new UserInputAnswer("q3", List.of("md"), null))),
                UserInputAnswers.CODE_OPTION_INVALID);

        assertRejected(new UserInputAnswerCommand(null, null, List.of(
                new UserInputAnswer("q1", List.of("official"), null),
                new UserInputAnswer("q2", null, "近 30 天"),
                new UserInputAnswer("q3", List.of(), null))),
                UserInputAnswers.CODE_MISSING);

        assertRejected(new UserInputAnswerCommand(null, null, List.of(
                new UserInputAnswer("q1", List.of("official", "community"), null),
                new UserInputAnswer("q2", null, "近 30 天"),
                new UserInputAnswer("q3", List.of("md"), null))),
                UserInputAnswers.CODE_SHAPE_INVALID);

        assertRejected(new UserInputAnswerCommand(null, null, List.of(
                new UserInputAnswer("q1", List.of("official"), "额外文本"),
                new UserInputAnswer("q2", null, "近 30 天"),
                new UserInputAnswer("q3", List.of("md"), null))),
                UserInputAnswers.CODE_OTHER_NOT_ALLOWED);
    }

    @Test
    public void legacyShapeIsRejectedForMultiQuestionRecords() {
        repository.insert(pending("ui_multi", QUESTIONS, Instant.now().plusSeconds(600)));

        BadRequestException error = assertThrows(BadRequestException.class,
                () -> service.answer("session-1", "ui_multi",
                        new UserInputAnswerCommand("official", null)));

        assertEquals("USER_INPUT_ANSWERS_REQUIRED", error.getCode());
        UserInputRequestRecord stored = repository.findByRequestId("ui_multi").orElseThrow();
        assertEquals(UserInputRequestStatuses.PENDING, stored.getStatus());
        assertNull(stored.getAnswersJson());
    }

    @Test
    public void legacySingleRecordStillAnswersWithOldShape() {
        repository.insert(pendingLegacy("ui_legacy"));

        UserInputAnswerResultDTO result = service.answer("session-1", "ui_legacy",
                new UserInputAnswerCommand("opt_1", null));

        assertEquals(UserInputRequestStatuses.ANSWERED, result.status());
        UserInputRequestRecord stored = repository.findByRequestId("ui_legacy").orElseThrow();
        assertEquals("opt_1", stored.getAnswerOptionId());
        assertNull(stored.getAnswersJson());
        assertEquals("按注册时间", UserInputOptions.answerDisplay(stored));
    }

    @Test
    public void duplicateSubmissionIsIdempotentWithSameResumeRequestId() {
        repository.insert(pending("ui_multi", QUESTIONS, Instant.now().plusSeconds(600)));

        UserInputAnswerResultDTO first = service.answer("session-1", "ui_multi",
                new UserInputAnswerCommand(null, null, validAnswers()));
        UserInputAnswerResultDTO second = service.answer("session-1", "ui_multi",
                new UserInputAnswerCommand(null, null, validAnswers()));

        assertEquals(first.resumeRequestId(), second.resumeRequestId());
        assertEquals(UserInputRequestStatuses.ANSWERED, second.status());
    }

    @Test
    public void expiredAndCancelledRequestsStillConflict() {
        repository.insert(pending("ui_expired", QUESTIONS, Instant.now().minusSeconds(1)));
        ConflictException expired = assertThrows(ConflictException.class,
                () -> service.answer("session-1", "ui_expired",
                        new UserInputAnswerCommand(null, null, validAnswers())));
        assertEquals("USER_INPUT_NOT_ANSWERABLE", expired.getCode());

        InMemoryUserInputRequestRepository cancelledRepository = new InMemoryUserInputRequestRepository();
        UserInputApplicationService cancelledService = new UserInputApplicationService(
                cancelledRepository, runs, sessions, true);
        cancelledRepository.insert(pending("ui_cancelled", QUESTIONS, null));
        cancelledRepository.casCancelByRunId("run-1");
        ConflictException cancelled = assertThrows(ConflictException.class,
                () -> cancelledService.answer("session-1", "ui_cancelled",
                        new UserInputAnswerCommand(null, null, validAnswers())));
        assertEquals("USER_INPUT_NOT_ANSWERABLE", cancelled.getCode());
    }

    private void assertRejected(UserInputAnswerCommand command, String expectedCode) {
        UserInputRequestRecord record = pending("ui_reject_" + expectedCode + "_" + System.nanoTime(),
                QUESTIONS, Instant.now().plusSeconds(600));
        repository.insert(record);

        BadRequestException error = assertThrows(BadRequestException.class,
                () -> service.answer("session-1", record.getRequestId(), command));

        assertEquals(expectedCode, error.getCode());
        UserInputRequestRecord stored = repository.findByRequestId(record.getRequestId()).orElseThrow();
        assertEquals(UserInputRequestStatuses.PENDING, stored.getStatus());
        assertNull(stored.getAnswersJson());
    }

    private List<UserInputAnswer> validAnswers() {
        return List.of(
                new UserInputAnswer("q1", List.of("official"), null),
                new UserInputAnswer("q2", null, "近 30 天"),
                new UserInputAnswer("q3", List.of("md", "html"), "都可"));
    }

    private UserInputRequestRecord pending(String requestId, List<Map<String, Object>> questions,
                                           Instant expiresAt) {
        UserInputRequestRecord record = base(requestId);
        record.setQuestion(String.valueOf(questions.get(0).get("question")));
        record.setOptionsJson(UserInputOptions.toJson(
                UserInputQuestions.options(questions.get(0))));
        record.setAllowFreeText(UserInputQuestions.allowOther(questions.get(0)));
        record.setQuestionsJson(UserInputQuestions.toJson(questions));
        record.setExpiresAt(expiresAt);
        return record;
    }

    private UserInputRequestRecord pendingLegacy(String requestId) {
        UserInputRequestRecord record = base(requestId);
        record.setQuestion("用什么口径？");
        record.setOptionsJson(UserInputOptions.toJson(List.of(option("opt_1", "按注册时间"))));
        record.setAllowFreeText(true);
        record.setExpiresAt(Instant.now().plusSeconds(600));
        return record;
    }

    private UserInputRequestRecord base(String requestId) {
        UserInputRequestRecord record = new UserInputRequestRecord();
        record.setRequestId(requestId);
        record.setRunId("run-1");
        record.setSessionId("session-1");
        record.setUserId(OWNER);
        record.setToolCallId("call-1");
        record.setKind("QUESTION");
        record.setStatus(UserInputRequestStatuses.PENDING);
        record.setCreatedAt(Instant.now());
        return record;
    }

    private static Map<String, Object> question(String id, String header, String text,
                                                List<Map<String, Object>> options,
                                                boolean multiSelect, boolean allowOther) {
        Map<String, Object> question = new LinkedHashMap<>();
        question.put("id", id);
        if (header != null) question.put("header", header);
        question.put("question", text);
        question.put("options", options);
        question.put("multiSelect", multiSelect);
        question.put("allowOther", allowOther);
        return question;
    }

    private static Map<String, Object> option(String id, String label) {
        Map<String, Object> option = new LinkedHashMap<>();
        option.put("id", id);
        option.put("label", label);
        return option;
    }
}
