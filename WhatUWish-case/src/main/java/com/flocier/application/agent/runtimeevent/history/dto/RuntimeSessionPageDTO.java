package com.flocier.application.agent.runtimeevent.history.dto;

import java.util.List;

/** 会话列表分页结果；游标对客户端不透明。 */
public final class RuntimeSessionPageDTO {

    private final List<RuntimeSessionSummaryDTO> sessions;
    private final String nextCursor;
    private final boolean hasMore;

    public RuntimeSessionPageDTO(List<RuntimeSessionSummaryDTO> sessions, String nextCursor, boolean hasMore) {
        this.sessions = sessions;
        this.nextCursor = nextCursor;
        this.hasMore = hasMore;
    }

    public List<RuntimeSessionSummaryDTO> getSessions() { return sessions; }
    public String getNextCursor() { return nextCursor; }
    public boolean isHasMore() { return hasMore; }
}
