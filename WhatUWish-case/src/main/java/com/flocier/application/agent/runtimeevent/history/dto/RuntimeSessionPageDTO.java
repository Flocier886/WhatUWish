package com.flocier.application.agent.runtimeevent.history.dto;

import java.util.List;

/** 会话列表分页结果；游标对客户端不透明，capabilities 只增不改。 */
public final class RuntimeSessionPageDTO {

    private final List<RuntimeSessionSummaryDTO> sessions;
    private final String nextCursor;
    private final boolean hasMore;
    private final Capabilities capabilities;

    public RuntimeSessionPageDTO(List<RuntimeSessionSummaryDTO> sessions, String nextCursor, boolean hasMore) {
        this(sessions, nextCursor, hasMore, new Capabilities(false));
    }

    public RuntimeSessionPageDTO(List<RuntimeSessionSummaryDTO> sessions, String nextCursor, boolean hasMore,
                                 Capabilities capabilities) {
        this.sessions = sessions;
        this.nextCursor = nextCursor;
        this.hasMore = hasMore;
        this.capabilities = capabilities;
    }

    public List<RuntimeSessionSummaryDTO> getSessions() { return sessions; }
    public String getNextCursor() { return nextCursor; }
    public boolean isHasMore() { return hasMore; }
    public Capabilities getCapabilities() { return capabilities; }

    /** 前端据此隐藏改名/置顶/归档/删除菜单。 */
    public static final class Capabilities {
        private final boolean sessionLifecycle;

        public Capabilities(boolean sessionLifecycle) {
            this.sessionLifecycle = sessionLifecycle;
        }

        public boolean isSessionLifecycle() { return sessionLifecycle; }
    }
}
