package com.flocier.application.agent.execute.cancel;

import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.util.Locale;
import java.util.Set;

/**
 * 停止本人的运行。
 *
 * <p>只允许 Run 归属用户取消，管理员本轮不跨用户停止；不存在、跨用户、已删除会话统一 404。
 * 已终态返回 accepted=false 的幂等结果，无活跃令牌返回显式 409。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class RunCancellationService {

    private static final Set<String> TERMINAL_STATUSES = Set.of(
            "COMPLETED", "SUCCESS", "FAILED", "ERROR", "CANCELLED", "WAITING_USER_INPUT");

    private final RunCancellationRegistry runCancellationRegistry;
    private final IRunLedgerRepository runLedgerRepository;
    private final ISessionLedgerRepository sessionLedgerRepository;

    public RunCancelResultDTO cancel(String runId) {
        AuthenticatedUser user = UserRequestContext.require();
        RunLedgerEntity run = requireOwnedRun(runId, user);
        String status = normalizeStatus(run.getStatus());
        if (TERMINAL_STATUSES.contains(status)) {
            log.info("run cancel skipped, runId={}, status={}, reason=terminal", runId, status);
            return new RunCancelResultDTO(runId, displayStatus(status), false);
        }
        if (runCancellationRegistry.requestCancel(runId)) {
            log.info("run cancel accepted, runId={}, userId={}", runId, user.getUserId());
            return new RunCancelResultDTO(runId, "CANCELLING", true);
        }
        // 重复点击：已受理的取消保持 CANCELLING，重复请求不再产生第二次取消。
        if (runCancellationRegistry.isCancelling(runId)) {
            return new RunCancelResultDTO(runId, "CANCELLING", true);
        }
        // worker 可能恰好在读写之间自然结束；以最新账本为准返回幂等终态，而不是误报 409。
        String latestStatus = runLedgerRepository.findByRunId(runId)
                .map(RunLedgerEntity::getStatus)
                .map(this::normalizeStatus)
                .orElse("");
        if (TERMINAL_STATUSES.contains(latestStatus)) {
            return new RunCancelResultDTO(runId, displayStatus(latestStatus), false);
        }
        log.info("run cancel rejected, runId={}, status={}, reason=no-active-token", runId, status);
        throw new RunNotCancellableException(runId);
    }

    /** Run 与会话都按不存在处理跨用户、已删除和归属为空的历史数据。 */
    private RunLedgerEntity requireOwnedRun(String runId, AuthenticatedUser user) {
        if (!StringUtils.hasText(runId)) {
            throw notFound();
        }
        RunLedgerEntity run = runLedgerRepository.findByRunId(runId).orElseThrow(this::notFound);
        SessionLedgerEntity session = StringUtils.hasText(run.getSessionId())
                ? sessionLedgerRepository.findBySessionId(run.getSessionId()).orElse(null)
                : null;
        if (session != null && session.getDeletedAt() != null) {
            throw notFound();
        }
        String owner = StringUtils.hasText(run.getUserId()) ? run.getUserId()
                : session == null ? null : session.getUserId();
        // 精确匹配：管理员也不能跨用户取消。
        if (!StringUtils.hasText(owner) || !owner.equals(user.getUserId())) {
            throw notFound();
        }
        return run;
    }

    private ResourceAccessDeniedException notFound() {
        return new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "运行不存在或已被删除");
    }

    private String normalizeStatus(String status) {
        return status == null ? "" : status.trim().toUpperCase(Locale.ROOT);
    }

    private String displayStatus(String status) {
        return "SUCCESS".equals(status) ? "COMPLETED" : status;
    }
}
