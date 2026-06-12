package com.flocier.domain.agent.runtime.agent.tool;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class ToolExecutionResult {

    private String toolName;

    private String toolCallId;

    private String sourceType;

    private boolean success;

    private String status;

    private String errorCode;

    private String errorMessage;

    @Builder.Default
    private Map<String, Object> arguments = new LinkedHashMap<>();

    @Builder.Default
    private Map<String, Object> metadata = new LinkedHashMap<>();

    private String outputText;

    private Object outputData;

    private Object rawPayload;

    private Instant startedAt;

    private Instant finishedAt;

    private Long durationMs;

    @Builder.Default
    private List<String> artifactRefs = List.of();

    @Builder.Default
    private Map<String, Object> attributes = new LinkedHashMap<>();
}
