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
    private String query;
    private String task;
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
