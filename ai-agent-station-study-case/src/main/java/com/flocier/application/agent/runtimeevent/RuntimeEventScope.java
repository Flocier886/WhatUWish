package com.flocier.application.agent.runtimeevent;

/** 一次 Run 的固定展示身份。 */
public record RuntimeEventScope(String sessionId, String runId, String requestId, String agentId) {
}
