package com.flocier.infrastructure.adapter.repository.inmemory;

import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerStats;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CopyOnWriteArrayList;

@Repository
@ConditionalOnProperty(prefix = "ledger.persistence", name = "type", havingValue = "memory", matchIfMissing = true)
public class InMemoryRunLedgerRepository implements IRunLedgerRepository {

    private final CopyOnWriteArrayList<RunLedgerEntity> storage = new CopyOnWriteArrayList<>();

    @Override
    public void save(RunLedgerEntity entity) {
        storage.add(entity);
    }

    @Override
    public void update(RunLedgerEntity entity) {
        if (entity == null || entity.getRunId() == null) {
            return;
        }
        for (int i = 0; i < storage.size(); i++) {
            if (entity.getRunId().equals(storage.get(i).getRunId())) {
                storage.set(i, entity);
                return;
            }
        }
        storage.add(entity);
    }

    @Override
    public Optional<RunLedgerEntity> findByRunId(String runId) {
        if (runId == null || runId.isBlank()) {
            return Optional.empty();
        }
        return storage.stream().filter(item -> runId.equals(item.getRunId())).findFirst();
    }

    @Override
    public Optional<RunLedgerEntity> findByRequestId(String requestId) {
        if (requestId == null || requestId.isBlank()) {
            return Optional.empty();
        }
        return storage.stream().filter(item -> requestId.equals(item.getRequestId())).findFirst();
    }

    @Override
    public Optional<RunLedgerEntity> findByIdempotencyKey(String idempotencyKey) {
        if (idempotencyKey == null || idempotencyKey.isBlank()) {
            return Optional.empty();
        }
        return storage.stream().filter(item -> idempotencyKey.equals(item.getIdempotencyKey())).findFirst();
    }

    @Override
    public List<RunLedgerEntity> findBySessionId(String sessionId, Instant cursorStartedAt, String cursorRunId,
                                                 Integer limit) {
        return storage.stream()
                .filter(item -> sessionId == null || sessionId.equals(item.getSessionId()))
                .filter(item -> afterCursor(item, cursorStartedAt, cursorRunId))
                .sorted(RUN_ORDER)
                .limit(normalizeLimit(limit))
                .collect(ArrayList::new, ArrayList::add, ArrayList::addAll);
    }

    @Override
    public List<RunLedgerEntity> findActiveBySessionId(String sessionId, Instant cursorStartedAt, String cursorRunId,
                                                       Integer limit) {
        return storage.stream()
                .filter(item -> sessionId == null || sessionId.equals(item.getSessionId()))
                .filter(item -> item.getSupersededAt() == null)
                .filter(item -> afterCursor(item, cursorStartedAt, cursorRunId))
                .sorted(RUN_ORDER)
                .limit(normalizeLimit(limit))
                .collect(ArrayList::new, ArrayList::add, ArrayList::addAll);
    }

    /** 与 SQL 一致：开始时间倒序 + Run 标识倒序。 */
    private static final Comparator<RunLedgerEntity> RUN_ORDER =
            Comparator.comparing(RunLedgerEntity::getStartedAt, Comparator.nullsLast(Comparator.reverseOrder()))
                    .thenComparing(RunLedgerEntity::getRunId, Comparator.nullsLast(Comparator.reverseOrder()));

    /** 键集语义：只保留严格位于游标之后的记录。 */
    private boolean afterCursor(RunLedgerEntity item, Instant cursorStartedAt, String cursorRunId) {
        if (cursorStartedAt == null || cursorRunId == null) {
            return true;
        }
        Instant startedAt = item.getStartedAt();
        if (startedAt == null) {
            return false;
        }
        int comparison = startedAt.compareTo(cursorStartedAt);
        return comparison < 0 || (comparison == 0 && item.getRunId() != null
                && item.getRunId().compareTo(cursorRunId) < 0);
    }

    @Override
    public RunLedgerStats countBySessionId(String sessionId) {
        return RunLedgerStats.fromRuns(findActiveBySessionId(sessionId, Integer.MAX_VALUE));
    }

    @Override
    public List<RunLedgerEntity> findByTraceId(String traceId, Integer limit) {
        return storage.stream()
                .filter(item -> traceId == null || traceId.equals(item.getTraceId()))
                .sorted(Comparator.comparing(RunLedgerEntity::getStartedAt, Comparator.nullsLast(Comparator.naturalOrder())))
                .limit(normalizeLimit(limit))
                .collect(ArrayList::new, ArrayList::add, ArrayList::addAll);
    }

    private int normalizeLimit(Integer limit) {
        return limit == null || limit <= 0 ? 100 : limit;
    }
}
