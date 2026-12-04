package com.flocier.trigger.http;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.serializer.SerializerFeature;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeHistoryEventDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventScope;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventSessionRegistry;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventSubscriber;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventSubscription;
import com.flocier.domain.agent.runtime.event.ArtifactCreatedPayload;
import com.flocier.domain.agent.runtime.event.DesktopControlPayload;
import com.flocier.domain.agent.runtime.event.InputFilePayload;
import com.flocier.domain.agent.runtime.event.LlmResponsePayload;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import com.flocier.domain.agent.runtime.event.RuntimeEventPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.ToolProgressPayload;
import com.flocier.domain.agent.runtime.event.ToolResultPayload;
import com.flocier.domain.agent.runtime.event.ToolStartedPayload;
import java.io.IOException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.atomic.AtomicBoolean;
import lombok.extern.slf4j.Slf4j;
import org.springframework.util.StringUtils;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyEmitter;

/**
 * Runtime Event v1 的 SSE 协议适配器。
 *
 * <p>SSE 帧格式与 {@link ResponseBodyEmitter} 只允许停留在 trigger 侧；case 层仅提供
 * 协议无关的订阅注册表。连接完成、超时或出错时自动释放订阅与心跳。</p>
 */
@Slf4j
final class RuntimeEventSseEmitterSubscription implements RuntimeEventSubscriber, AutoCloseable {

    private final ResponseBodyEmitter emitter;
    private final RuntimeEventSessionRegistry registry;
    private final RuntimeEventScope scope;
    private final AtomicBoolean closed = new AtomicBoolean();
    private RuntimeEventSubscription subscription;
    private ScheduledFuture<?> heartbeat;

    private RuntimeEventSseEmitterSubscription(
            ResponseBodyEmitter emitter,
            RuntimeEventSessionRegistry registry,
            RuntimeEventScope scope
    ) {
        this.emitter = emitter;
        this.registry = registry;
        this.scope = scope;
    }

    /** 建立订阅并注册生命周期回调；返回后调用方可以开始调度 Run。 */
    static RuntimeEventSseEmitterSubscription open(
            ResponseBodyEmitter emitter,
            RuntimeEventSessionRegistry registry,
            RuntimeEventScope scope
    ) {
        RuntimeEventSseEmitterSubscription adapter = new RuntimeEventSseEmitterSubscription(emitter, registry, scope);
        adapter.subscription = registry.subscribe(scope, adapter);
        emitter.onCompletion(adapter::close);
        emitter.onTimeout(adapter::close);
        emitter.onError(error -> adapter.close());
        adapter.heartbeat = registry.scheduleHeartbeat(adapter);
        return adapter;
    }

    @Override
    public void onEvent(RuntimeEvent event) throws Exception {
        if (closed.get()) return;
        emitter.send(frame(event));
        if (event.isTerminal()) close();
    }

    @Override
    public void onHeartbeat() throws Exception {
        if (!closed.get()) emitter.send(heartbeatFrame());
    }

    @Override
    public void close() {
        if (!closed.compareAndSet(false, true)) return;
        if (heartbeat != null) heartbeat.cancel(false);
        if (subscription != null) subscription.close();
        try {
            emitter.complete();
        } catch (Exception e) {
            log.debug("runtime SSE completion ignored, runId={}, errorType={}",
                    scope.getRunId(), e.getClass().getSimpleName());
        }
    }

    static String frame(RuntimeEvent event) {
        return "id: " + event.getEventId() + "\n"
                + "event: runtime-event\n"
                + "data: " + serialize(event) + "\n\n";
    }

    private static String heartbeatFrame() {
        return ": heartbeat " + Instant.now() + "\n\n";
    }

    /**
     * 只读续流：先订阅并缓冲实时事件，再由控制器读取已持久化 replay 后调用 {@link #begin} 合并发送。
     *
     * <p>该连接的 sequence 由服务端重新编排为「持久化前缀 1..K，实时尾部 K+1...」，
     * 保证单连接内严格递增、无重复 sequence；实时事件与持久化事实重叠时按业务身份去重。</p>
     */
    static final class Resume implements RuntimeEventSubscriber, AutoCloseable {

        private final ResponseBodyEmitter emitter;
        private final RuntimeEventScope scope;
        private final AtomicBoolean closed = new AtomicBoolean();
        private final List<RuntimeEvent> buffer = new ArrayList<>();
        private final Set<String> sentEventIds = new HashSet<>();
        private final Set<String> persistedFactKeys = new HashSet<>();
        private final Set<String> liveFactKeys = new HashSet<>();
        private RuntimeEventSubscription subscription;
        private ScheduledFuture<?> heartbeat;
        private long lastSequence;
        private boolean buffering = true;
        private boolean started;
        private boolean terminal;

        private Resume(ResponseBodyEmitter emitter, RuntimeEventScope scope) {
            this.emitter = emitter;
            this.scope = scope;
        }

        /**
         * @param createIfAbsent true 时没有实时会话会新建（仅当同进程 worker 仍在运行）；
         *                       false 时只挂接已有会话。
         */
        static Resume open(ResponseBodyEmitter emitter, RuntimeEventSessionRegistry registry,
                           RuntimeRunReplayDTO run, boolean createIfAbsent) {
            RuntimeEventScope scope = new RuntimeEventScope(run.getSessionId(), run.getRunId(),
                    run.getRequestId(), run.getAgentId());
            Resume stream = new Resume(emitter, scope);
            if (createIfAbsent) {
                stream.subscription = registry.subscribe(scope, stream);
            } else {
                stream.subscription = registry.subscribeIfPresent(scope, stream).orElse(null);
            }
            emitter.onCompletion(stream::close);
            emitter.onTimeout(stream::close);
            emitter.onError(error -> stream.close());
            stream.heartbeat = registry.scheduleHeartbeat(stream);
            return stream;
        }

        /**
         * 发送已持久化前缀并切换到实时尾部。
         *
         * @param workerAlive 读取 replay 后再次确认同进程 worker 仍在运行；
         *                    否则补发完就关闭，不留下永不结束的空连接。
         */
        void begin(RuntimeRunReplayDTO fresh, String lastEventId, boolean workerAlive) {
            synchronized (this) {
                if (closed.get()) return;
                started = true;
                for (RuntimeHistoryEventDTO event : eventsAfter(fresh.getEvents(), lastEventId)) {
                    if (terminal) break;
                    if (!sentEventIds.add(event.getEventId())) continue;
                    try {
                        send(historyFrame(event));
                    } catch (IOException failure) {
                        close();
                        return;
                    }
                    lastSequence = Math.max(lastSequence, event.getSequence());
                    String key = factKey(event.getEventType(), event.getPayload());
                    if (key != null) persistedFactKeys.add(key);
                    terminal = isTerminalType(event.getEventType());
                }
                // 订阅后到读取 replay 之间发布的事件先按业务身份去重，再按到达顺序补发。
                for (RuntimeEvent event : buffer) forwardLocked(event);
                buffer.clear();
                boolean terminalRun = terminal || isTerminalStatus(fresh.getStatus());
                if (closed.get()) return;
                buffering = false;
                if (terminalRun || subscription == null || !workerAlive) close();
            }
        }

        @Override
        public void onEvent(RuntimeEvent event) {
            synchronized (this) {
                if (closed.get()) return;
                if (!started || buffering) {
                    buffer.add(event);
                    return;
                }
                forwardLocked(event);
            }
        }

        @Override
        public void onHeartbeat() {
            synchronized (this) {
                if (closed.get() || !started) return;
                try {
                    send(heartbeatFrame());
                } catch (IOException failure) {
                    close();
                }
            }
        }

        @Override
        public void close() {
            if (!closed.compareAndSet(false, true)) return;
            if (heartbeat != null) heartbeat.cancel(false);
            if (subscription != null) subscription.close();
            try {
                emitter.complete();
            } catch (Exception e) {
                log.debug("runtime resume SSE completion ignored, runId={}, errorType={}",
                        scope.getRunId(), e.getClass().getSimpleName());
            }
        }

        private void forwardLocked(RuntimeEvent event) {
            if (closed.get() || terminal || !sentEventIds.add(event.getEventId())) return;
            String key = factKey(event.getEventType().name(), event.getPayload());
            if (key != null && (persistedFactKeys.contains(key) || !liveFactKeys.add(key))) return;
            long sequence = ++lastSequence;
            try {
                send(historyFrame(toHistory(event, sequence)));
            } catch (IOException failure) {
                close();
                return;
            }
            if (event.isTerminal()) {
                terminal = true;
                close();
            }
        }

        private void send(String frame) throws IOException {
            emitter.send(frame);
        }
    }

    /** 终态 Run 或 worker 已不在本进程：只发送已持久化事件后关闭，不创建实时会话。 */
    static void writeReplayOnly(ResponseBodyEmitter emitter, RuntimeRunReplayDTO run, String lastEventId) {
        try {
            for (RuntimeHistoryEventDTO event : eventsAfter(run.getEvents(), lastEventId)) {
                emitter.send(historyFrame(event));
            }
            emitter.complete();
        } catch (Exception failure) {
            log.debug("runtime resume replay-only stream closed, runId={}, errorType={}",
                    run.getRunId(), failure.getClass().getSimpleName());
            try {
                emitter.complete();
            } catch (Exception ignored) {
                // 连接已由容器关闭。
            }
        }
    }

    static List<RuntimeHistoryEventDTO> eventsAfter(List<RuntimeHistoryEventDTO> events, String lastEventId) {
        if (events == null || events.isEmpty()) return List.of();
        List<RuntimeHistoryEventDTO> ordered = events.stream()
                .filter(Objects::nonNull)
                .sorted(Comparator.comparingLong(RuntimeHistoryEventDTO::getSequence))
                .toList();
        if (!StringUtils.hasText(lastEventId)) return ordered;
        for (int index = 0; index < ordered.size(); index++) {
            if (lastEventId.equals(ordered.get(index).getEventId())) {
                return ordered.subList(index + 1, ordered.size());
            }
        }
        // 未知/属于其它 Run 的 cursor：从第一条已持久化事件补发，不报错。
        return ordered;
    }

    private static RuntimeHistoryEventDTO toHistory(RuntimeEvent event, long sequence) {
        return new RuntimeHistoryEventDTO(event.getSchemaVersion(), event.getEventId(), sequence,
                event.getEventType().name(), event.getOccurredAt(), event.getSessionId(), event.getRunId(),
                event.getRequestId(), event.getAgentId(), event.getPayload());
    }

    static String historyFrame(RuntimeHistoryEventDTO event) {
        return "id: " + event.getEventId() + "\n"
                + "event: runtime-event\n"
                + "data: " + serialize(event) + "\n\n";
    }

    /**
     * 同一 payload 内 preview 实例会被 payload.preview 与 payload.view.preview 共享；
     * 关闭循环引用检测，避免 fastjson 把第二次出现写成 {"$ref": ...}。
     */
    private static String serialize(Object event) {
        return JSON.toJSONString(event, SerializerFeature.DisableCircularReferenceDetect);
    }

    static boolean isTerminalStatus(String status) {
        return StringUtils.hasText(status) && !"RUNNING".equalsIgnoreCase(status);
    }

    private static boolean isTerminalType(String eventType) {
        return RuntimeEventType.RUN_COMPLETED.name().equals(eventType)
                || RuntimeEventType.RUN_FAILED.name().equals(eventType)
                || RuntimeEventType.RUN_WAITING_USER_INPUT.name().equals(eventType)
                || RuntimeEventType.RUN_CANCELLED.name().equals(eventType);
    }

    /**
     * 实时事件与持久化 replay 使用不同的 eventId（实时临时 ID vs 回放派生的稳定前缀），
     * 因此重叠判定必须落到业务身份上，而不是 raw eventId。
     */
    static String factKey(String eventType, Object payload) {
        if (!(payload instanceof RuntimeEventPayload)) return null;
        if (payload instanceof LlmResponsePayload value) return eventType + ":llm:" + value.getLlmInvocationId();
        if (payload instanceof ToolStartedPayload value) return eventType + ":tool:" + value.getToolInvocationId();
        if (payload instanceof ToolResultPayload value) return eventType + ":tool:" + value.getToolInvocationId();
        if (payload instanceof ArtifactCreatedPayload value) return eventType + ":artifact:" + value.getArtifactId();
        if (payload instanceof InputFilePayload value) return eventType + ":file:" + value.getFileId();
        if (payload instanceof DesktopControlPayload value) return eventType + ":desktop:" + value.getControlId();
        if (payload instanceof ToolProgressPayload value) return eventType + ":progress:" + value.getRuntimeEventId();
        if (RuntimeEventType.RUN_STARTED.name().equals(eventType)
                || RuntimeEventType.RUN_COMPLETED.name().equals(eventType)
                || RuntimeEventType.RUN_FAILED.name().equals(eventType)
                || RuntimeEventType.RUN_CANCELLED.name().equals(eventType)
                || RuntimeEventType.RUN_WAITING_USER_INPUT.name().equals(eventType)) {
            return eventType + ":run";
        }
        return null;
    }
}
