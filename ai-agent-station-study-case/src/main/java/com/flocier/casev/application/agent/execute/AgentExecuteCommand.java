package com.flocier.casev.application.agent.execute;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class AgentExecuteCommand {
    private String aiAgentId;
    private String message;
    private String sessionId;
    private Integer maxStep;
    private String legacyStrategy;
}
