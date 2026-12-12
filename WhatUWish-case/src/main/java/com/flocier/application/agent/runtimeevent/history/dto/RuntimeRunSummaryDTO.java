package com.flocier.application.agent.runtimeevent.history.dto;

import com.fasterxml.jackson.annotation.JsonProperty;

import java.time.Instant;

/**
 * 会话 Run 摘要：首屏/导航只需要的轻量事实，不含 events、contextUsage、tokenSummary。
 *
 * <p>字段名是 T-20261212-153 冻结契约，前端 T-154 直接消费，不得改名。</p>
 */
public final class RuntimeRunSummaryDTO {

    private final String runId;
    private final String sessionId;
    private final String requestId;
    private final String agentId;
    private final String task;
    private final String status;
    private final Instant startedAt;
    private final Instant finishedAt;
    private final String summary;
    private final RuntimeRunErrorDTO error;
    private final boolean isSuperseded;
    private final String supersededByRunId;

    public RuntimeRunSummaryDTO(String runId, String sessionId, String requestId, String agentId, String task,
                                String status, Instant startedAt, Instant finishedAt, String summary,
                                RuntimeRunErrorDTO error, boolean isSuperseded, String supersededByRunId) {
        this.runId = runId;
        this.sessionId = sessionId;
        this.requestId = requestId;
        this.agentId = agentId;
        this.task = task;
        this.status = status;
        this.startedAt = startedAt;
        this.finishedAt = finishedAt;
        this.summary = summary;
        this.error = error;
        this.isSuperseded = isSuperseded;
        this.supersededByRunId = supersededByRunId;
    }

    public String getRunId() { return runId; }
    public String getSessionId() { return sessionId; }
    public String getRequestId() { return requestId; }
    public String getAgentId() { return agentId; }
    public String getTask() { return task; }
    public String getStatus() { return status; }
    public Instant getStartedAt() { return startedAt; }
    public Instant getFinishedAt() { return finishedAt; }
    public String getSummary() { return summary; }
    public RuntimeRunErrorDTO getError() { return error; }

    /** 默认 Jackson 会把 isXxx() 写成 xxx；契约字段名固定为 isSuperseded。 */
    @JsonProperty("isSuperseded")
    public boolean isSuperseded() { return isSuperseded; }

    public String getSupersededByRunId() { return supersededByRunId; }
}
