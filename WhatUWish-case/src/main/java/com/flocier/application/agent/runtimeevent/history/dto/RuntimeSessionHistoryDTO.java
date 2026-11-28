package com.flocier.application.agent.runtimeevent.history.dto;

import java.util.List;

public final class RuntimeSessionHistoryDTO {

    private final RuntimeSessionSummaryDTO session;
    private final List<RuntimeRunReplayDTO> replays;
    private final boolean historical;
    private final String nextCursor;
    private final boolean hasMore;

    public RuntimeSessionHistoryDTO(RuntimeSessionSummaryDTO session, List<RuntimeRunReplayDTO> replays,
                                    boolean historical, String nextCursor, boolean hasMore) {
        this.session = session;
        this.replays = replays;
        this.historical = historical;
        this.nextCursor = nextCursor;
        this.hasMore = hasMore;
    }

    public RuntimeSessionSummaryDTO getSession() { return session; }
    public List<RuntimeRunReplayDTO> getReplays() { return replays; }
    public boolean isHistorical() { return historical; }
    public String getNextCursor() { return nextCursor; }
    public boolean isHasMore() { return hasMore; }
}
