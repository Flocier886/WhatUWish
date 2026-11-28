package com.flocier.domain.agent.ledger.adapter.repository.rich.deepsearch;

import com.flocier.domain.agent.ledger.model.entity.rich.deepsearch.DeepSearchExecutionEntity;

import java.util.Optional;

public interface IDeepSearchExecutionRepository {
    void save(DeepSearchExecutionEntity entity);
    void update(DeepSearchExecutionEntity entity);
    Optional<DeepSearchExecutionEntity> findByToolInvocationId(String toolInvocationId);
}
