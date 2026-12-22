package com.flocier.application.agent.runtimeevent.history.dto;

import java.time.Instant;

public final class RuntimeSessionSummaryDTO {

    private final String sessionId;
    private final String title;
    private final String agentId;
    private final String status;
    private final String latestQueryText;
    private final String latestSummaryText;
    private final int runCount;
    private final int finishedRunCount;
    private final int failedRunCount;
    private final Instant startedAt;
    private final Instant updatedAt;
    private final boolean historical;
    private final boolean pinned;
    private final boolean archived;
    /** 归档时间；null 表示未归档或升级前已归档但无时间记录。 */
    private final Instant archivedAt;
    /** 会话内可见输出产物数（与产物库同口径）；无产物为 0。 */
    private final int artifactCount;

    public RuntimeSessionSummaryDTO(String sessionId, String title, String agentId, String status,
                                    String latestQueryText, String latestSummaryText, int runCount,
                                    int finishedRunCount, int failedRunCount, Instant startedAt,
                                    Instant updatedAt, boolean historical) {
        this(sessionId, title, agentId, status, latestQueryText, latestSummaryText, runCount, finishedRunCount,
                failedRunCount, startedAt, updatedAt, historical, false, false, null, 0);
    }

    public RuntimeSessionSummaryDTO(String sessionId, String title, String agentId, String status,
                                    String latestQueryText, String latestSummaryText, int runCount,
                                    int finishedRunCount, int failedRunCount, Instant startedAt,
                                    Instant updatedAt, boolean historical, boolean pinned, boolean archived) {
        this(sessionId, title, agentId, status, latestQueryText, latestSummaryText, runCount, finishedRunCount,
                failedRunCount, startedAt, updatedAt, historical, pinned, archived, null, 0);
    }

    public RuntimeSessionSummaryDTO(String sessionId, String title, String agentId, String status,
                                    String latestQueryText, String latestSummaryText, int runCount,
                                    int finishedRunCount, int failedRunCount, Instant startedAt,
                                    Instant updatedAt, boolean historical, boolean pinned, boolean archived,
                                    Instant archivedAt, int artifactCount) {
        this.sessionId = sessionId;
        this.title = title;
        this.agentId = agentId;
        this.status = status;
        this.latestQueryText = latestQueryText;
        this.latestSummaryText = latestSummaryText;
        this.runCount = runCount;
        this.finishedRunCount = finishedRunCount;
        this.failedRunCount = failedRunCount;
        this.startedAt = startedAt;
        this.updatedAt = updatedAt;
        this.historical = historical;
        this.pinned = pinned;
        this.archived = archived;
        this.archivedAt = archivedAt;
        this.artifactCount = artifactCount;
    }

    public String getSessionId() { return sessionId; }
    public String getTitle() { return title; }
    public String getAgentId() { return agentId; }
    public String getStatus() { return status; }
    public String getLatestQueryText() { return latestQueryText; }
    public String getLatestSummaryText() { return latestSummaryText; }
    public int getRunCount() { return runCount; }
    public int getFinishedRunCount() { return finishedRunCount; }
    public int getFailedRunCount() { return failedRunCount; }
    public Instant getStartedAt() { return startedAt; }
    public Instant getUpdatedAt() { return updatedAt; }
    public boolean isHistorical() { return historical; }
    public boolean isPinned() { return pinned; }
    public boolean isArchived() { return archived; }
    public Instant getArchivedAt() { return archivedAt; }
    public int getArtifactCount() { return artifactCount; }
}
