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
    public synchronized void update(SessionLedgerEntity entity) {
        if (entity == null || entity.getSessionId() == null) {
            return;
        }
        for (int i = 0; i < storage.size(); i++) {
            if (entity.getSessionId().equals(storage.get(i).getSessionId())) {
                // 全字段更新不得把 GREATEST 回写过的高水位覆盖成 null/更小值。
                entity.setEventSeq(watermark(storage.get(i).getEventSeq(), entity.getEventSeq()));
                storage.set(i, entity);
                return;
            }
        }
        storage.add(entity);
    }

    @Override
    public long findEventSeq(String sessionId) {
        return findBySessionId(sessionId)
                .map(SessionLedgerEntity::getEventSeq)
                .filter(value -> value != null && value > 0L)
                .orElse(0L);
    }

    @Override
    public synchronized void bumpEventSeq(String sessionId, long eventSeq) {
        if (sessionId == null || sessionId.isBlank() || eventSeq <= 0L) {
            return;
        }
        String normalized = sessionId.trim();
        for (int i = 0; i < storage.size(); i++) {
            if (normalized.equals(storage.get(i).getSessionId())) {
                SessionLedgerEntity existing = storage.get(i);
                existing.setEventSeq(watermark(existing.getEventSeq(), eventSeq));
                return;
            }
        }
    }

    private Long watermark(Long current, Long candidate) {
        long safeCurrent = current == null ? 0L : Math.max(current, 0L);
        long safeCandidate = candidate == null ? 0L : Math.max(candidate, 0L);
        return Math.max(safeCurrent, safeCandidate);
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

    @Override
    public Optional<SessionLedgerEntity> findLifecycleBySessionId(String sessionId) {
        return findBySessionId(sessionId);
    }

    @Override
    public Optional<SessionLedgerEntity> findLifecycleBySessionIdForUpdate(String sessionId) {
        return findBySessionId(sessionId);
    }

    @Override
    public List<SessionLedgerEntity> findSessionsByUser(String userId, String query, boolean archived,
                                                        Instant cursorActiveAt, Boolean cursorPinned,
                                                        String cursorSessionId, Integer limit) {
        return lifecycle(storage.stream().filter(item -> userId != null && userId.equals(item.getUserId())),
                query, archived, cursorActiveAt, cursorPinned, cursorSessionId, limit);
    }

    @Override
    public List<SessionLedgerEntity> findLegacySessions(String query, boolean archived, Instant cursorActiveAt,
                                                        Boolean cursorPinned, String cursorSessionId, Integer limit) {
        return lifecycle(storage.stream().filter(item -> item.getUserId() == null || item.getUserId().isBlank()),
                query, archived, cursorActiveAt, cursorPinned, cursorSessionId, limit);
    }

    @Override
    public void updateLifecycle(SessionLedgerEntity entity) {
        update(entity);
    }

    /** 与 SQL 对齐：deleted_at IS NULL + archived 过滤 + 标题/最近问题搜索 + 置顶游标。 */
    private List<SessionLedgerEntity> lifecycle(java.util.stream.Stream<SessionLedgerEntity> stream, String query,
                                                boolean archived, Instant cursorActiveAt, Boolean cursorPinned,
                                                String cursorSessionId, Integer limit) {
        String needle = query == null ? null : query.toLowerCase(java.util.Locale.ROOT);
        return stream
                .filter(item -> item.getDeletedAt() == null)
                .filter(item -> Boolean.TRUE.equals(item.getArchived()) == archived)
                .filter(item -> needle == null || needle.isBlank() || matches(item, needle))
                .filter(item -> afterLifecycleCursor(item, cursorActiveAt, cursorPinned, cursorSessionId))
                .sorted(Comparator.comparing((SessionLedgerEntity item) -> Boolean.TRUE.equals(item.getPinned()))
                                .reversed()
                        .thenComparing(SessionLedgerEntity::getLastActiveAt,
                                Comparator.nullsLast(Comparator.reverseOrder()))
                        .thenComparing(SessionLedgerEntity::getSessionId,
                                Comparator.nullsLast(Comparator.reverseOrder())))
                .limit(limit == null || limit <= 0 ? 50 : limit)
                .collect(ArrayList::new, ArrayList::add, ArrayList::addAll);
    }

    private boolean matches(SessionLedgerEntity item, String needle) {
        return contains(item.getTitle(), needle) || contains(item.getLatestQueryText(), needle);
    }

    private boolean contains(String value, String needle) {
        return value != null && value.toLowerCase(java.util.Locale.ROOT).contains(needle);
    }

    private boolean afterLifecycleCursor(SessionLedgerEntity item, Instant cursorActiveAt, Boolean cursorPinned,
                                         String cursorSessionId) {
        if (cursorActiveAt == null || cursorSessionId == null || cursorPinned == null) {
            return true;
        }
        boolean pinned = Boolean.TRUE.equals(item.getPinned());
        if (pinned != cursorPinned) {
            return cursorPinned && !pinned;
        }
        Instant activeAt = item.getLastActiveAt();
        if (activeAt == null) {
            return false;
        }
        int comparison = activeAt.compareTo(cursorActiveAt);
        return comparison < 0 || (comparison == 0 && item.getSessionId() != null
                && item.getSessionId().compareTo(cursorSessionId) < 0);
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
