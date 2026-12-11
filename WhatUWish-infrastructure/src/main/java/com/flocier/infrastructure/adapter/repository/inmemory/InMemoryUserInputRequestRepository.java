package com.flocier.infrastructure.adapter.repository.inmemory;

import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRepository;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestStatuses;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

@Repository
@ConditionalOnProperty(prefix = "ledger.persistence", name = "type", havingValue = "memory", matchIfMissing = true)
public class InMemoryUserInputRequestRepository implements UserInputRequestRepository {
    private final Map<String, UserInputRequestRecord> records = new ConcurrentHashMap<>();

    @Override public void insert(UserInputRequestRecord record) {
        if (records.putIfAbsent(record.getRequestId(), record) != null) {
            throw new IllegalStateException("user input request already exists");
        }
    }

    @Override public Optional<UserInputRequestRecord> findByRequestId(String requestId) {
        return Optional.ofNullable(records.get(requestId));
    }

    @Override public Optional<UserInputRequestRecord> findByResumeRequestId(String resumeRequestId) {
        return records.values().stream()
                .filter(row -> resumeRequestId != null && resumeRequestId.equals(row.getResumeRequestId()))
                .findFirst();
    }

    @Override public List<UserInputRequestRecord> listByRunId(String runId) {
        List<UserInputRequestRecord> rows = new ArrayList<>(records.values().stream()
                .filter(row -> runId != null && runId.equals(row.getRunId())).toList());
        rows.sort(Comparator.comparing(UserInputRequestRecord::getCreatedAt,
                        Comparator.nullsFirst(Comparator.naturalOrder()))
                .thenComparing(UserInputRequestRecord::getRequestId));
        return rows;
    }

    @Override public List<UserInputRequestRecord> listPendingBySessionId(String sessionId) {
        Instant now = Instant.now();
        List<UserInputRequestRecord> rows = new ArrayList<>(records.values().stream()
                .filter(row -> sessionId != null && sessionId.equals(row.getSessionId()))
                .filter(row -> UserInputRequestStatuses.PENDING.equals(row.getStatus()))
                // expiresAt 为 NULL 表示不过期；与 casAnswerPending 的语义保持一致。
                .filter(row -> row.getExpiresAt() == null || row.getExpiresAt().isAfter(now))
                .toList());
        rows.sort(Comparator.comparing(UserInputRequestRecord::getCreatedAt,
                        Comparator.nullsFirst(Comparator.naturalOrder()))
                .thenComparing(UserInputRequestRecord::getRequestId));
        return rows;
    }

    @Override public synchronized boolean casAnswerPending(String requestId, String answerOptionId,
                                                           String answerText, String answersJson,
                                                           String resumeRequestId, Instant answeredAt) {
        UserInputRequestRecord row = records.get(requestId);
        if (row == null || !UserInputRequestStatuses.PENDING.equals(row.getStatus()) || expired(row, answeredAt)) {
            return false;
        }
        row.setAnswerOptionId(answerOptionId);
        row.setAnswerText(answerText);
        row.setAnswersJson(answersJson);
        row.setResumeRequestId(resumeRequestId);
        row.setAnsweredAt(answeredAt);
        row.setStatus(UserInputRequestStatuses.ANSWERED);
        return true;
    }

    @Override public synchronized boolean casClaimResume(String requestId, String resumeRunId) {
        UserInputRequestRecord row = records.get(requestId);
        if (row == null || !UserInputRequestStatuses.ANSWERED.equals(row.getStatus())
                || row.getResumeRunId() != null) {
            return false;
        }
        row.setResumeRunId(resumeRunId);
        return true;
    }

    @Override public synchronized boolean casReleaseResumeClaim(String requestId, String resumeRunId) {
        UserInputRequestRecord row = records.get(requestId);
        if (row == null || !UserInputRequestStatuses.ANSWERED.equals(row.getStatus())
                || resumeRunId == null || !resumeRunId.equals(row.getResumeRunId())) {
            return false;
        }
        row.setResumeRunId(null);
        return true;
    }

    @Override public synchronized boolean casExpire(String requestId) {
        UserInputRequestRecord row = records.get(requestId);
        if (row == null || !UserInputRequestStatuses.PENDING.equals(row.getStatus()) || !expired(row, Instant.now())) {
            return false;
        }
        row.setStatus(UserInputRequestStatuses.EXPIRED);
        return true;
    }

    @Override public synchronized boolean casCancelByRunId(String runId) {
        boolean changed = false;
        for (UserInputRequestRecord row : records.values()) {
            if (!runId.equals(row.getRunId()) || row.getResumeRunId() != null) continue;
            if (UserInputRequestStatuses.PENDING.equals(row.getStatus())
                    || UserInputRequestStatuses.ANSWERED.equals(row.getStatus())
                    || UserInputRequestStatuses.EXPIRED.equals(row.getStatus())) {
                row.setStatus(UserInputRequestStatuses.CANCELLED);
                changed = true;
            }
        }
        return changed;
    }

    private boolean expired(UserInputRequestRecord row, Instant now) {
        return row.getExpiresAt() != null && !row.getExpiresAt().isAfter(now);
    }
}
