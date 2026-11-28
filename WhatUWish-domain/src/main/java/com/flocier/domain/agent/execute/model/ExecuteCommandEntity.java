package com.flocier.domain.agent.execute.model;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@AllArgsConstructor
@NoArgsConstructor
public class ExecuteCommandEntity {
    private String aiAgentId;
    private String message;
    private String sessionId;
    private Integer maxStep;
}
