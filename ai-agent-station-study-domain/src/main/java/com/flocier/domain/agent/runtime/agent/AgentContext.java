package com.flocier.domain.agent.runtime.agent;

import com.flocier.domain.agent.runtime.printer.Printer;
import com.flocier.domain.agent.runtime.stream.AgentResultWriter;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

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
    private AgentResultWriter resultWriter;
    @Builder.Default
    private Map<String, Object> attributes = new ConcurrentHashMap<>();

    public <T> void setAttribute(String key, T value) {
        attributes.put(key, value);
    }

    public <T> T getAttribute(String key) {
        return (T) attributes.get(key);
    }
}
