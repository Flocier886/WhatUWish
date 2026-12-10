package com.flocier.application.agent.desktopcontrol;

import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRecord;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRepository;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlStatuses;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopSessionPort;
import com.flocier.domain.agent.runtime.event.DesktopControlPayload;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.OwnershipPolicy;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.UUID;

/**
 * 会话内的接管状态迁移；完成动作不直接执行 Agent。
 *
 * <p>读取、完成与恢复都按记录的 {@code userId} 校验归属：他人记录与普通用户读取
 * 空归属历史统一按不存在处理；管理员只额外放行历史记录。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class DesktopControlApplicationService {
    private final DesktopControlRepository repository;
    private final DesktopSessionPort desktopSessionPort;

    public List<DesktopControlPayload> list(String sessionId) {
        if (sessionId == null || sessionId.isBlank()) throw new IllegalArgumentException("sessionId 不能为空");
        AuthenticatedUser viewer = UserRequestContext.require();
        return repository.listBySessionId(sessionId).stream()
                .peek(record -> requireVisible(viewer, record))
                .map(record -> {
                    expireIfNeeded(record);
                    return DesktopControlPayload.from(record);
                }).toList();
    }

    public DesktopControlRecord requireResume(String resumeRequestId) {
        AuthenticatedUser viewer = UserRequestContext.require();
        DesktopControlRecord record = repository.findByResumeRequestId(resumeRequestId)
                .orElseThrow(() -> new IllegalArgumentException("续跑记录不存在"));
        requireVisible(viewer, record);
        return record;
    }

    public DesktopControlRecord complete(String sessionId, String controlId) {
        AuthenticatedUser viewer = UserRequestContext.require();
        DesktopControlRecord record = requireOwned(sessionId, controlId);
        requireVisible(viewer, record);
        expireIfNeeded(record);
        if (DesktopControlStatuses.PENDING.equals(record.getStatus())) {
            String resumeRequestId = "resume_" + UUID.randomUUID().toString().replace("-", "");
            String resumeRunId = UUID.randomUUID().toString();
            if (repository.casCompletePending(controlId, resumeRequestId, resumeRunId)) {
                closeQuietly(record);
                return requireOwned(sessionId, controlId);
            }
            record = requireOwned(sessionId, controlId);
        }
        if (record.getResumeRequestId() != null) return record;
        throw new IllegalStateException("桌面接管已过期或结束");
    }

    public DesktopControlRecord claimResume(String sessionId, String resumeRequestId) {
        DesktopControlRecord record = requireResume(resumeRequestId);
        if (!record.getSessionId().equals(sessionId)) throw new IllegalArgumentException("会话不匹配");
        if (!repository.casClaimResume(resumeRequestId)) throw new IllegalStateException("续跑已被认领或结束");
        return requireResume(resumeRequestId);
    }

    /**
     * 派发被拒时回滚认领：RESUMING → RESUME_PENDING，保留续跑标识以便重试。
     *
     * <p>调用方已通过 {@link #requireResume} 与 CAS 认领完成授权；这里不再重复归属校验，
     * 避免回滚本身失败掩盖原始 409。</p>
     */
    public boolean rollbackResumeClaim(String controlId) {
        if (controlId == null || controlId.isBlank()) return false;
        return repository.casRollbackResumeClaim(controlId);
    }

    /** 记录归属：非空归属必须匹配当前用户；空归属是升级前历史数据，只允许管理员。 */
    private void requireVisible(AuthenticatedUser viewer, DesktopControlRecord record) {
        if (!OwnershipPolicy.canAccess(viewer.getUserId(), viewer.getRole(), record.getUserId())) {
            throw new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "资源不存在");
        }
    }

    public void finish(String controlId, boolean success) {
        if (success) repository.markCompleted(controlId);
        else repository.markFailed(controlId);
    }

    private DesktopControlRecord requireOwned(String sessionId, String controlId) {
        DesktopControlRecord record = repository.findByControlId(controlId)
                .orElseThrow(() -> new IllegalArgumentException("桌面接管不存在"));
        if (sessionId == null || !sessionId.equals(record.getSessionId()))
            throw new IllegalArgumentException("会话不匹配");
        return record;
    }

    private void expireIfNeeded(DesktopControlRecord record) {
        if (DesktopControlStatuses.PENDING.equals(record.getStatus()) && record.getHoldUntil() != null
                && record.getHoldUntil() <= System.currentTimeMillis() / 1000d
                && repository.casExpire(record.getControlId())) {
            record.setStatus(DesktopControlStatuses.EXPIRED);
            closeQuietly(record);
        }
    }

    private void closeQuietly(DesktopControlRecord record) {
        try { desktopSessionPort.close(record.getSourceRequestId(), record.getSessionId(), record.getOwnerKey()); }
        catch (RuntimeException failure) { log.warn("关闭桌面 hold 失败, controlId={}, errorType={}",
                record.getControlId(), failure.getClass().getSimpleName()); }
    }
}
