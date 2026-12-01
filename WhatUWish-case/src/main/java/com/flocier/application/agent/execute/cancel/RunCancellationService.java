package com.flocier.application.agent.execute.cancel;

import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRepository;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestStatuses;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.time.Instant;
import java.util.List;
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
    /** HITL 未启用/未迁移时为 null，保持桌面等待的旧语义。 */
    @Autowired(required = false)
    private UserInputRequestRepository userInputRequestRepository;

    public RunCancelResultDTO cancel(String runId) {
        AuthenticatedUser user = UserRequestContext.require();
        RunLedgerEntity run = requireOwnedRun(runId, user);
        String status = normalizeStatus(run.getStatus());
        // HITL 等待是暂停终态，但仍允许用户显式停止；停止后待答/未续跑请求一律 CANCELLED。
        if ("WAITING_USER_INPUT".equals(status) && cancelWaitingUserInput(runId)) {
            log.info("run cancel accepted, runId={}, userId={}, reason=waiting-user-input", runId, user.getUserId());
            return new RunCancelResultDTO(runId, "CANCELLED", true);
        }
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

    /**
     * 关闭等待中的 HITL Run：请求先置 CANCELLED，再把账本收敛为 CANCELLED。
     * 返回 false 表示没有可取消的 HITL 请求（桌面接管），继续走旧的终态幂等分支。
     */
    private boolean cancelWaitingUserInput(String runId) {
        if (userInputRequestRepository == null) return false;
        List<UserInputRequestRecord> requests;
        try {
            requests = userInputRequestRepository.listByRunId(runId);
        } catch (RuntimeException unavailable) {
            log.warn("等待中 Run 的提问记录读取失败，保持原终态语义, runId={}", runId, unavailable);
            return false;
        }
        // 过期的问题同样必须能从 WAITING 收敛；否则 Run 永久停在等待态（KI-HITL-001）。
        boolean cancellable = requests.stream().anyMatch(request -> request.getResumeRunId() == null
                && (UserInputRequestStatuses.PENDING.equals(request.getStatus())
                    || UserInputRequestStatuses.ANSWERED.equals(request.getStatus())
                    || UserInputRequestStatuses.EXPIRED.equals(request.getStatus())));
        if (!cancellable) return false;
        userInputRequestRepository.casCancelByRunId(runId);
        Instant now = Instant.now();
        RunLedgerEntity run = runLedgerRepository.findByRunId(runId).orElse(null);
        if (run != null) {
            run.setStatus("CANCELLED");
            run.setFinishedAt(now);
            run.setUpdatedAt(now);
            run.setErrorCode("RUN_CANCELLED");
            run.setSummary("运行已由用户停止，等待中的问题已取消。");
            runLedgerRepository.update(run);
        }
        return true;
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
