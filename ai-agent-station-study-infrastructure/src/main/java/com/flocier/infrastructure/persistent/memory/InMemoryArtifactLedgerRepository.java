package com.flocier.infrastructure.persistent.memory;

import com.flocier.domain.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Repository;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CopyOnWriteArrayList;

@Repository
@ConditionalOnProperty(prefix = "ledger.persistence", name = "type", havingValue = "memory", matchIfMissing = true)
public class InMemoryArtifactLedgerRepository implements IArtifactLedgerRepository {

    private final CopyOnWriteArrayList<ArtifactLedgerEntity> storage = new CopyOnWriteArrayList<>();

    @Override
    public void save(ArtifactLedgerEntity entity) {
        storage.add(entity);
    }

    @Override
    public Optional<ArtifactLedgerEntity> findByIdempotencyKey(String idempotencyKey) {
        if (idempotencyKey == null || idempotencyKey.isBlank()) {
            return Optional.empty();
        }
        return storage.stream().filter(item -> idempotencyKey.equals(item.getIdempotencyKey())).findFirst();
    }

    @Override
    public List<ArtifactLedgerEntity> findByRunId(String runId) {
        return storage.stream()
                .filter(item -> runId == null || runId.equals(item.getRunId()))
                .sorted(Comparator.comparing(ArtifactLedgerEntity::getCreatedAt, Comparator.nullsLast(Comparator.naturalOrder())))
                .collect(ArrayList::new, ArrayList::add, ArrayList::addAll);
    }

    @Override
    public List<ArtifactLedgerEntity> findByTraceId(String traceId, Integer limit) {
        return storage.stream()
                .filter(item -> traceId == null || traceId.equals(item.getTraceId()))
                .sorted(Comparator.comparing(ArtifactLedgerEntity::getCreatedAt, Comparator.nullsLast(Comparator.naturalOrder())))
                .limit(limit == null || limit <= 0 ? 100 : limit)
                .collect(ArrayList::new, ArrayList::add, ArrayList::addAll);
    }
}
