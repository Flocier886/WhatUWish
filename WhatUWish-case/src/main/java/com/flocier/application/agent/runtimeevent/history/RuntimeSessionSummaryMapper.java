package com.flocier.application.agent.runtimeevent.history;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONArray;
import com.alibaba.fastjson.JSONObject;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionSummaryDTO;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import org.springframework.util.StringUtils;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** 会话账本到列表/更新响应的唯一映射，保证列表与 PATCH 返回同一形状。 */
public final class RuntimeSessionSummaryMapper {

    /** 仅匹配位于 prompt 结尾的对话选段协议块，块前允许一个或多个换行（空正文时也可位于开头）。 */
    private static final Pattern USER_SELECTION_TAIL = Pattern.compile(
            "(?s)(?:\\A|\\n+)# userselect:\\n```userselect\\n(.*?)\\n```[ \\t\\r\\n]*\\z");

    private static final String EMPTY_TITLE = "新建对话";

    private RuntimeSessionSummaryMapper() {
    }

    public static RuntimeSessionSummaryDTO toSummary(SessionLedgerEntity session) {
        return toSummary(session, 0);
    }

    /**
     * @param artifactCount 会话可见输出产物数；由调用方批量统计后传入，避免逐会话补查。
     *                      archivedAt 仅在 archived=true 时保留，未归档统一为 null。
     */
    public static RuntimeSessionSummaryDTO toSummary(SessionLedgerEntity session, int artifactCount) {
        String title = StringUtils.hasText(session.getTitle()) ? session.getTitle()
                : titleFromQuery(session.getLatestQueryText());
        boolean archived = Boolean.TRUE.equals(session.getArchived());
        return new RuntimeSessionSummaryDTO(session.getSessionId(), title, session.getAgentId(), session.getStatus(),
                session.getLatestQueryText(), session.getLatestSummaryText(), intValue(session.getRunCount()),
                intValue(session.getFinishedRunCount()), intValue(session.getFailedRunCount()),
                session.getStartedAt(), session.getUpdatedAt(), true,
                Boolean.TRUE.equals(session.getPinned()), archived,
                archived ? session.getArchivedAt() : null, Math.max(artifactCount, 0));
    }

    /**
     * 标题只取用户可见正文：剥离结尾的 {@code # userselect:} 协议块后再截断。
     * 尾块 JSON 非法时回退原文，避免误吞用户正文；{@code latestQueryText} 本身保持原值。
     */
    private static String titleFromQuery(String latestQueryText) {
        if (!StringUtils.hasText(latestQueryText)) {
            return EMPTY_TITLE;
        }
        Matcher matcher = USER_SELECTION_TAIL.matcher(latestQueryText);
        if (!matcher.find() || !isSelectionPayload(matcher.group(1))) {
            return abbreviate(latestQueryText);
        }
        String visibleBody = latestQueryText.substring(0, matcher.start());
        return StringUtils.hasText(visibleBody) ? abbreviate(visibleBody) : EMPTY_TITLE;
    }

    private static boolean isSelectionPayload(String payload) {
        try {
            Object parsed = JSON.parse(payload);
            if (!(parsed instanceof JSONArray selections)) {
                return false;
            }
            for (Object selection : selections) {
                if (!(selection instanceof JSONObject object) || !(object.get("text") instanceof String)) {
                    return false;
                }
            }
            return true;
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private static int intValue(Integer value) {
        return value == null ? 0 : value;
    }

    private static String abbreviate(String value) {
        return value.length() <= 22 ? value : value.substring(0, 22);
    }
}
