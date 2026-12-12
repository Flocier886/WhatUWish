package com.flocier.application.agent.runtimeevent.history.dto;

import java.util.List;

/**
 * GET /api/v1/runtime-events/sessions/{sessionId}/runs 的响应：
 * 会话头 + Run 摘要分页；不携带任何回放事件。
 */
public final class RuntimeSessionRunsDTO {

    private final RuntimeSessionBriefDTO session;
    private final List<RuntimeRunSummaryDTO> runs;
    private final String nextCursor;
    private final boolean hasMore;

    public RuntimeSessionRunsDTO(RuntimeSessionBriefDTO session, List<RuntimeRunSummaryDTO> runs,
                                 String nextCursor, boolean hasMore) {
        this.session = session;
        this.runs = runs;
        this.nextCursor = nextCursor;
        this.hasMore = hasMore;
    }

    public RuntimeSessionBriefDTO getSession() { return session; }
    public List<RuntimeRunSummaryDTO> getRuns() { return runs; }
    public String getNextCursor() { return nextCursor; }
    public boolean isHasMore() { return hasMore; }
}
