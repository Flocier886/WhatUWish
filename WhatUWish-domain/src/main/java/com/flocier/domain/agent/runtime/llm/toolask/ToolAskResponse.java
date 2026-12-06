package com.flocier.domain.agent.runtime.llm.toolask;

import com.flocier.domain.agent.runtime.llm.ToolCall;
import com.flocier.domain.agent.runtime.llm.LlmUsage;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class ToolAskResponse {

    private boolean completed;

    private String finishReason;

    private String thought;

    /** 网关原生 reasoning 或 {@code <think>} 段落；没有时保持 null。 */
    private String reasoning;

    @Builder.Default
    private List<ToolCall> toolCalls = new ArrayList<>();

    private String rawResponse;

    private String model;

    private String provider;

    private LlmUsage usage;

    @Builder.Default
    private Map<String, Object> metadata = new LinkedHashMap<>();
}
