package com.flocier.domain.agent.runtime.agent;

import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.llm.message.LlmMessage;
import com.flocier.domain.agent.runtime.llm.message.ToolCall;
import com.flocier.domain.agent.runtime.printer.Printer;
import com.flocier.domain.agent.runtime.stream.AgentResultWriter;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class AgentContext {
    private String requestId;
    private String sessionId;
    private String traceId;
    private String query;
    /**
     * 当前执行任务原文。
     * 这里只保留任务本身，不再混入记忆注入文本。
     */
    private String task;
    /**
     * 记忆注入文本。
     * 用于在主链路中单独承载从账本或短期记忆中提取出的上下文提示。
     */
    private String memoryPrompt;
    private Integer maxStep;
    private Integer currentStep;
    private Boolean completed;
    private String finishReason;
    private String result;
    private String lastThought;
    private String lastObservation;
    private ToolCollection toolCollection;
    private Printer printer;
    private AgentResultWriter resultWriter;
    @Builder.Default
    private List<LlmMessage> memory = new CopyOnWriteArrayList<>();
    @Builder.Default
    private List<ToolCall> lastToolCalls = new CopyOnWriteArrayList<>();
    @Builder.Default
    private List<ToolExecutionResult> toolExecutionResults = new CopyOnWriteArrayList<>();
    @Builder.Default
    private Map<String, Object> attributes = new ConcurrentHashMap<>();

    public <T> void setAttribute(String key, T value) {
        attributes.put(key, value);
    }

    @SuppressWarnings("unchecked")
    public <T> T getAttribute(String key) {
        return (T) attributes.get(key);
    }

    public void appendMemory(LlmMessage message) {
        if (message != null) {
            memory.add(message);
        }
    }

    public void replaceLastToolCalls(List<ToolCall> toolCalls) {
        lastToolCalls.clear();
        if (toolCalls != null) {
            lastToolCalls.addAll(toolCalls);
        }
    }

    public void appendToolExecutionResult(ToolExecutionResult result) {
        if (result != null) {
            toolExecutionResults.add(result);
        }
    }
}
