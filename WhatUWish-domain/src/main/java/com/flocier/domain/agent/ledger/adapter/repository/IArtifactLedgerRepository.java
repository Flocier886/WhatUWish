package com.flocier.domain.agent.ledger.adapter.repository;

import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;

import java.util.List;
import java.util.Map;
import java.util.Optional;

public interface IArtifactLedgerRepository {

    /** 新增一条产物账本记录。 */
    void save(ArtifactLedgerEntity entity);

    /**
     * 原地更新同一逻辑产物的当前版本。
     * <p>只更新可变内容字段；artifact_id/run/session/request/trace/idempotency_key/create_time/deleted
     * 必须保持不变。expectedFileHash 做乐观校验：仅当库中 file_hash 与期望值一致（含同为 null）时更新。</p>
     *
     * @return true 表示实际更新了未删除记录；false 表示不存在、已删除或版本已被他人更新
     */
    boolean updateArtifact(ArtifactLedgerEntity entity, String expectedFileHash);

    /** 根据幂等键查询，避免重复写入。 */
    Optional<ArtifactLedgerEntity> findByIdempotencyKey(String idempotencyKey);

    /** 按稳定 Artifact 身份查询完整账本事实，供显式迁移使用。 */
    Optional<ArtifactLedgerEntity> findByArtifactId(String artifactId);

    /** 查询受控数量的本地迁移候选；服务层仍会再次验证全部准入条件。 */
    List<ArtifactLedgerEntity> findMigrationCandidates(int limit);

    /** 仅当当前权威 locator 未变化时原子切换存储定位。 */
    boolean updateStorageLocator(String artifactId, String expectedStorageType, String expectedStorageKey,
                                 String newStorageType, String newStorageKey, String newStorageRef);

    /** 查询某次 run 下的所有产物记录。 */
    List<ArtifactLedgerEntity> findByRunId(String runId);

    /** 批量读取多个 run 下的真实可复用产物。 */
    List<ArtifactLedgerEntity> findByRunIds(List<String> runIds);

    /** 批量读取多个 run 的历史产物事实，包含已软删除记录。 */
    List<ArtifactLedgerEntity> findByRunIdsIncludingDeleted(List<String> runIds);

    /** 查询某条 trace 下的产物记录。 */
    List<ArtifactLedgerEntity> findByTraceId(String traceId, Integer limit);

    /** 查询某次工具调用产生的产物记录。 */
    List<ArtifactLedgerEntity> findByToolInvocationId(String toolInvocationId);

    /** 按 run 与 tool call 查询产物记录。 */
    List<ArtifactLedgerEntity> findByRunIdAndToolCallId(String runId, String toolCallId);

    /** 按 request 与 tool call 查询产物记录。 */
    List<ArtifactLedgerEntity> findByRequestIdAndToolCallId(String requestId, String toolCallId);

    /**
     * 按会话批量统计可见输出产物数（与产物库同口径：未删除、visible、output、
     * 排除 llm_response/tool_result/inline_summary）。返回 sessionId → 计数；无产物会话不出现在 Map 中。
     * 默认实现返回空 Map，供未迁移/测试适配器兜底。
     */
    default Map<String, Integer> countVisibleOutputArtifactsBySessionIds(List<String> sessionIds) {
        return Map.of();
    }
}
