package com.flocier.application.agent.runtimeevent.history;

import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunErrorDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunSummaryDTO;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.runtime.event.RuntimeEventToolPresentation;
import org.springframework.util.StringUtils;

/**
 * Run 账本到摘要 DTO 的唯一映射。
 *
 * <p>只读 Run 主账本字段，不触碰事件、invocation、artifact。状态归一与 task 兜底复用
 * {@link RuntimeHistoryReplayAssembler} 的现有规则，保证新旧读法一致。</p>
 */
public final class RuntimeRunSummaryMapper {

    private RuntimeRunSummaryMapper() {
    }

    public static RuntimeRunSummaryDTO toSummary(RunLedgerEntity run) {
        return new RuntimeRunSummaryDTO(
                run.getRunId(),
                run.getSessionId(),
                run.getRequestId(),
                run.getAgentId(),
                RuntimeHistoryReplayAssembler.queryText(run),
                RuntimeHistoryReplayAssembler.normalizeRunStatus(run.getStatus()),
                run.getStartedAt(),
                run.getFinishedAt(),
                // 不截断、不生成预览；只沿用旧详情的 storage 引用脱敏，避免泄露 storageKey。
                RuntimeEventToolPresentation.summary(run.getSummary()),
                error(run),
                run.getSupersededAt() != null,
                run.getSupersededByRunId());
    }

    private static RuntimeRunErrorDTO error(RunLedgerEntity run) {
        boolean hasError = StringUtils.hasText(run.getErrorCode())
                || StringUtils.hasText(run.getErrorMessage());
        if (!hasError) return null;
        return new RuntimeRunErrorDTO(run.getErrorCode(),
                RuntimeEventToolPresentation.errorMessage(run.getErrorMessage()));
    }
}
