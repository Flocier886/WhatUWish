package com.flocier.application.agent.runtimeevent.live;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.serializer.SerializerFeature;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import jakarta.annotation.PreDestroy;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;
import org.springframework.beans.factory.annotation.Autowired;

/**
 * 管理实时 Run 的 sequence、终态约束、订阅广播与跨订阅者的有界 live 缓冲，不承担事实持久化。
 *
 * <p>T-20261206-14：Session 生命周期与订阅者解耦。最后一个订阅者离开时只解绑订阅，
 * 保留 Session 与缓冲直到终态/空闲 TTL，worker 的 {@code publish} 仍会写入 backlog，
 * 使刷新/断网后的续接能拿到断线窗口内的 live-only 帧（如 LLM_STREAM_DELTA）。</p>
 */
@Slf4j
@Component
public class RuntimeEventSessionRegistry {
    /** 单 Run backlog 的事件数上限（含 live-only delta 与关键工具/终态帧）。 */
    static final int MAX_BACKLOG_EVENTS = 2048;
    /** 单 Run backlog 的 UTF-8 字节上限；远大于一轮 20k 文本加事件开销。 */
    static final long MAX_BACKLOG_BYTES = 1024L * 1024L;
    /** 无订阅者 Session 的默认空闲回收时间；终态 Session 同样在 TTL 后回收。 */
    static final Duration IDLE_TTL = Duration.ofMinutes(5);
    private static final long SWEEP_INTERVAL_SECONDS = 30L;

    private final ConcurrentHashMap<String, Session> sessions = new ConcurrentHashMap<>();
    private final SessionEventClock sessionEventClock;
    private final ScheduledExecutorService scheduler = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread thread = new Thread(r, "runtime-event-heartbeat");
        thread.setDaemon(true);
        return thread;
    });

    /** 测试/手工构造使用内存时钟；生产由 Spring 注入持久化时钟。 */
    public RuntimeEventSessionRegistry() {
        this(new SessionEventClock());
    }

    @Autowired
    public RuntimeEventSessionRegistry(SessionEventClock sessionEventClock) {
        this.sessionEventClock = sessionEventClock == null ? new SessionEventClock() : sessionEventClock;
        scheduler.scheduleAtFixedRate(this::sweepIdleSessionsSafely,
                SWEEP_INTERVAL_SECONDS, SWEEP_INTERVAL_SECONDS, TimeUnit.SECONDS);
    }

    public RuntimeEventSubscription subscribe(RuntimeEventScope scope, RuntimeEventSubscriber subscriber) {
        return attach(scope, subscriber, true)
                .orElseThrow(() -> new IllegalStateException("Runtime event session could not be created"))
                .subscription();
    }

    /**
     * 只订阅已存在的实时会话，不因续流连接本身创建会话。
     *
     * <p>终态 Run 或进程重启后遗留的 Run 都没有实时会话，调用方据此走“只补发已持久化事件”分支。</p>
     */
    public Optional<RuntimeEventSubscription> subscribeIfPresent(RuntimeEventScope scope,
                                                                 RuntimeEventSubscriber subscriber) {
        return attach(scope, subscriber, false).map(RuntimeEventLiveAttachment::subscription);
    }

    /**
     * 挂接订阅并在同一会话锁内返回订阅前的 backlog 快照。
     *
     * @param createIfAbsent true 时没有实时会话会新建（仅当同进程 worker 仍在运行）
     */
    public Optional<RuntimeEventLiveAttachment> attach(RuntimeEventScope scope, RuntimeEventSubscriber subscriber,
                                                       boolean createIfAbsent) {
        if (createIfAbsent) {
            Session session = sessions.compute(scope.getRunId(),
                    (runId, current) -> current == null ? new Session(scope) : current);
            session.validate(scope);
            return Optional.of(session.attach(subscriber));
        }
        AtomicReference<RuntimeEventLiveAttachment> attached = new AtomicReference<>();
        sessions.computeIfPresent(scope.getRunId(), (runId, session) -> {
            session.validate(scope);
            attached.set(session.attach(subscriber));
            return session;
        });
        return Optional.ofNullable(attached.get());
    }

    /** 进程内是否存在该 Run 的实时会话；只读，不创建。缓冲保留期间即使无订阅者也返回 true。 */
    public boolean hasLiveSession(String runId) {
        return runId != null && sessions.containsKey(runId);
    }

    /**
     * 查询某个 live 事件的会话 seq；仅作为「事件 → 会话 seq」的有界旁路映射，
     * 不进入 {@link RuntimeEvent} 信封。事件已从 backlog 淘汰时返回 0。
     */
    public long sessionSeq(String runId, String eventId) {
        Session session = runId == null ? null : sessions.get(runId);
        if (session == null || eventId == null) {
            return 0L;
        }
        return session.sessionSeq(eventId);
    }

    /** 非敏感 backlog 指标，供续接诊断与测试使用。 */
    public BacklogStats backlogStats(String runId) {
        Session session = runId == null ? null : sessions.get(runId);
        return session == null ? BacklogStats.EMPTY : session.backlogStats();
    }

    public void publish(RuntimeEventDraft draft) {
        Session session = sessions.get(draft.getRunId());
        if (session == null) {
            log.debug("runtime event dropped because no live session exists, type={}, runId={}", draft.getEventType(), draft.getRunId());
            return;
        }
        session.publish(draft);
    }

    /**
     * 回收无订阅者且空闲超过 TTL 的 Session（含已终态但尚未持久化完成的 Session）。
     *
     * <p>返回被回收的 Session 数量；测试可直接以短 TTL 调用。</p>
     */
    public int sweepIdleSessions(Duration ttl) {
        long now = System.currentTimeMillis();
        long ttlMillis = Math.max(0L, ttl.toMillis());
        AtomicInteger removed = new AtomicInteger();
        for (String runId : sessions.keySet()) {
            sessions.computeIfPresent(runId, (key, session) -> {
                if (session.isEvictable(now, ttlMillis)) {
                    removed.incrementAndGet();
                    log.debug("runtime event idle session reaped, runId={}, terminal={}, backlogEvents={}",
                            runId, session.terminal.get(), session.backlogSize());
                    return null;
                }
                return session;
            });
        }
        return removed.get();
    }

    public java.util.concurrent.ScheduledFuture<?> scheduleHeartbeat(RuntimeEventSubscriber subscriber) {
        return scheduler.scheduleAtFixedRate(() -> {
            try {
                subscriber.onHeartbeat();
            } catch (Exception e) {
                log.debug("runtime event heartbeat skipped, errorType={}", e.getClass().getSimpleName());
            }
        }, 15, 15, TimeUnit.SECONDS);
    }

    private void sweepIdleSessionsSafely() {
        try {
            sweepIdleSessions(IDLE_TTL);
        } catch (Exception e) {
            log.debug("runtime event idle sweep skipped, errorType={}", e.getClass().getSimpleName());
        }
    }

    /**
     * T-20261206-14：只解绑订阅者，不销毁 Session。
     *
     * <p>worker 仍可能继续 publish；Session 由终态/空闲 TTL 回收。</p>
     */
    private void unsubscribe(String runId, RuntimeEventSubscriber subscriber) {
        Session session = sessions.get(runId);
        if (session == null) return;
        session.detach(subscriber);
    }

    @PreDestroy
    void shutdown() {
        scheduler.shutdownNow();
        sessions.clear();
    }

    /** 非敏感 backlog 计数：当前事件数/字节数与累计淘汰量。 */
    public record BacklogStats(int events, long bytes, long evictedEvents, long evictedBytes) {
        static final BacklogStats EMPTY = new BacklogStats(0, 0L, 0L, 0L);
    }

    private final class Session {
        private final RuntimeEventScope scope;
        private final AtomicLong sequence = new AtomicLong();
        private final AtomicBoolean terminal = new AtomicBoolean();
        private final Set<RuntimeEventSubscriber> subscribers = ConcurrentHashMap.newKeySet();
        private final Set<String> publishedFacts = ConcurrentHashMap.newKeySet();
        private final Deque<BacklogFrame> backlog = new ArrayDeque<>();
        /** 与会话 backlog 同生命周期的有界旁路映射；淘汰帧时同步移除，避免无界增长。 */
        private final Map<String, Long> eventSeqByEventId = new LinkedHashMap<>();
        private long backlogBytes;
        private long evictedEvents;
        private long evictedBytes;
        private long lastActivityMillis;

        private Session(RuntimeEventScope scope) {
            this.scope = scope;
            this.lastActivityMillis = System.currentTimeMillis();
        }

        private void validate(RuntimeEventScope candidate) {
            if (!scope.equals(candidate)) {
                throw new IllegalArgumentException("Runtime event scope conflicts with an existing run session");
            }
        }

        private synchronized RuntimeEventLiveAttachment attach(RuntimeEventSubscriber subscriber) {
            lastActivityMillis = System.currentTimeMillis();
            subscribers.add(subscriber);
            List<RuntimeEvent> snapshot = new ArrayList<>(backlog.size());
            List<Long> snapshotSeqs = new ArrayList<>(backlog.size());
            for (BacklogFrame frame : backlog) {
                snapshot.add(frame.event());
                snapshotSeqs.add(frame.sessionSeq());
            }
            return new RuntimeEventLiveAttachment(
                    () -> unsubscribe(scope.getRunId(), subscriber),
                    List.copyOf(snapshot), List.copyOf(snapshotSeqs));
        }

        private synchronized void detach(RuntimeEventSubscriber subscriber) {
            subscribers.remove(subscriber);
            lastActivityMillis = System.currentTimeMillis();
        }

        private synchronized boolean isEvictable(long now, long ttlMillis) {
            return subscribers.isEmpty() && now - lastActivityMillis >= ttlMillis;
        }

        private synchronized int backlogSize() {
            return backlog.size();
        }

        private synchronized long sessionSeq(String eventId) {
            Long seq = eventSeqByEventId.get(eventId);
            return seq == null ? 0L : seq;
        }

        private synchronized BacklogStats backlogStats() {
            return new BacklogStats(backlog.size(), backlogBytes, evictedEvents, evictedBytes);
        }

        private synchronized void publish(RuntimeEventDraft draft) {
            if (!sameIdentity(draft)) {
                log.warn("runtime event identity mismatch, runId={}, eventType={}", draft.getRunId(), draft.getEventType());
                return;
            }
            if (terminal.get()) {
                log.debug("runtime event ignored after terminal state, runId={}, eventType={}", draft.getRunId(), draft.getEventType());
                return;
            }
            if (!isValidPersistedProgress(draft)) {
                log.warn("runtime tool progress rejected because stable identity is missing, runId={}", draft.getRunId());
                return;
            }
            String factKey = draft.factKey();
            if (factKey != null && !publishedFacts.add(factKey)) {
                log.debug("runtime event duplicate fact ignored, runId={}, factKey={}", draft.getRunId(), factKey);
                return;
            }
            long nextSequence = sequence.incrementAndGet();
            // 会话 seq 只存在于 registry 旁路，不写入 RuntimeEvent 信封。
            long sessionSeq = sessionEventClock.next(scope.getSessionId());
            RuntimeEvent event = new RuntimeEvent(RuntimeEvent.SCHEMA_VERSION_V1, eventId(draft), nextSequence,
                    draft.getEventType(), draft.getOccurredAt() == null ? Instant.now() : draft.getOccurredAt(), draft.getSessionId(),
                    draft.getRunId(), draft.getRequestId(), draft.getAgentId(), draft.getPayload());
            lastActivityMillis = System.currentTimeMillis();
            appendBacklog(event, sessionSeq);
            if (event.isTerminal()) terminal.set(true);
            if (SessionEventClock.isDurable(event.getEventType())) {
                // GREATEST 回写；失败只 WARN，不阻断已分配 seq 的事件发布。
                sessionEventClock.persist(scope.getSessionId(), sessionSeq);
            }
            for (RuntimeEventSubscriber subscriber : subscribers) {
                try {
                    subscriber.onEvent(event);
                } catch (Exception e) {
                    log.info("runtime event subscriber closed, runId={}, eventId={}, errorType={}",
                            event.getRunId(), event.getEventId(), e.getClass().getSimpleName());
                    subscribers.remove(subscriber);
                }
            }
        }

        /** 有界双上限：淘汰最旧帧，至少保留最新一帧；只记录非敏感计数。 */
        private void appendBacklog(RuntimeEvent event, long sessionSeq) {
            BacklogFrame frame = new BacklogFrame(event, sessionSeq, eventBytes(event));
            backlog.addLast(frame);
            eventSeqByEventId.put(event.getEventId(), sessionSeq);
            backlogBytes += frame.bytes();
            while (backlog.size() > MAX_BACKLOG_EVENTS
                    || (backlogBytes > MAX_BACKLOG_BYTES && backlog.size() > 1)) {
                BacklogFrame evicted = backlog.removeFirst();
                eventSeqByEventId.remove(evicted.event().getEventId(), evicted.sessionSeq());
                backlogBytes -= evicted.bytes();
                evictedEvents++;
                evictedBytes += evicted.bytes();
            }
            if (evictedEvents > 0) {
                log.debug("runtime backlog evicted oldest frames, runId={}, events={}, bytes={}, current={}",
                        scope.getRunId(), evictedEvents, evictedBytes, backlog.size());
            }
        }

        /**
         * T-20261217-293（D277）：直接按 UTF-8 字节口径序列化计数（toJSONBytes），
         * 避免旧实现先整包生成 JSON String 再编码出第二份 byte[] 的大对象复制；
         * 字节输出与旧实现 {@code toJSONString(...).getBytes(UTF_8)} 完全一致（含 occurredAt 毫秒口径）。
         */
        private int eventBytes(RuntimeEvent event) {
            return JSON.toJSONBytes(event, SerializerFeature.DisableCircularReferenceDetect).length;
        }

        private boolean isValidPersistedProgress(RuntimeEventDraft draft) {
            if (draft.getEventType() != com.flocier.domain.agent.runtime.event.RuntimeEventType.TOOL_PROGRESS) {
                return true;
            }
            if (!(draft.getPayload() instanceof com.flocier.domain.agent.runtime.event.ToolProgressPayload payload)) {
                return false;
            }
            return draft.getEventId() != null
                    && !draft.getEventId().isBlank()
                    && draft.getEventId().equals(payload.getRuntimeEventId());
        }

        private String eventId(RuntimeEventDraft draft) {
            return draft.getEventId() == null || draft.getEventId().isBlank()
                    ? UUID.randomUUID().toString()
                    : draft.getEventId();
        }

        private boolean sameIdentity(RuntimeEventDraft draft) {
        return scope.getSessionId().equals(draft.getSessionId()) && scope.getRunId().equals(draft.getRunId())
                && scope.getRequestId().equals(draft.getRequestId()) && scope.getAgentId().equals(draft.getAgentId());
        }
    }

    private record BacklogFrame(RuntimeEvent event, long sessionSeq, int bytes) {
    }
}
