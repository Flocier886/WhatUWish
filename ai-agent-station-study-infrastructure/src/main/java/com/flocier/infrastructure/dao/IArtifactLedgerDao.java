package com.flocier.infrastructure.dao;

import com.flocier.infrastructure.dao.po.ArtifactLedgerPO;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.util.List;

@Mapper
public interface IArtifactLedgerDao {
    int insert(ArtifactLedgerPO po);
    ArtifactLedgerPO queryByIdempotencyKey(String idempotencyKey);
    List<ArtifactLedgerPO> queryByRunId(String runId);
    List<ArtifactLedgerPO> queryByTraceId(@Param("traceId") String traceId, @Param("limit") Integer limit);
}
