package com.flocier.infrastructure.adapter.repository.inmemory;

import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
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
public class InMemorySessionLedgerRepository implements ISessionLedgerRepository {

    private final CopyOnWriteArrayList<SessionLedgerEntity> storage = new CopyOnWriteArrayList<>();

    @Override
    public void save(SessionLedgerEntity entity) {
        storage.add(entity);
    }

    @Override
    public void update(SessionLedgerEntity entity) {
        if (entity == null || entity.getSessionId() == null) {
            return;
        }
        for (int i = 0; i < storage.size(); i++) {
            if (entity.getSessionId().equals(storage.get(i).getSessionId())) {
                storage.set(i, entity);
                return;
            }
        }
        storage.add(entity);
    }

    @Override
    public Optional<SessionLedgerEntity> findBySessionId(String sessionId) {
        if (sessionId == null || sessionId.isBlank()) {
            return Optional.empty();
        }
        return storage.stream().filter(item -> sessionId.equals(item.getSessionId())).findFirst();
    }

    @Override
    public Optional<SessionLedgerEntity> findByIdempotencyKey(String idempotencyKey) {
        if (idempotencyKey == null || idempotencyKey.isBlank()) {
            return Optional.empty();
        }
        return storage.stream().filter(item -> idempotencyKey.equals(item.getIdempotencyKey())).findFirst();
    }

    @Override
    public List<SessionLedgerEntity> findRecentActiveSessions(Integer limit) {
        return recent(storage.stream(), null, null, limit);
    }

    @Override
    public List<SessionLedgerEntity> findRecentActiveSessionsByUser(String userId, Instant cursorActiveAt,
                                                                    String cursorSessionId, Integer limit) {
        return recent(storage.stream().filter(item -> userId != null && userId.equals(item.getUserId())),
                cursorActiveAt, cursorSessionId, limit);
    }

    @Override
    public List<SessionLedgerEntity> findLegacySessions(Instant cursorActiveAt, String cursorSessionId,
                                                        Integer limit) {
        return recent(storage.stream().filter(item -> item.getUserId() == null || item.getUserId().isBlank()),
                cursorActiveAt, cursorSessionId, limit);
    }

    private List<SessionLedgerEntity> recent(java.util.stream.Stream<SessionLedgerEntity> stream,
                                             Instant cursorActiveAt, String cursorSessionId, Integer limit) {
        return stream
                .filter(item -> afterCursor(item, cursorActiveAt, cursorSessionId))
                .sorted(Comparator.comparing(SessionLedgerEntity::getLastActiveAt,
                                Comparator.nullsLast(Comparator.reverseOrder()))
                        .thenComparing(SessionLedgerEntity::getSessionId,
                                Comparator.nullsLast(Comparator.reverseOrder())))
                .limit(limit == null || limit <= 0 ? 20 : limit)
                .collect(ArrayList::new, ArrayList::add, ArrayList::addAll);
    }

    /** 键集语义：只保留严格位于游标之后的记录。 */
    private boolean afterCursor(SessionLedgerEntity item, Instant cursorActiveAt, String cursorSessionId) {
        if (cursorActiveAt == null || cursorSessionId == null) {
            return true;
        }
        Instant activeAt = item.getLastActiveAt();
        if (activeAt == null) {
            return false;
        }
        int comparison = activeAt.compareTo(cursorActiveAt);
        return comparison < 0 || (comparison == 0 && item.getSessionId() != null
                && item.getSessionId().compareTo(cursorSessionId) < 0);
    }
}
