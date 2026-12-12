package com.flocier.application.agent.runtimeevent.history.dto;

import java.time.Instant;

/** 会话 Run 摘要响应的会话头：只带导航需要的标识、标题与最近活跃时间。 */
public final class RuntimeSessionBriefDTO {

    private final String sessionId;
    private final String title;
    private final Instant lastActiveAt;

    public RuntimeSessionBriefDTO(String sessionId, String title, Instant lastActiveAt) {
        this.sessionId = sessionId;
        this.title = title;
        this.lastActiveAt = lastActiveAt;
    }

    public String getSessionId() { return sessionId; }
    public String getTitle() { return title; }
    public Instant getLastActiveAt() { return lastActiveAt; }
}
