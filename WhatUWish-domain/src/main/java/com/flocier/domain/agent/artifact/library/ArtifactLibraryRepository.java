package com.flocier.domain.agent.artifact.library;

import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;

import java.time.Instant;
import java.util.List;

/**
 * 全局产物库的查询与软删除 Port。
 *
 * <p>与按 Run 读取的 Artifact 仓储分开：库查询需要跨 Run 的归属过滤与稳定键集分页，
 * 且删除只允许写 `deleted=1/deleted_at`，不触碰对象存储。</p>
 */
public interface ArtifactLibraryRepository {

    /** 按 create_time DESC, artifact_id DESC 返回严格位于游标之后的一页（最多 query.limit 条）。 */
    List<ArtifactLedgerEntity> findPage(ArtifactLibraryQuery query);

    /** 幂等软删除；返回是否实际更新了未删除记录。 */
    boolean softDelete(String artifactId, Instant deletedAt);

    /** 软删除且带对象定位、尚未处理过的产物，按 deleted_at/artifact_id 升序；不包含未软删记录。 */
    List<ArtifactLedgerEntity> findContentCleanupCandidates(int limit);

    /** 是否存在其他未软删产物共用同一 storageKey/storageRef；用于避免误删共享对象。 */
    boolean hasActiveContentReference(String artifactId, String storageKey, String storageRef);

    /** 成功后写 ext 清理标记，保留账本行与 storage 定位用于审计；仅对已软删行生效。 */
    boolean markContentCleaned(String artifactId, Instant cleanedAt);

    /** 因存在其他有效引用而保留共享对象时写跳过标记；不删除对象。 */
    boolean markContentCleanupRetainedShared(String artifactId, Instant at);
}
