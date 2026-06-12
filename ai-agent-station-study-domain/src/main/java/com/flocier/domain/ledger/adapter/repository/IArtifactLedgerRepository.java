package com.flocier.domain.ledger.adapter.repository;

import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;

import java.util.List;
import java.util.Optional;

public interface IArtifactLedgerRepository {

    /** 新增一条产物账本记录。 */
    void save(ArtifactLedgerEntity entity);

    /** 根据幂等键查询，避免重复写入。 */
    Optional<ArtifactLedgerEntity> findByIdempotencyKey(String idempotencyKey);

    /** 查询某次 run 下的所有产物记录。 */
    List<ArtifactLedgerEntity> findByRunId(String runId);

    /** 查询某条 trace 下的产物记录。 */
    List<ArtifactLedgerEntity> findByTraceId(String traceId, Integer limit);
}
