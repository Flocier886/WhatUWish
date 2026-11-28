package com.flocier.domain.agent.ledger.adapter.repository.rich.report;

import com.flocier.domain.agent.ledger.model.entity.rich.report.ReportExecutionEntity;
import com.flocier.domain.agent.ledger.model.entity.rich.report.ReportExecutionInputArtifactEntity;

import java.util.List;
import java.util.Optional;

/** Report 专属状态投影及输入产物关系的持久化边界。 */
public interface IReportExecutionRepository {

    void save(ReportExecutionEntity entity);

    void saveInputArtifacts(List<ReportExecutionInputArtifactEntity> inputs);

    void update(ReportExecutionEntity entity);

    Optional<ReportExecutionEntity> findByToolInvocationId(String toolInvocationId);

    List<ReportExecutionInputArtifactEntity> findInputsByReportExecutionId(String reportExecutionId);
}
