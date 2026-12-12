package com.flocier.domain.agent.runtime.llm;

import com.flocier.domain.agent.runtime.agent.RunCancellationToken;
import com.flocier.domain.agent.runtime.agent.RunCancelledException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.ai.chat.messages.AssistantMessage;
import org.springframework.ai.chat.metadata.ChatGenerationMetadata;
import org.springframework.ai.chat.metadata.ChatResponseMetadata;
import org.springframework.ai.chat.metadata.RateLimit;
import org.springframework.ai.chat.metadata.Usage;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.model.Generation;
import org.springframework.util.StringUtils;
import reactor.core.Disposable;
import reactor.core.publisher.Flux;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;

/**
 * 内部聚合模型流式响应，对上层仍只交付一个完整 {@link ChatResponse}。
 *
 * <p>Spring AI 1.1.0 只在流式路径把 {@code reasoningContent} 写入
 * {@link AssistantMessage#getMetadata()}，因此 T-07 必须通过流式调用拿到 reasoning。
 * 本类不向前端发 token；可选的 {@code onDelta} 只服务内部扩展（T-11 再接 Runtime Event）。</p>
 */
@Slf4j
public final class LlmStreamAggregator {

    private static final String[] REASONING_KEYS =
            {"reasoningContent", "reasoning", "thinking", "reasoning_content"};
    private static final int DEFAULT_TIMEOUT_SECONDS = 600;

    private LlmStreamAggregator() {
    }

    /**
     * 单个流式增量；content / reasoning / toolCalls 可能只有其一。
     *
     * <p>保留旧的两参构造：已有观察者只关心正文/思考，不需要感知工具参数分片。</p>
     */
    public record Delta(String content, String reasoning, List<ToolCallDelta> toolCalls) {

        public Delta(String content, String reasoning) {
            this(content, reasoning, List.of());
        }

        public Delta {
            toolCalls = toolCalls == null ? List.of() : List.copyOf(toolCalls);
        }
    }

    /**
     * 单个工具调用的新增参数分片。
     *
     * <p>{@code toolCallId} 可能为空：无 id 分片仍会按“最近一个调用”归并，但发布方必须丢弃
     * 仍无 id 的分片。{@code argumentsDelta} 已是新增后缀（累计网关的重复全文已去重）。</p>
     */
    public record ToolCallDelta(String toolCallId, String toolName, String argumentsDelta) {
    }

    public static ChatResponse aggregate(Flux<ChatResponse> stream, Integer timeoutSeconds,
                                        RunCancellationToken token) {
        return aggregate(stream, timeoutSeconds, token, null);
    }

    public static ChatResponse aggregate(Flux<ChatResponse> stream, Integer timeoutSeconds,
                                        RunCancellationToken token, Consumer<Delta> onDelta) {
        if (stream == null) {
            throw new IllegalArgumentException("stream must not be null");
        }
        State state = new State(onDelta);
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<Throwable> failure = new AtomicReference<>();
        Disposable[] subscription = new Disposable[1];
        Runnable cancelListener = () -> {
            // 取消时必须真正释放流订阅，并唤醒等待线程走取消分支，而不是干等到超时。
            dispose(subscription);
            done.countDown();
        };
        if (token != null) {
            if (token.isCancelled()) {
                throw new RunCancelledException();
            }
            token.onCancel(cancelListener);
        }
        try {
            subscription[0] = stream.subscribe(state::accept, error -> {
                // Reactor 的错误分支不会触发 complete 回调，必须自己唤醒等待线程，
                // 否则网络/网关失败会一直挂到 timeout 后误报为超时。
                failure.set(error);
                done.countDown();
            }, done::countDown);
            int seconds = timeoutSeconds == null || timeoutSeconds <= 0
                    ? DEFAULT_TIMEOUT_SECONDS : timeoutSeconds;
            if (!done.await(seconds, TimeUnit.SECONDS)) {
                dispose(subscription);
                throw new LlmTimeoutException("LLM 流式响应超时", null);
            }
            // 取消优先：取消 dispose 引起的流错误应归类为用户取消，而不是原始流错误。
            if (token != null && token.isCancelled()) {
                throw new RunCancelledException();
            }
            Throwable streamFailure = failure.get();
            if (streamFailure != null) {
                // 保留原始异常类型/实例，避免上游只能看到笼统的“流式失败”。
                if (streamFailure instanceof RuntimeException runtimeFailure) {
                    throw runtimeFailure;
                }
                throw new RuntimeException("LLM 流式响应失败", streamFailure);
            }
            return state.response();
        } catch (InterruptedException interrupted) {
            dispose(subscription);
            Thread.currentThread().interrupt();
            if (token != null && token.isCancelled()) {
                throw new RunCancelledException();
            }
            throw new LlmTimeoutException("LLM 流式响应被中断", interrupted);
        } finally {
            if (token != null) {
                token.removeCancelListener(cancelListener);
            }
            dispose(subscription);
        }
    }

    /**
     * 只有正文、tool_calls 或 reasoning 才算有载荷；仅 finishReason（如 STOP）不算，
     * 否则“只有结束标记”的流会被误判为非空、跳过非流式回退。
     */
    public static boolean hasPayload(ChatResponse response) {
        if (response == null || response.getResult() == null) {
            return false;
        }
        Generation generation = response.getResult();
        AssistantMessage output = generation.getOutput();
        if (output == null) {
            return false;
        }
        if (StringUtils.hasText(output.getText())) {
            return true;
        }
        if (output.getToolCalls() != null && !output.getToolCalls().isEmpty()) {
            return true;
        }
        // 纯空白 reasoning 不构成可交付载荷，仍允许走一次非流式回退。
        return StringUtils.hasText(reasoningFrom(output.getMetadata()));
    }

    private static boolean isEmpty(String value) {
        return value == null || value.isEmpty();
    }

    private static void dispose(Disposable[] subscription) {
        Disposable disposable = subscription[0];
        if (disposable != null && !disposable.isDisposed()) {
            disposable.dispose();
        }
    }

    private static final class State {
        private final Consumer<Delta> onDelta;
        private final StringBuilder content = new StringBuilder();
        private final StringBuilder reasoning = new StringBuilder();
        private final List<ToolCallAccumulator> toolCalls = new ArrayList<>();
        private final Map<String, ToolCallAccumulator> toolCallsById = new LinkedHashMap<>();
        private String finishReason;
        private String id;
        private String model;
        private String systemFingerprint;
        private Usage usage;
        private RateLimit rateLimit;

        private State(Consumer<Delta> onDelta) {
            this.onDelta = onDelta;
        }

        private void accept(ChatResponse chunk) {
            if (chunk == null) {
                return;
            }
            ChatResponseMetadata metadata = chunk.getMetadata();
            if (metadata != null) {
                if (StringUtils.hasText(metadata.getId())) {
                    id = metadata.getId();
                }
                if (StringUtils.hasText(metadata.getModel())) {
                    model = metadata.getModel();
                }
                if (metadata.containsKey("system-fingerprint")) {
                    Object fingerprint = metadata.get("system-fingerprint");
                    if (fingerprint != null && StringUtils.hasText(String.valueOf(fingerprint))) {
                        systemFingerprint = String.valueOf(fingerprint);
                    }
                }
                if (metadata.getUsage() != null) {
                    usage = metadata.getUsage();
                }
                if (metadata.getRateLimit() != null) {
                    rateLimit = metadata.getRateLimit();
                }
            }
            Generation generation = chunk.getResult();
            if (generation == null) {
                return;
            }
            if (generation.getMetadata() != null
                    && StringUtils.hasText(generation.getMetadata().getFinishReason())) {
                finishReason = generation.getMetadata().getFinishReason();
            }
            AssistantMessage output = generation.getOutput();
            if (output == null) {
                return;
            }
            String contentDelta = append(content, output.getText());
            String reasoningDelta = append(reasoning, reasoningFrom(output.getMetadata()));
            List<ToolCallDelta> toolCallDeltas = mergeToolCalls(output.getToolCalls());
            if (onDelta != null && (!isEmpty(contentDelta) || !isEmpty(reasoningDelta)
                    || !toolCallDeltas.isEmpty())) {
                try {
                    onDelta.accept(new Delta(contentDelta, reasoningDelta, toolCallDeltas));
                } catch (RuntimeException observerFailure) {
                    // 观察者（T-11 的 live 事件发布）失败不能破坏权威聚合结果。
                    log.warn("LLM stream delta observer failed, ignored: {}",
                            observerFailure.getClass().getSimpleName(), observerFailure);
                }
            }
        }

        /**
         * 工具调用分片按 id 归并；没有 id 的分片追加到最近一个调用。
         * OpenAI 兼容网关按调用顺序流式输出参数分片，因此“最近一个”足以覆盖并行调用。
         */
        private List<ToolCallDelta> mergeToolCalls(List<AssistantMessage.ToolCall> calls) {
            if (calls == null || calls.isEmpty()) {
                return List.of();
            }
            List<ToolCallDelta> deltas = new ArrayList<>();
            for (AssistantMessage.ToolCall call : calls) {
                if (call == null) {
                    continue;
                }
                ToolCallAccumulator accumulator = null;
                if (StringUtils.hasText(call.id())) {
                    accumulator = toolCallsById.get(call.id());
                    if (accumulator == null) {
                        accumulator = new ToolCallAccumulator(call.id(), call.type());
                        toolCallsById.put(call.id(), accumulator);
                        toolCalls.add(accumulator);
                    }
                } else if (StringUtils.hasText(call.name())) {
                    accumulator = last();
                    if (accumulator == null || StringUtils.hasText(accumulator.name)) {
                        accumulator = new ToolCallAccumulator("", call.type());
                        toolCalls.add(accumulator);
                    }
                } else {
                    accumulator = last();
                    if (accumulator == null) {
                        accumulator = new ToolCallAccumulator("", call.type());
                        toolCalls.add(accumulator);
                    }
                }
                String newSuffix = accumulator.merge(call);
                if (!isEmpty(newSuffix)) {
                    deltas.add(new ToolCallDelta(accumulator.id, accumulator.name, newSuffix));
                }
            }
            return deltas;
        }

        private ToolCallAccumulator last() {
            return toolCalls.isEmpty() ? null : toolCalls.get(toolCalls.size() - 1);
        }

        private ChatResponse response() {
            Map<String, Object> metadata = new LinkedHashMap<>();
            if (reasoning.length() > 0) {
                metadata.put("reasoningContent", reasoning.toString());
            }
            List<AssistantMessage.ToolCall> calls = toolCalls.stream()
                    .map(ToolCallAccumulator::toToolCall).toList();
            AssistantMessage message = AssistantMessage.builder()
                    .content(content.length() > 0 ? content.toString() : "")
                    .properties(metadata)
                    .toolCalls(calls)
                    .build();
            ChatGenerationMetadata generationMetadata = ChatGenerationMetadata.builder()
                    .finishReason(finishReason == null ? "" : finishReason)
                    .build();
            ChatResponseMetadata.Builder responseMetadata = ChatResponseMetadata.builder();
            if (id != null) {
                responseMetadata.id(id);
            }
            if (model != null) {
                responseMetadata.model(model);
            }
            if (systemFingerprint != null) {
                responseMetadata.keyValue("system-fingerprint", systemFingerprint);
            }
            if (usage != null) {
                responseMetadata.usage(usage);
            }
            if (rateLimit != null) {
                responseMetadata.rateLimit(rateLimit);
            }
            return new ChatResponse(List.of(new Generation(message, generationMetadata)),
                    responseMetadata.build());
        }

        /**
         * 本聚合器按“增量分片”契约工作：每个非 null、非空分片原样追加，空白（空格/换行/制表符）同样保留。
         * 不支持“累计全文”网关；若未来需要，必须用显式模式/网关标记，不得用前缀猜测。
         */
        private static String append(StringBuilder target, String value) {
            if (isEmpty(value)) {
                return null;
            }
            target.append(value);
            return value;
        }

    }

    private static String reasoningFrom(Map<String, Object> metadata) {
        if (metadata == null || metadata.isEmpty()) {
            return null;
        }
        for (String key : REASONING_KEYS) {
            Object value = metadata.get(key);
            if (value == null) {
                continue;
            }
            // 与正文一致：只跳过 null/空串，空白分片也要参与拼接，避免 reasoning 少空格/断行。
            String text = String.valueOf(value);
            if (!text.isEmpty()) {
                return text;
            }
        }
        return null;
    }

    private static final class ToolCallAccumulator {
        private String id;
        private String type;
        private String name;
        private final StringBuilder arguments = new StringBuilder();

        private ToolCallAccumulator(String id, String type) {
            this.id = id;
            this.type = type;
        }

        /**
         * @return 本次新增的原始参数后缀；重复累计全文只返回差额，无新增时返回 null。
         */
        private String merge(AssistantMessage.ToolCall call) {
            if (StringUtils.hasText(call.id())) {
                id = call.id();
            }
            if (StringUtils.hasText(call.type())) {
                type = call.type();
            }
            if (StringUtils.hasText(call.name())) {
                name = call.name();
            }
            if (call.arguments() == null || call.arguments().isEmpty()) {
                return null;
            }
            String fragment = call.arguments();
            String previous = arguments.toString();
            if (fragment.equals(previous)) {
                // 网关重复发送同一累计快照：没有新增字符。
                return null;
            }
            // 部分网关发送“累计参数”。JSON 追加字段时，差异点通常只比旧文本末尾的闭括号早 1 个字符
            // （例如 {"a":1} -> {"a":1,"b":2} 的公共前缀是 {"a":1），因此不能用严格的
            // startsWith，而用“几乎整段相同”的公共前缀判定。
            int commonPrefix = commonPrefixLength(previous, fragment);
            boolean cumulative = !previous.isEmpty()
                    && fragment.length() > previous.length()
                    && commonPrefix >= Math.max(1, previous.length() - 1);
            if (cumulative) {
                String suffix = fragment.substring(commonPrefix);
                arguments.setLength(0);
                arguments.append(fragment);
                return suffix;
            }
            arguments.append(fragment);
            return fragment;
        }

        private static int commonPrefixLength(String left, String right) {
            int limit = Math.min(left.length(), right.length());
            int index = 0;
            while (index < limit && left.charAt(index) == right.charAt(index)) {
                index++;
            }
            return index;
        }

        private AssistantMessage.ToolCall toToolCall() {
            return new AssistantMessage.ToolCall(id == null ? "" : id,
                    type == null ? "function" : type,
                    name == null ? "" : name,
                    arguments.toString());
        }
    }
}
