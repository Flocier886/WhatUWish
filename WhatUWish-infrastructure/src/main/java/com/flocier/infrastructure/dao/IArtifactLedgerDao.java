package com.flocier.infrastructure.dao;

import com.flocier.infrastructure.dao.po.ArtifactLedgerPO;
import com.flocier.infrastructure.dao.po.SessionArtifactCountPO;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.ResultMap;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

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
                                        @Param("createdAfter") LocalDateTime createdAfter,
                                        @Param("cursorTime") LocalDateTime cursorTime,
                                        @Param("cursorArtifactId") String cursorArtifactId,
                                        @Param("limit") int limit,
                                        @Param("lifecycleEnabled") boolean lifecycleEnabled);

    /** 只写软删除标记，不物理删除账本或对象内容。 */
    int softDelete(@Param("artifactId") String artifactId, @Param("deletedAt") LocalDateTime deletedAt);

    /** 已软删除且带对象定位、尚未写清理标记的对象存储候选；只读查询。 */
    @Select("SELECT * FROM artifact_ledger "
            + "WHERE deleted = 1 "
            + "AND LOWER(storage_type) IN ('local_artifact_storage', 's3_object_storage') "
            + "AND storage_key IS NOT NULL AND storage_key != '' "
            + "AND (ext_json IS NULL OR JSON_EXTRACT(ext_json, '$.contentCleanedAt') IS NULL) "
            + "AND (ext_json IS NULL OR JSON_EXTRACT(ext_json, '$.contentCleanupRetainedSharedAt') IS NULL) "
            + "ORDER BY deleted_at ASC, artifact_id ASC LIMIT #{limit}")
    @ResultMap("ArtifactLedgerMap")
    List<ArtifactLedgerPO> queryContentCleanupCandidates(@Param("limit") int limit);

    /** 统计其他未软删产物中引用相同 storageKey/storageRef 的行数。 */
    @Select("SELECT COUNT(*) FROM artifact_ledger "
            + "WHERE (deleted IS NULL OR deleted = 0) "
            + "AND artifact_id != #{artifactId} "
            + "AND ((#{storageKey} IS NOT NULL AND (storage_key = #{storageKey} OR storage_ref = #{storageKey})) "
            + "OR (#{storageRef} IS NOT NULL AND (storage_key = #{storageRef} OR storage_ref = #{storageRef})))")
    int countActiveContentReference(@Param("artifactId") String artifactId,
                                    @Param("storageKey") String storageKey,
                                    @Param("storageRef") String storageRef);

    /** 软删清理成功：只在既有 ext_json 中追加标记，保留账本与存储定位。 */
    @Update("UPDATE artifact_ledger "
            + "SET ext_json = JSON_SET(COALESCE(ext_json, JSON_OBJECT()), '$.contentCleanedAt', #{cleanedAt}), "
            + "update_time = NOW() "
            + "WHERE artifact_id = #{artifactId} AND deleted = 1")
    int markContentCleaned(@Param("artifactId") String artifactId, @Param("cleanedAt") String cleanedAt);

    /** 共享对象被保留：写跳过标记，不删除对象。 */
    @Update("UPDATE artifact_ledger "
            + "SET ext_json = JSON_SET(COALESCE(ext_json, JSON_OBJECT()), '$.contentCleanupRetainedSharedAt', #{at}), "
            + "update_time = NOW() "
            + "WHERE artifact_id = #{artifactId} AND deleted = 1")
    int markContentCleanupRetainedShared(@Param("artifactId") String artifactId, @Param("at") String at);

    /** 按会话批量统计可见输出产物数（一页一次查询，避免 N+1）。 */
    List<SessionArtifactCountPO> queryArtifactCountsBySessionIds(@Param("sessionIds") List<String> sessionIds);
}
