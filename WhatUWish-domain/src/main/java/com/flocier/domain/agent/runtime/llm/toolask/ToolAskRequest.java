package com.flocier.domain.agent.runtime.llm.toolask;

import com.flocier.domain.agent.runtime.agent.RunCancellationToken;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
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
public class ToolAskRequest {

    private String model;

    @Builder.Default
    private List<LlmMessage> messages = new ArrayList<>();

    private Double temperature;

    private Integer maxTokens;

    private String toolDescriptionText;

    @Builder.Default
    private Map<String, Object> toolDefinitions = new LinkedHashMap<>();

    private Integer currentStep;

    private Integer maxStep;

    /** Run 取消信号；不进入 prompt，也不落账。 */
    private RunCancellationToken cancellationToken;

    @Builder.Default
    private Map<String, Object> attributes = new LinkedHashMap<>();
}
