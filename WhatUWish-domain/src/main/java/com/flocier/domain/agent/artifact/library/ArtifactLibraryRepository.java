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
}
