package com.flocier.infrastructure.dao;

import com.flocier.infrastructure.dao.po.ArtifactLedgerPO;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface IArtifactLedgerDao {
    int insert(ArtifactLedgerPO po);
    int updateArtifact(@Param("po") ArtifactLedgerPO po, @Param("expectedFileHash") String expectedFileHash);
    ArtifactLedgerPO queryByIdempotencyKey(String idempotencyKey);
    ArtifactLedgerPO queryByArtifactId(String artifactId);
    List<ArtifactLedgerPO> queryMigrationCandidates(@Param("limit") int limit);
    int updateStorageLocator(@Param("artifactId") String artifactId,
                             @Param("expectedStorageType") String expectedStorageType,
                             @Param("expectedStorageKey") String expectedStorageKey,
                             @Param("newStorageType") String newStorageType,
                             @Param("newStorageKey") String newStorageKey,
                             @Param("newStorageRef") String newStorageRef);
    List<ArtifactLedgerPO> queryByRunId(String runId);
    List<ArtifactLedgerPO> queryByRunIds(@Param("runIds") List<String> runIds);
    List<ArtifactLedgerPO> queryByRunIdsIncludingDeleted(@Param("runIds") List<String> runIds);
    List<ArtifactLedgerPO> queryByTraceId(@Param("traceId") String traceId, @Param("limit") Integer limit);
    List<ArtifactLedgerPO> queryByToolInvocationId(String toolInvocationId);
    List<ArtifactLedgerPO> queryByRunIdAndToolCallId(@Param("runId") String runId, @Param("toolCallId") String toolCallId);
    List<ArtifactLedgerPO> queryByRequestIdAndToolCallId(@Param("requestId") String requestId, @Param("toolCallId") String toolCallId);

    /** 全局产物库键集查询；归属由 run → session 的 SQL 表达式过滤。 */
    List<ArtifactLedgerPO> queryLibrary(@Param("userId") String userId,
                                        @Param("admin") boolean admin,
                                        @Param("artifactType") String artifactType,
                                        @Param("sessionId") String sessionId,
                                        @Param("keyword") String keyword,
                                        @Param("cursorTime") LocalDateTime cursorTime,
                                        @Param("cursorArtifactId") String cursorArtifactId,
                                        @Param("limit") int limit,
                                        @Param("lifecycleEnabled") boolean lifecycleEnabled);

    /** 只写软删除标记，不物理删除账本或对象内容。 */
    int softDelete(@Param("artifactId") String artifactId, @Param("deletedAt") LocalDateTime deletedAt);
}
