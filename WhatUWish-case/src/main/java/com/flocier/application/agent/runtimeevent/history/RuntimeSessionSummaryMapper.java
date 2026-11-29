package com.flocier.application.agent.runtimeevent.history;

import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionSummaryDTO;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import org.springframework.util.StringUtils;

/** 会话账本到列表/更新响应的唯一映射，保证列表与 PATCH 返回同一形状。 */
public final class RuntimeSessionSummaryMapper {

    private RuntimeSessionSummaryMapper() {
    }

    public static RuntimeSessionSummaryDTO toSummary(SessionLedgerEntity session) {
        String title = StringUtils.hasText(session.getTitle()) ? session.getTitle()
                : StringUtils.hasText(session.getLatestQueryText()) ? abbreviate(session.getLatestQueryText())
                : "新建对话";
        return new RuntimeSessionSummaryDTO(session.getSessionId(), title, session.getAgentId(), session.getStatus(),
                session.getLatestQueryText(), session.getLatestSummaryText(), intValue(session.getRunCount()),
                intValue(session.getFinishedRunCount()), intValue(session.getFailedRunCount()),
                session.getStartedAt(), session.getUpdatedAt(), true,
                Boolean.TRUE.equals(session.getPinned()), Boolean.TRUE.equals(session.getArchived()));
    }

    private static int intValue(Integer value) {
        return value == null ? 0 : value;
    }

    private static String abbreviate(String value) {
        return value.length() <= 22 ? value : value.substring(0, 22);
    }
}
