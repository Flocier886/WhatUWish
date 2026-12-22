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
import com.flocier.domain.agent.runtime.event.LlmFailedPayload;
import com.flocier.domain.agent.runtime.event.LlmResponsePayload;
import com.flocier.domain.agent.runtime.event.LlmStreamDeltaPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import com.flocier.domain.agent.runtime.event.RuntimeEventPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.RunSupersededPayload;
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

    /**
     * 派发失败时释放订阅与心跳，但不完成 emitter：调用方随后会把异常交给统一错误响应，
     * 由框架写入 409/5xx。避免未返回的 emitter 在 registry 中永久占用一个订阅者。
     */
    void detach() {
        if (!closed.compareAndSet(false, true)) return;
        if (heartbeat != null) heartbeat.cancel(false);
        if (subscription != null) subscription.close();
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
        private final RuntimeEventSessionRegistry registry;
        private final RuntimeEventScope scope;
        private final boolean sessionSeqIds;
        private final AtomicBoolean closed = new AtomicBoolean();
        private final List<RuntimeEvent> buffer = new ArrayList<>();
        private final Set<String> sentEventIds = new HashSet<>();
        private final Set<String> persistedFactKeys = new HashSet<>();
        private final Set<String> persistedFinalChannels = new HashSet<>();
        private final Set<String> liveFactKeys = new HashSet<>();
        /** 挂接时 registry 中的历史 live 帧快照；只覆盖订阅前的断线窗口。 */
        private List<RuntimeEvent> backlog = List.of();
        /** 与 backlog 同序的会话 seq；数字游标只作用于这些 live 帧。 */
        private List<Long> backlogSessionSeq = List.of();
        private RuntimeEventSubscription subscription;
        private ScheduledFuture<?> heartbeat;
        private long lastSequence;
        private boolean buffering = true;
        private boolean started;
        private boolean terminal;

        private Resume(ResponseBodyEmitter emitter, RuntimeEventSessionRegistry registry,
                       RuntimeEventScope scope, boolean sessionSeqIds) {
            this.emitter = emitter;
            this.registry = registry;
            this.scope = scope;
            this.sessionSeqIds = sessionSeqIds;
        }

        /**
         * @param createIfAbsent true 时没有实时会话会新建（仅当同进程 worker 仍在运行）；
         *                       false 时只挂接已有会话。
         */
        static Resume open(ResponseBodyEmitter emitter, RuntimeEventSessionRegistry registry,
                           RuntimeRunReplayDTO run, boolean createIfAbsent) {
            return open(emitter, registry, run, createIfAbsent, false);
        }

        /**
         * @param sessionSeqIds true 时会话跟随流的 live 帧 {@code id:} 使用会话 seq；
         *                      replay 前缀与 per-run 端点仍使用 eventId。
         */
        static Resume open(ResponseBodyEmitter emitter, RuntimeEventSessionRegistry registry,
                           RuntimeRunReplayDTO run, boolean createIfAbsent, boolean sessionSeqIds) {
            RuntimeEventScope scope = new RuntimeEventScope(run.getSessionId(), run.getRunId(),
                    run.getRequestId(), run.getAgentId());
            Resume stream = new Resume(emitter, registry, scope, sessionSeqIds);
            registry.attach(scope, stream, createIfAbsent).ifPresent(attachment -> {
                stream.subscription = attachment.subscription();
                stream.backlog = attachment.backlog();
                stream.backlogSessionSeq = attachment.backlogSessionSeq();
            });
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
                List<RuntimeHistoryEventDTO> replayEvents = fresh.getEvents() == null
                        ? List.of() : fresh.getEvents();
                // P1-1：去重集合必须基于「全量已持久化事实」，不能只看本次 cursor 之后补发的前缀。
                // 否则带 replay 游标刷新时，backlog 中已在旧页面展示过的持久化事实会被重发。
                for (RuntimeHistoryEventDTO event : replayEvents) {
                    String key = factKey(event.getEventType(), event.getPayload());
                    if (key != null) persistedFactKeys.add(key);
                    recordPersistedFinalChannel(event.getEventType(), event.getPayload());
                }
                // P1-2：页面已加载 replay sequence 1..N；续接新帧必须从 N+1 开始，
                // 不能因为 cursor 是最后一条 replay 事件（前缀为空）而从 1 重新开始。
                lastSequence = 0L;
                for (RuntimeHistoryEventDTO event : replayEvents) {
                    lastSequence = Math.max(lastSequence, event.getSequence());
                }
                // 纯数字游标按会话 seq 处理：不参与 eventId 匹配，durable replay 前缀照常补发。
                Long sessionCursor = parseSessionSeqCursor(lastEventId);
                for (RuntimeHistoryEventDTO event : sessionCursor != null
                        ? eventsAfter(replayEvents, null)
                        : eventsAfter(replayEvents, lastEventId)) {
                    if (terminal) break;
                    if (!sentEventIds.add(event.getEventId())) continue;
                    try {
                        send(historyFrame(event));
                    } catch (IOException failure) {
                        close();
                        return;
                    }
                    lastSequence = Math.max(lastSequence, event.getSequence());
                    terminal = isTerminalType(event.getEventType());
                }
                // T-20261206-14：补发订阅前断线窗口内的 live-only 帧（如 LLM_STREAM_DELTA）。
                // eventId 游标按原始 live sequence 跳过已覆盖区间（P2-3）；数字游标按会话 seq
                // 跳过 backlog 中 seq ≤ cursor 的帧，未知/过大数字不报错。
                List<RuntimeEvent> retained = backlog;
                List<Long> retainedSeqs = backlogSessionSeq;
                backlog = List.of();
                backlogSessionSeq = List.of();
                // T-20261217-293（D274）：live-only cursor 的客户端已见 sequence 可能高于 replay max，
                // 新帧必须从 max(replayMax, servedCutoff)+1 开始，避免与客户端已见 live sequence 相撞。
                // replay cursor 保持从 replay max+1 衔接（servedCutoff 只用于跳过 backlog 中已覆盖的 live 副本）。
                boolean replayCursor = isReplayCursor(replayEvents, lastEventId);
                long servedCutoff = sessionCursor != null ? 0L
                        : servedCutoff(retained, replayEvents, lastEventId);
                if (sessionCursor == null && !replayCursor) {
                    lastSequence = Math.max(lastSequence, servedCutoff);
                }
                for (int index = 0; index < retained.size(); index++) {
                    if (terminal || closed.get()) break;
                    RuntimeEvent event = retained.get(index);
                    long eventSessionSeq = index < retainedSeqs.size() ? retainedSeqs.get(index) : 0L;
                    if (sessionCursor != null) {
                        if (eventSessionSeq > 0L && eventSessionSeq <= sessionCursor) continue;
                    } else if (event.getSequence() <= servedCutoff) {
                        continue;
                    }
                    forwardLocked(event, eventSessionSeq);
                }
                // 订阅后到读取 replay 之间发布的事件先按业务身份去重，再按到达顺序补发。
                for (RuntimeEvent event : buffer) {
                    long eventSessionSeq = registry.sessionSeq(scope.getRunId(), event.getEventId());
                    if (sessionCursor != null && eventSessionSeq > 0L && eventSessionSeq <= sessionCursor) {
                        continue;
                    }
                    forwardLocked(event, eventSessionSeq);
                }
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
            forwardLocked(event, registry.sessionSeq(scope.getRunId(), event.getEventId()));
        }

        private void forwardLocked(RuntimeEvent event, long eventSessionSeq) {
            if (closed.get() || terminal || !sentEventIds.add(event.getEventId())) return;
            if (event.getPayload() instanceof LlmStreamDeltaPayload delta
                    && persistedFinalChannels.contains(finalChannelKey(delta.getLlmInvocationId(), delta.getChannel()))) {
                // 该通道最终 LLM_RESPONSE/LLM_REASONING 已进入持久化前缀；不再补发旧 delta。
                return;
            }
            String key = factKey(event.getEventType().name(), event.getPayload());
            if (key != null && (persistedFactKeys.contains(key) || !liveFactKeys.add(key))) return;
            long sequence = ++lastSequence;
            try {
                RuntimeHistoryEventDTO history = toHistory(event, sequence);
                // 会话跟随流的 live 帧使用会话 seq；per-run 端点保持 eventId。
                send(sessionSeqIds ? historyFrame(history, eventSessionSeq) : historyFrame(history));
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

        private static boolean isReplayCursor(List<RuntimeHistoryEventDTO> replayEvents, String lastEventId) {
            if (!StringUtils.hasText(lastEventId) || replayEvents == null) return false;
            for (RuntimeHistoryEventDTO event : replayEvents) {
                if (lastEventId.equals(event.getEventId())) return true;
            }
            return false;
        }

        /**
         * cursor 在 live 缓冲中对应到的最晚原始 sequence。
         *
         * <p>cursor 是 backlog 的 live eventId 时直接使用该帧；是 replay 持久化 eventId 时
         * 用其业务 factKey 找 backlog 中的 live 副本。D275：若 replay cursor 没有 factKey
         * （理论边界，如非持久化类型），仅在 backlog 中存在同事件类型且 occurredAt 完全一致
         * 的 live 副本时认定覆盖，绝不按序号/时间区间宽泛跳过；找不到时返回 0，保留全部
         * backlog（可能重复但绝不丢失），由 factKey 去重与有界窗口兜底。</p>
         */
        private static long servedCutoff(List<RuntimeEvent> retained,
                                         List<RuntimeHistoryEventDTO> replayEvents, String lastEventId) {
            if (!StringUtils.hasText(lastEventId)) return 0L;
            RuntimeHistoryEventDTO cursorReplay = null;
            for (RuntimeHistoryEventDTO event : replayEvents) {
                if (lastEventId.equals(event.getEventId())) {
                    cursorReplay = event;
                    break;
                }
            }
            String cursorFactKey = cursorReplay == null ? null
                    : factKey(cursorReplay.getEventType(), cursorReplay.getPayload());
            long cutoff = 0L;
            for (RuntimeEvent event : retained) {
                boolean matches = lastEventId.equals(event.getEventId())
                        || (cursorFactKey != null
                                && cursorFactKey.equals(factKey(event.getEventType().name(), event.getPayload())))
                        || (cursorReplay != null && cursorFactKey == null
                                && matchesNoFactKeyCursor(event, cursorReplay));
                if (matches) cutoff = Math.max(cutoff, event.getSequence());
            }
            return cutoff;
        }

        /** 无 factKey cursor 的精确兜底：类型相同且 occurredAt 完全一致才算同一条 live 副本。 */
        private static boolean matchesNoFactKeyCursor(RuntimeEvent event, RuntimeHistoryEventDTO cursor) {
            if (!event.getEventType().name().equals(cursor.getEventType())) return false;
            return cursor.getOccurredAt() != null
                    && cursor.getOccurredAt().equals(event.getOccurredAt());
        }

        /** 记录已持久化的最终 LLM 通道，避免续接时在其后再补发旧 delta。 */
        private void recordPersistedFinalChannel(String eventType, Object payload) {
            if (!(payload instanceof LlmResponsePayload value)) return;
            String channel = RuntimeEventType.LLM_RESPONSE.name().equals(eventType)
                    ? LlmStreamDeltaPayload.CHANNEL_CONTENT
                    : RuntimeEventType.LLM_REASONING.name().equals(eventType)
                            ? LlmStreamDeltaPayload.CHANNEL_REASONING
                            : null;
            if (channel != null) persistedFinalChannels.add(finalChannelKey(value.getLlmInvocationId(), channel));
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

    /**
     * 纯数字游标视为会话 seq；非数字保持 eventId 语义。
     * 超出 long 范围的纯数字按「已超过水位」处理，不报错。
     */
    static Long parseSessionSeqCursor(String lastEventId) {
        if (!StringUtils.hasText(lastEventId)) return null;
        for (int index = 0; index < lastEventId.length(); index++) {
            char value = lastEventId.charAt(index);
            if (value < '0' || value > '9') return null;
        }
        try {
            return Long.parseLong(lastEventId);
        } catch (NumberFormatException overflow) {
            return Long.MAX_VALUE;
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
        return historyFrame(event, 0L);
    }

    /** 会话 seq 有效时用十进制字符串作为 SSE id；否则回退 eventId（兼容 unknown 帧）。 */
    static String historyFrame(RuntimeHistoryEventDTO event, long sessionSeq) {
        String id = sessionSeq > 0L ? Long.toString(sessionSeq) : event.getEventId();
        return "id: " + id + "\n"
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
     *
     * <p>D216 去重契约：仅下列事件有业务身份并参与续流去重：
     * {@code LLM_RESPONSE/LLM_REASONING/LLM_FAILED -> llmInvocationId}、
     * {@code LLM_STREAM_DELTA -> llmInvocationId+channel+chunkIndex}、
     * {@code TOOL_STARTED/TOOL_RESULT -> toolInvocationId}、{@code TOOL_PROGRESS -> runtimeEventId}、
     * {@code ARTIFACT_CREATED -> artifactId}、{@code INPUT_FILE -> fileId}、
     * {@code DESKTOP_CONTROL -> controlId}、{@code RUN_SUPERSEDED -> runId+supersededByRunId}、
     * {@code RUN_STARTED/RUN_COMPLETED/RUN_FAILED/RUN_CANCELLED/RUN_WAITING_USER_INPUT -> eventType:run}。
     * {@code RUN_STATUS}、{@code REPORT_CONTENT_DELTA}、{@code CONTEXT_USAGE}、{@code LLM_RETRY}、
     * {@code TOOL_ARGS_DELTA} 没有业务身份，不参与跨来源去重（仅按单连接 eventId 去重）；
     * 它们均为非 durable 事件，不进入持久化 replay。</p>
     */
    static String factKey(String eventType, Object payload) {
        if (!(payload instanceof RuntimeEventPayload)) return null;
        if (payload instanceof LlmStreamDeltaPayload value) {
            return eventType + ":delta:" + value.getLlmInvocationId() + ":" + value.getChannel()
                    + ":" + value.getChunkIndex();
        }
        if (payload instanceof LlmResponsePayload value) return eventType + ":llm:" + value.getLlmInvocationId();
        // 失败步骤与 LLM_RESPONSE 同身份口径：续流时实时 LLM_FAILED 必须与回放副本去重。
        if (payload instanceof LlmFailedPayload value) return eventType + ":llm:" + value.getLlmInvocationId();
        if (payload instanceof ToolStartedPayload value) return eventType + ":tool:" + value.getToolInvocationId();
        if (payload instanceof ToolResultPayload value) return eventType + ":tool:" + value.getToolInvocationId();
        if (payload instanceof ArtifactCreatedPayload value) return eventType + ":artifact:" + value.getArtifactId();
        if (payload instanceof InputFilePayload value) return eventType + ":file:" + value.getFileId();
        if (payload instanceof DesktopControlPayload value) return eventType + ":desktop:" + value.getControlId();
        if (payload instanceof RunSupersededPayload value) {
            return eventType + ":superseded:" + value.getRunId() + ":" + value.getSupersededByRunId();
        }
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

    private static String finalChannelKey(String llmInvocationId, String channel) {
        return llmInvocationId + ":" + channel;
    }
}
