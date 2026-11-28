package com.flocier.infrastructure.adapter.repository.inmemory;

import com.flocier.domain.agent.ledger.adapter.repository.IToolInvocationLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Repository;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CopyOnWriteArrayList;

@Repository
@ConditionalOnProperty(prefix = "ledger.persistence", name = "type", havingValue = "memory", matchIfMissing = true)
public class InMemoryToolInvocationLedgerRepository implements IToolInvocationLedgerRepository {

    private final CopyOnWriteArrayList<ToolInvocationLedgerEntity> storage = new CopyOnWriteArrayList<>();

    @Override
    public void save(ToolInvocationLedgerEntity entity) {
        storage.add(entity);
    }

    @Override
    public void update(ToolInvocationLedgerEntity entity) {
        if (entity == null || entity.getToolInvocationId() == null) {
            return;
        }
        for (int index = 0; index < storage.size(); index++) {
            ToolInvocationLedgerEntity current = storage.get(index);
            if (entity.getToolInvocationId().equals(current.getToolInvocationId())) {
                storage.set(index, entity);
                return;
            }
        }
        throw new IllegalStateException("Tool invocation does not exist: " + entity.getToolInvocationId());
    }

    @Override
    public Optional<ToolInvocationLedgerEntity> findByIdempotencyKey(String idempotencyKey) {
        if (idempotencyKey == null || idempotencyKey.isBlank()) {
            return Optional.empty();
        }
        return storage.stream().filter(item -> idempotencyKey.equals(item.getIdempotencyKey())).findFirst();
    }

    @Override
    public List<ToolInvocationLedgerEntity> findByRunId(String runId) {
        return storage.stream()
                .filter(item -> runId == null || runId.equals(item.getRunId()))
                .sorted(Comparator.comparing(ToolInvocationLedgerEntity::getStartedAt, Comparator.nullsLast(Comparator.naturalOrder())))
                .collect(ArrayList::new, ArrayList::add, ArrayList::addAll);
    }

    @Override
    public List<ToolInvocationLedgerEntity> findByRunIds(List<String> runIds) {
        return runIds == null || runIds.isEmpty() ? List.of() : storage.stream()
                .filter(item -> runIds.contains(item.getRunId()))
                .sorted(Comparator.comparing(ToolInvocationLedgerEntity::getStartedAt, Comparator.nullsLast(Comparator.naturalOrder())))
                .toList();
    }

    @Override
    public List<ToolInvocationLedgerEntity> findByTraceId(String traceId, Integer limit) {
        return storage.stream()
                .filter(item -> traceId == null || traceId.equals(item.getTraceId()))
                .sorted(Comparator.comparing(ToolInvocationLedgerEntity::getStartedAt, Comparator.nullsLast(Comparator.naturalOrder())))
                .limit(limit == null || limit <= 0 ? 100 : limit)
                .collect(ArrayList::new, ArrayList::add, ArrayList::addAll);
    }
}
