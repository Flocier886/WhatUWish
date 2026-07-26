package com.flocier.application.agent.execute;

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
    /** 新 Runtime Event v1 入口预先分配的稳定关联标识；legacy 入口可为空。 */
    private String requestId;
    private String runId;
}
