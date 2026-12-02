package com.flocier.application.agent.runtimeevent.live;

import java.util.Objects;

/**
 * 一次 Run 的固定展示身份。
 *
 * <p>按值相等：同一 Run 的多个连接（含断线续流重建的连接）必须能共享同一个实时会话；
 * 原先的引用相等会让第二个订阅者被误判为 scope 冲突。</p>
 */
public final class RuntimeEventScope {

    private final String sessionId;
    private final String runId;
    private final String requestId;
    private final String agentId;

    public RuntimeEventScope(String sessionId, String runId, String requestId, String agentId) {
        this.sessionId = sessionId;
        this.runId = runId;
        this.requestId = requestId;
        this.agentId = agentId;
    }

    public String getSessionId() { return sessionId; }
    public String getRunId() { return runId; }
    public String getRequestId() { return requestId; }
    public String getAgentId() { return agentId; }

    @Override
    public boolean equals(Object other) {
        if (this == other) return true;
        if (!(other instanceof RuntimeEventScope scope)) return false;
        return Objects.equals(sessionId, scope.sessionId)
                && Objects.equals(runId, scope.runId)
                && Objects.equals(requestId, scope.requestId)
                && Objects.equals(agentId, scope.agentId);
    }

    @Override
    public int hashCode() {
        return Objects.hash(sessionId, runId, requestId, agentId);
    }

    @Override
    public String toString() {
        return "RuntimeEventScope{sessionId=" + sessionId + ", runId=" + runId
                + ", requestId=" + requestId + ", agentId=" + agentId + '}';
    }
}
