package com.flocier.application.agent.runtimeevent.live;

import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * 会话内单调 SSE seq：内存按会话占号（含 delta），durable 事件用 GREATEST 回写
 * {@code session_ledger.event_seq} 高水位。
 *
 * <p>首次使用某会话时从持久高水位恢复；读取或回写失败只记 WARN，不阻断事件发布。
 * 进程重启后从水位 + 1 继续，跨 Run 同会话连续递增。</p>
 */
@Slf4j
@Component
public class SessionEventClock {

    private final ConcurrentHashMap<String, AtomicLong> bySession = new ConcurrentHashMap<>();
    private final ISessionLedgerRepository sessionLedgerRepository;

    /** 仅用于不依赖持久化的单元测试与手工构造；生产由 Spring 使用带仓储的构造器。 */
    SessionEventClock() {
        this.sessionLedgerRepository = null;
    }

    @Autowired
    public SessionEventClock(ISessionLedgerRepository sessionLedgerRepository) {
        this.sessionLedgerRepository = sessionLedgerRepository;
    }

    /** 为下一帧分配会话内严格递增的 seq；空会话返回 0。 */
    public long next(String sessionId) {
        if (sessionId == null || sessionId.isBlank()) {
            return 0L;
        }
        return counter(sessionId.trim()).incrementAndGet();
    }

    /** GREATEST 回写高水位；失败只记 WARN，不影响已分配 seq 的发布。 */
    public void persist(String sessionId, long eventSeq) {
        if (sessionLedgerRepository == null || sessionId == null || sessionId.isBlank() || eventSeq <= 0L) {
            return;
        }
        try {
            sessionLedgerRepository.bumpEventSeq(sessionId.trim(), eventSeq);
        } catch (RuntimeException failure) {
            log.warn("persist session event_seq failed, seq={}, errorType={}",
                    eventSeq, failure.getClass().getSimpleName());
        }
    }

    /**
     * 只有 durable 事实在发布后回写水位；delta / 进度帧只占号。
     *
     * <p>判定集中在此，避免各发布点散落不一致的清单。</p>
     */
    public static boolean isDurable(RuntimeEventType eventType) {
        if (eventType == null) {
            return false;
        }
        return switch (eventType) {
            case RUN_STARTED, RUN_COMPLETED, RUN_FAILED, RUN_CANCELLED, RUN_WAITING_USER_INPUT,
                    RUN_SUPERSEDED, TOOL_STARTED, TOOL_RESULT, LLM_RESPONSE, LLM_REASONING,
                    ARTIFACT_CREATED, INPUT_FILE, DESKTOP_CONTROL -> true;
            case RUN_STATUS, LLM_STREAM_DELTA, TOOL_ARGS_DELTA, TOOL_PROGRESS, REPORT_CONTENT_DELTA,
                    CONTEXT_USAGE, LLM_RETRY, LLM_FAILED -> false;
        };
    }

    private AtomicLong counter(String sessionId) {
        return bySession.computeIfAbsent(sessionId, this::loadWatermark);
    }

    private AtomicLong loadWatermark(String sessionId) {
        long watermark = 0L;
        if (sessionLedgerRepository != null) {
            try {
                watermark = sessionLedgerRepository.findEventSeq(sessionId);
            } catch (RuntimeException failure) {
                log.warn("load session event_seq failed, errorType={}", failure.getClass().getSimpleName());
            }
        }
        return new AtomicLong(Math.max(watermark, 0L));
    }
}
