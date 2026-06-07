package com.flocier.domain.agent.runtime.agent;

import com.flocier.domain.agent.runtime.printer.Printer;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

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
    private Printer printer;
}
