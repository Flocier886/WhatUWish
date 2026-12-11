package com.flocier.infrastructure.adapter.repository.mysql;

import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRepository;
import com.flocier.infrastructure.dao.IUserInputRequestDao;
import com.flocier.infrastructure.dao.po.UserInputRequestPO;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Optional;

@Repository
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "ledger.persistence", name = "type", havingValue = "mysql")
public class UserInputRequestAdapter implements UserInputRequestRepository {
    private final IUserInputRequestDao dao;

    @Override public void insert(UserInputRequestRecord record) { dao.insert(copy(record)); }

    @Override public Optional<UserInputRequestRecord> findByRequestId(String requestId) {
        return Optional.ofNullable(dao.selectByRequestId(requestId)).map(this::toRecord);
    }

    @Override public Optional<UserInputRequestRecord> findByResumeRequestId(String resumeRequestId) {
        return Optional.ofNullable(dao.selectByResumeRequestId(resumeRequestId)).map(this::toRecord);
    }

    @Override public List<UserInputRequestRecord> listByRunId(String runId) {
        return dao.selectByRunId(runId).stream().map(this::toRecord).toList();
    }

    @Override public List<UserInputRequestRecord> listPendingBySessionId(String sessionId) {
        return dao.selectPendingBySessionId(sessionId).stream().map(this::toRecord).toList();
    }

    @Override public boolean casAnswerPending(String requestId, String answerOptionId, String answerText,
                                              String answersJson, String resumeRequestId, Instant answeredAt) {
        return dao.casAnswerPending(requestId, answerOptionId, answerText, answersJson, resumeRequestId,
                local(answeredAt), LocalDateTime.now()) == 1;
    }

    @Override public boolean casClaimResume(String requestId, String resumeRunId) {
        return dao.casClaimResume(requestId, resumeRunId) == 1;
    }

    @Override public boolean casReleaseResumeClaim(String requestId, String resumeRunId) {
        return dao.casReleaseResumeClaim(requestId, resumeRunId) == 1;
    }

    @Override public boolean casExpire(String requestId) {
        return dao.casExpire(requestId, LocalDateTime.now()) == 1;
    }

    @Override public boolean casCancelByRunId(String runId) {
        return dao.casCancelByRunId(runId) > 0;
    }

    private UserInputRequestPO copy(UserInputRequestRecord source) {
        UserInputRequestPO row = new UserInputRequestPO();
        row.setRequestId(source.getRequestId());
        row.setRunId(source.getRunId());
        row.setSessionId(source.getSessionId());
        row.setUserId(source.getUserId());
        row.setToolCallId(source.getToolCallId());
        row.setKind(source.getKind());
        row.setQuestion(source.getQuestion());
        row.setOptionsJson(source.getOptionsJson());
        row.setQuestionsJson(source.getQuestionsJson());
        row.setAllowFreeText(source.getAllowFreeText());
        row.setStatus(source.getStatus());
        row.setAnswerOptionId(source.getAnswerOptionId());
        row.setAnswerText(source.getAnswerText());
        row.setAnswersJson(source.getAnswersJson());
        row.setResumeRequestId(source.getResumeRequestId());
        row.setResumeRunId(source.getResumeRunId());
        row.setExpiresAt(local(source.getExpiresAt()));
        row.setCreatedAt(local(source.getCreatedAt()));
        row.setAnsweredAt(local(source.getAnsweredAt()));
        return row;
    }

    private UserInputRequestRecord toRecord(UserInputRequestPO row) {
        UserInputRequestRecord record = new UserInputRequestRecord();
        record.setRequestId(row.getRequestId());
        record.setRunId(row.getRunId());
        record.setSessionId(row.getSessionId());
        record.setUserId(row.getUserId());
        record.setToolCallId(row.getToolCallId());
        record.setKind(row.getKind());
        record.setQuestion(row.getQuestion());
        record.setOptionsJson(row.getOptionsJson());
        record.setQuestionsJson(row.getQuestionsJson());
        record.setAllowFreeText(row.getAllowFreeText());
        record.setStatus(row.getStatus());
        record.setAnswerOptionId(row.getAnswerOptionId());
        record.setAnswerText(row.getAnswerText());
        record.setAnswersJson(row.getAnswersJson());
        record.setResumeRequestId(row.getResumeRequestId());
        record.setResumeRunId(row.getResumeRunId());
        record.setExpiresAt(instant(row.getExpiresAt()));
        record.setCreatedAt(instant(row.getCreatedAt()));
        record.setAnsweredAt(instant(row.getAnsweredAt()));
        return record;
    }

    private LocalDateTime local(Instant value) {
        return value == null ? null : LocalDateTime.ofInstant(value, ZoneId.systemDefault());
    }

    private Instant instant(LocalDateTime value) {
        return value == null ? null : value.atZone(ZoneId.systemDefault()).toInstant();
    }
}
