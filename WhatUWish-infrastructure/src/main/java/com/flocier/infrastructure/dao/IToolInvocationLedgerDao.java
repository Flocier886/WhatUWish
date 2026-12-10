package com.flocier.infrastructure.dao;

import com.flocier.infrastructure.dao.po.ToolInvocationLedgerPO;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface IToolInvocationLedgerDao {
    int insert(ToolInvocationLedgerPO po);
    int update(ToolInvocationLedgerPO po);
    ToolInvocationLedgerPO queryByIdempotencyKey(String idempotencyKey);
    List<ToolInvocationLedgerPO> queryByRunId(String runId);
    List<ToolInvocationLedgerPO> queryByRunIds(@Param("runIds") List<String> runIds);
    List<ToolInvocationLedgerPO> queryByTraceId(@Param("traceId") String traceId, @Param("limit") Integer limit);

    /** 启动对账：父 Run 已终态、自身仍 RUNNING 且早于 cutoff 的工具调用。 */
    List<ToolInvocationLedgerPO> queryRunningToolsWithTerminalRun(@Param("cutoff") LocalDateTime cutoff,
                                                                  @Param("afterId") Long afterId,
                                                                  @Param("limit") Integer limit);

    /** 启动对账：RUNNING -> ERROR 的 CAS 更新。 */
    int failRunningTool(@Param("toolInvocationId") String toolInvocationId,
                        @Param("errorCode") String errorCode,
                        @Param("errorMessage") String errorMessage,
                        @Param("finishedAt") LocalDateTime finishedAt);
}
