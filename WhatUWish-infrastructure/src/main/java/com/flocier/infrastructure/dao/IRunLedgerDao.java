package com.flocier.infrastructure.dao;

import com.flocier.infrastructure.dao.po.RunLedgerPO;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface IRunLedgerDao {
    int insert(RunLedgerPO po);
    int updateByRunId(RunLedgerPO po);
    RunLedgerPO queryByRunId(String runId);
    RunLedgerPO queryByRequestId(String requestId);
    RunLedgerPO queryByIdempotencyKey(String idempotencyKey);
    List<RunLedgerPO> queryBySessionId(@Param("sessionId") String sessionId,
                                       @Param("cursorStartedAt") LocalDateTime cursorStartedAt,
                                       @Param("cursorRunId") String cursorRunId,
                                       @Param("limit") Integer limit);
    /** 默认视图：只查询 superseded_at IS NULL 的 Run。 */
    List<RunLedgerPO> queryActiveBySessionId(@Param("sessionId") String sessionId,
                                             @Param("cursorStartedAt") LocalDateTime cursorStartedAt,
                                             @Param("cursorRunId") String cursorRunId,
                                             @Param("limit") Integer limit);
    List<RunLedgerPO> queryByTraceId(@Param("traceId") String traceId, @Param("limit") Integer limit);

    /** 启动对账：按 id 键集扫描早于 cutoff 的 RUNNING Run。 */
    List<RunLedgerPO> queryRunningRunsStartedBefore(@Param("cutoff") LocalDateTime cutoff,
                                                    @Param("afterId") Long afterId,
                                                    @Param("limit") Integer limit);

    /** 启动对账：RUNNING -> CANCELLED 的 CAS 更新。 */
    int cancelRunningRun(@Param("runId") String runId,
                         @Param("errorCode") String errorCode,
                         @Param("errorMessage") String errorMessage,
                         @Param("finishedAt") LocalDateTime finishedAt,
                         @Param("durationMs") Long durationMs);
}
