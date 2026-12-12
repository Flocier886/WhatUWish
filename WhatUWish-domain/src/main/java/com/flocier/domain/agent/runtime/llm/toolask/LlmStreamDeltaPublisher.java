package com.flocier.domain.agent.runtime.llm.toolask;

import com.flocier.domain.agent.runtime.event.LlmStreamDeltaPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.runtime.event.RuntimeEventToolPresentation;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.ToolArgsDeltaPayload;
import com.flocier.domain.agent.runtime.llm.LlmStreamAggregator;
import lombok.extern.slf4j.Slf4j;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.LongSupplier;

/**
 * 把 {@link LlmStreamAggregator} 的增量按帧投影为 live-only {@code LLM_STREAM_DELTA}
 * 与 {@code TOOL_ARGS_DELTA}。
 *
 * <p>契约（T-11 §4.1 v1.1 / T-142a）：同一 {@code llmInvocationId + channel} 内
 * {@code chunkIndex} 从 1 严格递增；空白增量合法；单条 {@code text} ≤ 2000 字符且不拆代理对；
 * 正文/思考节流默认 80ms 或累计 32 字符发一帧。工具参数按 {@code toolCallId} 独立计数，
 * 只发布聚合器给出的新增后缀，逐帧脱敏并限制在 2000 字符。发布失败不得影响权威聚合结果。</p>
 *
 * <p>本类每次 LLM 调用新建一个实例；{@code accept}/{@code flush} 可能分别来自
 * Reactor 订阅线程与调用线程，因此方法同步。</p>
 */
@Slf4j
public final class LlmStreamDeltaPublisher {

    /** 契约允许 50–100ms；默认取中位。 */
    public static final long THROTTLE_MILLIS = 80L;
    /** 契约允许累计 24–64 字符；默认取中位。 */
    public static final int THROTTLE_CHARS = 32;

    private final String llmInvocationId;
    private final Integer stepNo;
    private final String sessionId;
    private final String runId;
    private final String requestId;
    private final String agentId;
    private final RuntimeEventPublisher runtimeEventPublisher;
    private final LongSupplier clockMillis;
    private final long throttleMillis;
    private final int throttleChars;

    private final Pending content = new Pending(LlmStreamDeltaPayload.CHANNEL_CONTENT);
    private final Pending reasoning = new Pending(LlmStreamDeltaPayload.CHANNEL_REASONING);
    /** 每个 toolCallId 一个独立 chunkIndex；Map 访问都在 synchronized 方法内。 */
    private final Map<String, ToolCallPending> toolArgs = new LinkedHashMap<>();

    public LlmStreamDeltaPublisher(String llmInvocationId, Integer stepNo, String sessionId, String runId,
                                   String requestId, String agentId,
                                   RuntimeEventPublisher runtimeEventPublisher) {
        this(llmInvocationId, stepNo, sessionId, runId, requestId, agentId,
                runtimeEventPublisher, System::currentTimeMillis, THROTTLE_MILLIS, THROTTLE_CHARS);
    }

    LlmStreamDeltaPublisher(String llmInvocationId, Integer stepNo, String sessionId, String runId,
                            String requestId, String agentId, RuntimeEventPublisher runtimeEventPublisher,
                            LongSupplier clockMillis, long throttleMillis, int throttleChars) {
        this.llmInvocationId = llmInvocationId;
        this.stepNo = stepNo;
        this.sessionId = sessionId;
        this.runId = runId;
        this.requestId = requestId;
        this.agentId = agentId;
        this.runtimeEventPublisher = runtimeEventPublisher == null
                ? RuntimeEventPublisher.noop() : runtimeEventPublisher;
        this.clockMillis = clockMillis == null ? System::currentTimeMillis : clockMillis;
        this.throttleMillis = throttleMillis;
        this.throttleChars = Math.max(1, throttleChars);
    }

    /** 接收一个聚合增量；内容/思考分别按帧合并。 */
    public synchronized void accept(LlmStreamAggregator.Delta delta) {
        if (delta == null) {
            return;
        }
        long now = clockMillis.getAsLong();
        append(content, delta.content(), now);
        append(reasoning, delta.reasoning(), now);
        publishToolCallDeltas(delta.toolCalls());
    }

    /**
     * 流正常结束后把剩余增量补发完；必须在最终 {@code LLM_REASONING}/{@code LLM_RESPONSE}
     * 之前调用。失败或取消路径不 flush，避免 RUN_FAILED 之后继续增长。
     */
    public synchronized void flush() {
        long now = clockMillis.getAsLong();
        emitPending(content, now);
        emitPending(reasoning, now);
    }

    private void append(Pending pending, String text, long now) {
        if (text == null || text.isEmpty()) {
            return;
        }
        pending.buffer.append(text);
        if (!pending.emitted
                || pending.buffer.length() >= throttleChars
                || now - pending.lastEmitAt >= throttleMillis) {
            emitPending(pending, now);
        }
    }

    private void emitPending(Pending pending, long now) {
        if (pending.buffer.length() == 0) {
            return;
        }
        String text = pending.buffer.toString();
        pending.buffer.setLength(0);
        for (String part : split(text)) {
            publish(pending, part);
        }
        pending.emitted = true;
        pending.lastEmitAt = now;
    }

    /**
     * 工具参数不节流：聚合器已把累计网关去重为新增后缀，这里立即发布，保证
     * {@code TOOL_STARTED} 之前参数草稿完整送达。无 id 的分片无法被前端合并，直接丢弃。
     */
    private void publishToolCallDeltas(List<LlmStreamAggregator.ToolCallDelta> deltas) {
        if (deltas == null || deltas.isEmpty()) {
            return;
        }
        for (LlmStreamAggregator.ToolCallDelta delta : deltas) {
            if (delta == null || delta.toolCallId() == null || delta.toolCallId().isBlank()
                    || delta.argumentsDelta() == null || delta.argumentsDelta().isEmpty()) {
                continue;
            }
            String sanitized = RuntimeEventToolPresentation.sanitizeArgumentsDelta(delta.argumentsDelta());
            if (sanitized == null || sanitized.isEmpty()) {
                continue;
            }
            ToolCallPending pending = toolArgs.computeIfAbsent(
                    delta.toolCallId(), id -> new ToolCallPending(id, delta.toolName()));
            if (pending.toolName == null || pending.toolName.isBlank()) {
                pending.toolName = delta.toolName();
            }
            for (String part : split(sanitized, ToolArgsDeltaPayload.MAX_ARGUMENTS_DELTA_LENGTH)) {
                publishToolArgs(pending, part);
            }
        }
    }

    private void publishToolArgs(ToolCallPending pending, String text) {
        RuntimeEventDraft draft = new RuntimeEventDraft(
                RuntimeEventType.TOOL_ARGS_DELTA,
                Instant.now(),
                sessionId,
                runId,
                requestId,
                agentId,
                new ToolArgsDeltaPayload(llmInvocationId, stepNo, pending.toolCallId,
                        pending.toolName, text, pending.chunkIndex + 1)
        );
        if (!draft.hasRequiredIdentity()) {
            log.debug("Tool args delta skipped because identity is incomplete, runId={}, toolCallId={}",
                    runId, pending.toolCallId);
            return;
        }
        try {
            runtimeEventPublisher.publish(draft);
            pending.chunkIndex++;
        } catch (RuntimeException failure) {
            // Live 展示失败不能破坏权威聚合；未成功发布的帧不占用 chunkIndex。
            log.warn("Tool args delta publish failed, runId={}, toolCallId={}, errorType={}",
                    runId, pending.toolCallId, failure.getClass().getSimpleName());
        }
    }

    private void publish(Pending pending, String text) {
        RuntimeEventDraft draft = new RuntimeEventDraft(
                RuntimeEventType.LLM_STREAM_DELTA,
                Instant.now(),
                sessionId,
                runId,
                requestId,
                agentId,
                new LlmStreamDeltaPayload(llmInvocationId, stepNo, pending.channel,
                        pending.chunkIndex + 1, text)
        );
        if (!draft.hasRequiredIdentity()) {
            log.debug("LLM stream delta skipped because identity is incomplete, runId={}, channel={}",
                    runId, pending.channel);
            return;
        }
        try {
            runtimeEventPublisher.publish(draft);
            pending.chunkIndex++;
        } catch (RuntimeException failure) {
            // Live 展示失败不能破坏权威聚合；未成功发布的帧不占用 chunkIndex。
            log.warn("LLM stream delta publish failed, runId={}, channel={}, errorType={}",
                    runId, pending.channel, failure.getClass().getSimpleName());
        }
    }

    /** 按契约上限切分；按 code point 边界避免拆开 emoji 代理对。 */
    static List<String> split(String text) {
        return split(text, LlmStreamDeltaPayload.MAX_TEXT_LENGTH);
    }

    static List<String> split(String text, int limit) {
        if (text == null || text.isEmpty()) {
            return List.of();
        }
        limit = Math.max(1, limit);
        if (text.length() <= limit) {
            return List.of(text);
        }
        List<String> parts = new ArrayList<>();
        int start = 0;
        while (start < text.length()) {
            int end = Math.min(text.length(), start + limit);
            if (end < text.length() && Character.isHighSurrogate(text.charAt(end - 1))) {
                end--;
            }
            if (end <= start) {
                // 理论上仅在 limit=1 时出现；保险起见把该代理对整体保留。
                end = Math.min(text.length(), start + 2);
            }
            parts.add(text.substring(start, end));
            start = end;
        }
        return parts;
    }

    private static final class ToolCallPending {
        private final String toolCallId;
        private String toolName;
        private int chunkIndex;

        private ToolCallPending(String toolCallId, String toolName) {
            this.toolCallId = toolCallId;
            this.toolName = toolName;
        }
    }

    private static final class Pending {
        private final String channel;
        private final StringBuilder buffer = new StringBuilder();
        private int chunkIndex;
        private long lastEmitAt;
        private boolean emitted;

        private Pending(String channel) {
            this.channel = channel;
        }
    }
}
