package com.flocier.application.agent.runtimeevent.supersede;

import com.flocier.application.agent.execute.AgentExecuteCommand;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.agent.runtime.event.RunSupersededPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.OwnershipPolicy;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import com.flocier.types.exception.ConflictException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.util.StringUtils;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.locks.ReentrantLock;

/**
 * 服务端权威的回合替代：编辑重跑 / 重新生成 / 回退到某轮。
 *
 * <p>账本、事件、产物全部保留；替代只写状态字段并让默认视图过滤。EDIT/REGENERATE
 * 在同一事务内先创建新 Run、再标记旧 Run，插入失败时旧 Run 不会被半标记。REVERT
 * 标记目标及其后所有仍可见 Run，不创建新 Run。</p>
 *
 * <p><b>锁与事务不变量：</b>所有写路径的加锁顺序固定为
 * {@code session lock -> transaction begin -> body -> commit -> unlock}。会话锁必须在事务
 * 提交完成之后才释放，否则并发 REVERT/EDIT 可能插入「解锁 → 提交」窗口并互相覆盖账本。
 * 因此 {@link #prepare} / {@link #revert} 不使用方法级 {@code @Transactional}，而是在持锁
 * 期间执行 {@link TransactionTemplate}；调用方不得在事务提交前提前释放同一会话锁。</p>
 */
@Slf4j
@Service
public class RunSupersessionService {

    private static final Set<String> TERMINAL_STATUSES = Set.of("COMPLETED", "SUCCESS", "FAILED", "CANCELLED");

    /** 与 ExecutionLedgerReadService 一致：开始时间升序 + Run 标识升序。 */
    private static final Comparator<RunLedgerEntity> RUN_ORDER_ASC =
            Comparator.comparing(RunLedgerEntity::getStartedAt, Comparator.nullsLast(Comparator.naturalOrder()))
                    .thenComparing(RunLedgerEntity::getRunId, Comparator.nullsLast(Comparator.naturalOrder()));

    private final IRunLedgerRepository runs;
    private final ISessionLedgerRepository sessions;
    private final RuntimeEventMapper runtimeEventMapper;
    private final RuntimeEventPublisher runtimeEventPublisher;
    private final RunSessionMutex sessionMutex;
    private final PlatformTransactionManager transactionManager;
    private final TransactionTemplate transactionTemplate;

    /**
     * 显式构造：会话锁在外层、事务在锁内执行，提交完成后才由调用方 {@code unlock()}。
     * 不使用 Lombok {@code @RequiredArgsConstructor}，以便在这里固定 {@link TransactionTemplate}。
     */
    public RunSupersessionService(IRunLedgerRepository runs,
                                  ISessionLedgerRepository sessions,
                                  RuntimeEventMapper runtimeEventMapper,
                                  RuntimeEventPublisher runtimeEventPublisher,
                                  RunSessionMutex sessionMutex,
                                  PlatformTransactionManager transactionManager) {
        this.runs = runs;
        this.sessions = sessions;
        this.runtimeEventMapper = runtimeEventMapper;
        this.runtimeEventPublisher = runtimeEventPublisher;
        this.sessionMutex = sessionMutex;
        this.transactionManager = transactionManager;
        this.transactionTemplate = new TransactionTemplate(transactionManager);
    }

    /**
     * EDIT / REGENERATE：校验目标为会话内未被替代的尾部终态 Run，创建新 Run 并标记旧 Run。
     *
     * <p>新 Run 预先落账（RUNNING + 稳定幂等键），异步执行入口的幂等分支会复用同一行，
     * 因此替代关系与旧 Run 标记在同一事务内生效。</p>
     *
     * <p>会话锁在事务外层持有；{@link TransactionTemplate#execute} 返回时事务已经提交，
     * 之后才在 {@code finally} 中释放锁。</p>
     */
    public SupersedePreparation prepare(AgentExecuteCommand command, String supersedesRunId,
                                        SupersedeMode mode, AuthenticatedUser user) {
        if (command == null || !StringUtils.hasText(command.getSessionId())
                || !StringUtils.hasText(command.getRunId())) {
            throw new SupersedeValidationException("SUPERSEDE_REQUEST_INVALID", "替代请求缺少会话或运行标识");
        }
        if (mode != SupersedeMode.EDIT && mode != SupersedeMode.REGENERATE) {
            throw new SupersedeValidationException("SUPERSEDE_MODE_INVALID", "仅支持编辑重跑或重新生成");
        }
        ReentrantLock lock = sessionMutex.lockFor(command.getSessionId());
        lock.lock();
        try {
            return transactionTemplate.execute(status -> doPrepare(command, supersedesRunId, mode, user));
        } finally {
            lock.unlock();
        }
    }

    private SupersedePreparation doPrepare(AgentExecuteCommand command, String supersedesRunId,
                                           SupersedeMode mode, AuthenticatedUser user) {
        RunLedgerEntity target = requireRun(supersedesRunId);
        if (!command.getSessionId().equals(target.getSessionId())) {
            throw notFound();
        }
        requireOwner(target, user);
        requireTerminal(target);
        if (target.getSupersededAt() != null) {
            throw SupersedeConflictException.alreadySuperseded(target.getSupersededByRunId());
        }
        RunLedgerEntity tail = activeTail(
                runs.findBySessionIdIncludingSuperseded(target.getSessionId(), Integer.MAX_VALUE));
        if (tail == null || !tail.getRunId().equals(target.getRunId())) {
            throw SupersedeConflictException.notTail(tail == null ? null : tail.getRunId());
        }
        if (runs.findByRunId(command.getRunId()).isPresent()) {
            throw new ConflictException("RUN_ALREADY_EXISTS", "运行标识已存在");
        }

        String query = mode == SupersedeMode.EDIT ? command.getMessage() : queryText(target);
        if (!StringUtils.hasText(query)) {
            throw new SupersedeValidationException("SUPERSEDE_MESSAGE_REQUIRED",
                    mode == SupersedeMode.EDIT ? "编辑重跑必须提供新的消息" : "旧运行没有可复用的输入");
        }

        Instant now = Instant.now();
        RunLedgerEntity newRun = RunLedgerEntity.builder()
                .runId(command.getRunId())
                .sessionId(command.getSessionId())
                .requestId(command.getRequestId())
                .traceId(command.getRequestId())
                .agentId(command.getAiAgentId())
                .userId(command.getUserId())
                .triggerSource("react_workflow")
                .status("RUNNING")
                .queryText(query)
                .idempotencyKey("run:start:" + command.getRunId())
                .supersedesRunId(target.getRunId())
                .supersedeMode(mode.name())
                .startedAt(now)
                .createdAt(now)
                .updatedAt(now)
                .ext(new LinkedHashMap<>())
                .build();
        // 先插入新 Run：插入失败时事务回滚，旧 Run 不会被标记。
        runs.save(newRun);

        target.setSupersededAt(now);
        target.setSupersededByRunId(newRun.getRunId());
        target.setSupersedeMode(mode.name());
        target.setUpdatedAt(now);
        runs.update(target);
        command.setMessage(query);
        touchSession(command.getSessionId(), command.getRequestId(), query, now);

        RunSupersededPayload payload = new RunSupersededPayload(target.getRunId(), newRun.getRunId(),
                mode.name(), now, null);
        RuntimeEventDraft eventDraft = runtimeEventMapper.runSuperseded(newRun.getSessionId(), newRun.getRunId(),
                newRun.getRequestId(), newRun.getAgentId(), payload);
        return new SupersedePreparation(target, newRun, eventDraft);
    }

    /** 派发成功后发布 RUN_SUPERSEDED；派发失败不得发布。 */
    public void publishPrepared(SupersedePreparation preparation) {
        if (preparation == null || preparation.eventDraft() == null) {
            return;
        }
        try {
            runtimeEventPublisher.publish(preparation.eventDraft());
        } catch (RuntimeException failure) {
            // 事件是展示事实，不得让已成功的替代与派发因发布失败变成 500。
            log.warn("RUN_SUPERSEDED 发布失败, runId={}, errorType={}",
                    preparation.eventDraft().getRunId(), failure.getClass().getSimpleName());
        }
    }

    /**
     * REVERT：把目标及其后所有仍可见 Run 标记为已替代，不创建新 Run、不删除账本。
     * 目标本身也隐藏（“回到提问前”），前端可用其 queryText 回填输入框。
     *
     * <p>与外层调用方共用同一把可重入会话锁；锁一直持有到事务提交完成。
     * {@code publishAfterCommit} 在 {@link TransactionTemplate} 内注册，Spring 同步处于激活状态，
     * 事件在提交后才真正发布。</p>
     */
    public RunRevertResult revert(String runId, String reason, AuthenticatedUser user) {
        RunLedgerEntity initial = requireRun(runId);
        requireOwner(initial, user);
        ReentrantLock lock = sessionMutex.lockFor(initial.getSessionId());
        lock.lock();
        try {
            return transactionTemplate.execute(status -> doRevert(runId, reason, user));
        } finally {
            lock.unlock();
        }
    }

    private RunRevertResult doRevert(String runId, String reason, AuthenticatedUser user) {
        // 锁内重新读取：并发 REVERT/EDIT 已标记目标时必须返回 409，而不是静默部分执行。
        RunLedgerEntity target = requireRun(runId);
        requireOwner(target, user);
        requireTerminal(target);
        if (target.getSupersededAt() != null) {
            throw SupersedeConflictException.alreadySuperseded(target.getSupersededByRunId());
        }
        List<RunLedgerEntity> all = new ArrayList<>(
                runs.findBySessionIdIncludingSuperseded(target.getSessionId(), Integer.MAX_VALUE));
        all.sort(RUN_ORDER_ASC);
        int targetIndex = indexOf(all, runId);
        if (targetIndex < 0) {
            throw notFound();
        }
        Instant now = Instant.now();
        List<String> reverted = new ArrayList<>();
        for (int index = targetIndex; index < all.size(); index++) {
            RunLedgerEntity run = all.get(index);
            if (run.getSupersededAt() != null) {
                continue;
            }
            run.setSupersededAt(now);
            run.setSupersededByRunId(null);
            run.setSupersedeMode(SupersedeMode.REVERT.name());
            run.setUpdatedAt(now);
            runs.update(run);
            reverted.add(run.getRunId());
            try {
                runtimeEventPublisher.publishAfterCommit(runtimeEventMapper.runSuperseded(
                        run, null, SupersedeMode.REVERT.name(), reason));
            } catch (RuntimeException failure) {
                log.warn("REVERT RUN_SUPERSEDED 发布失败, runId={}, errorType={}",
                        run.getRunId(), failure.getClass().getSimpleName());
            }
        }
        return new RunRevertResult(List.copyOf(reverted), reverted.size());
    }

    /**
     * 派发同步失败（含会话门 409 / 线程池拒绝）的补偿：清除旧 Run 标记并把未执行的新 Run
     * 收敛为 FAILED。不物理删除任何行，避免账本出现无法解释的缺口。
     */
    @Transactional
    public void compensateFailedStart(String supersededRunId, String newRunId) {
        if (!StringUtils.hasText(supersededRunId) || !StringUtils.hasText(newRunId)) {
            return;
        }
        Instant now = Instant.now();
        runs.findByRunId(supersededRunId).ifPresent(old -> {
            if (newRunId.equals(old.getSupersededByRunId())) {
                old.setSupersededAt(null);
                old.setSupersededByRunId(null);
                old.setSupersedeMode(null);
                old.setUpdatedAt(now);
                runs.update(old);
            }
        });
        runs.findByRunId(newRunId).ifPresent(newRun -> {
            newRun.setStatus("FAILED");
            newRun.setErrorCode("RUN_DISPATCH_FAILED");
            newRun.setErrorMessage("运行派发失败");
            newRun.setFinishedAt(now);
            newRun.setUpdatedAt(now);
            runs.update(newRun);
        });
    }

    /** 控制器在授权前解析目标 Run；不存在统一按 404 处理。 */
    public RunLedgerEntity requireRun(String runId) {
        if (!StringUtils.hasText(runId)) {
            throw notFound();
        }
        return runs.findByRunId(runId).orElseThrow(this::notFound);
    }

    /** 控制器先用目标 Run 的 sessionId 做会话授权，再调用替代/回退。 */
    public RunLedgerEntity requireVisibleRun(String runId, AuthenticatedUser user) {
        RunLedgerEntity run = requireRun(runId);
        requireOwner(run, user);
        return run;
    }

    private void requireOwner(RunLedgerEntity run, AuthenticatedUser user) {
        if (user == null || !StringUtils.hasText(user.getUserId())) {
            throw notFound();
        }
        // 升级前的空归属 Run 由会话授权兜底；有归属时严格按用户隔离。
        if (StringUtils.hasText(run.getUserId())
                && !OwnershipPolicy.canAccess(user.getUserId(), user.getRole(), run.getUserId())) {
            throw notFound();
        }
    }

    private void requireTerminal(RunLedgerEntity run) {
        String status = run.getStatus() == null ? "" : run.getStatus().trim().toUpperCase(Locale.ROOT);
        if (!TERMINAL_STATUSES.contains(status)) {
            throw SupersedeConflictException.notTerminal(status);
        }
    }

    private RunLedgerEntity activeTail(List<RunLedgerEntity> all) {
        if (all == null || all.isEmpty()) {
            return null;
        }
        return all.stream()
                .filter(run -> run != null && run.getSupersededAt() == null)
                .max(RUN_ORDER_ASC)
                .orElse(null);
    }

    private int indexOf(List<RunLedgerEntity> runs, String runId) {
        for (int index = 0; index < runs.size(); index++) {
            if (runId.equals(runs.get(index).getRunId())) {
                return index;
            }
        }
        return -1;
    }

    private String queryText(RunLedgerEntity run) {
        if (run == null) {
            return null;
        }
        if (StringUtils.hasText(run.getQueryText())) {
            return run.getQueryText();
        }
        Object legacy = run.getExt() == null ? null : run.getExt().get("queryText");
        return legacy == null ? null : String.valueOf(legacy);
    }

    private void touchSession(String sessionId, String requestId, String query, Instant now) {
        if (!StringUtils.hasText(sessionId)) {
            return;
        }
        sessions.findBySessionId(sessionId).ifPresent(session -> {
            session.setLatestRequestId(firstNonBlank(requestId, session.getLatestRequestId()));
            session.setLatestQueryText(firstNonBlank(query, session.getLatestQueryText()));
            session.setLastActiveAt(now);
            session.setUpdatedAt(now);
            sessions.update(session);
        });
    }

    private String firstNonBlank(String first, String second) {
        return StringUtils.hasText(first) ? first : second;
    }

    private ResourceAccessDeniedException notFound() {
        return new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "运行不存在或已删除");
    }
}
