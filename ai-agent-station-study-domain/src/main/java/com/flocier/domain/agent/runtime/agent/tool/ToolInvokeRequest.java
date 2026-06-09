package com.flocier.domain.agent.runtime.agent.tool;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.Map;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class ToolInvokeRequest {

    private String toolName;

    @Builder.Default
    private Map<String, Object> arguments = Map.of();

    @Builder.Default
    private Map<String, Object> metadata = Map.of();
}
