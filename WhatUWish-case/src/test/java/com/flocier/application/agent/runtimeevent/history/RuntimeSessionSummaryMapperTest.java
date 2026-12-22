package com.flocier.application.agent.runtimeevent.history;

import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionSummaryDTO;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import org.junit.jupiter.api.Test;

import java.time.Instant;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** T-20261214-184：会话标题只取可见正文，不暴露对话选段协议尾块。 */
class RuntimeSessionSummaryMapperTest {

    private static final String SELECTION_JSON = "[{\"text\":\"选中的回答\",\"path\":\"turn-1\"}]";

    @Test
    void titleUsesVisibleBodyBeforeTrailingSelectionBlock() {
        String body = "请把这段引用整理成三条要点并给出结论";
        String query = body + "\n\n# userselect:\n```userselect\n" + SELECTION_JSON + "\n```";

        RuntimeSessionSummaryDTO summary = RuntimeSessionSummaryMapper.toSummary(session(null, query));

        assertEquals(abbreviate(body), summary.getTitle());
        assertFalse(summary.getTitle().contains("userselect"), "标题不得包含协议标记");
        assertEquals(query, summary.getLatestQueryText(), "latestQueryText 必须保持原值");
    }

    @Test
    void titleFallsBackWhenOnlySelectionBlockIsPresent() {
        String query = "# userselect:\n```userselect\n" + SELECTION_JSON + "\n```";

        RuntimeSessionSummaryDTO summary = RuntimeSessionSummaryMapper.toSummary(session(null, query));

        assertEquals("新建对话", summary.getTitle());
        assertFalse(summary.getTitle().contains("userselect"));
        assertFalse(summary.getTitle().contains("```"));
        assertEquals(query, summary.getLatestQueryText());
    }

    @Test
    void titleFallsBackWhenOnlySelectionBlockFollowsBlankBody() {
        String query = "   \n\n# userselect:\n```userselect\n" + SELECTION_JSON + "\n```";

        RuntimeSessionSummaryDTO summary = RuntimeSessionSummaryMapper.toSummary(session(null, query));

        assertEquals("新建对话", summary.getTitle());
        assertFalse(summary.getTitle().contains("userselect"));
    }

    @Test
    void titleBehaviorIsUnchangedWithoutSelectionBlock() {
        String query = "普通问题";
        assertEquals("普通问题", RuntimeSessionSummaryMapper.toSummary(session(null, query)).getTitle());

        String longQuery = "abcdefghijklmnopqrstuvwxyz";
        assertEquals("abcdefghijklmnopqrstuv", RuntimeSessionSummaryMapper.toSummary(session(null, longQuery)).getTitle());

        assertEquals("新建对话", RuntimeSessionSummaryMapper.toSummary(session(null, null)).getTitle());
        assertEquals("新建对话", RuntimeSessionSummaryMapper.toSummary(session(null, "   ")).getTitle());

        assertEquals("显式标题",
                RuntimeSessionSummaryMapper.toSummary(session("显式标题", query)).getTitle());
    }

    @Test
    void markerInMiddleIsNotStripped() {
        String query = "请解释 # userselect: 这个标记\n\n后面的正文仍在";

        RuntimeSessionSummaryDTO summary = RuntimeSessionSummaryMapper.toSummary(session(null, query));

        assertEquals(abbreviate(query), summary.getTitle());
        assertTrue(summary.getTitle().contains("# userselect:"));
    }

    @Test
    void markerBlockInMiddleWithTrailingTextIsNotStripped() {
        String query = "正文\n\n# userselect:\n```userselect\n" + SELECTION_JSON + "\n```\n\n后面的正文仍在";

        RuntimeSessionSummaryDTO summary = RuntimeSessionSummaryMapper.toSummary(session(null, query));

        assertEquals(abbreviate(query), summary.getTitle());
        assertEquals(query, summary.getLatestQueryText());
    }

    @Test
    void malformedSelectionPayloadKeepsOriginalText() {
        String query = "正文\n\n# userselect:\n```userselect\n{not-json}\n```";

        RuntimeSessionSummaryDTO summary = RuntimeSessionSummaryMapper.toSummary(session(null, query));

        assertEquals(abbreviate(query), summary.getTitle(), "坏 JSON 回退原文，不吞正文");
        assertTrue(summary.getTitle().startsWith("正文"));
    }

    @Test
    void summaryCarriesArchivedAtOnlyWhenArchivedAndArtifactCountFromCaller() {
        Instant archivedAt = Instant.parse("2026-12-17T08:30:00Z");
        SessionLedgerEntity archived = SessionLedgerEntity.builder()
                .sessionId("s-archived")
                .title("已归档")
                .archived(true)
                .archivedAt(archivedAt)
                .build();

        RuntimeSessionSummaryDTO withCount = RuntimeSessionSummaryMapper.toSummary(archived, 3);

        assertTrue(withCount.isArchived());
        assertEquals(archivedAt, withCount.getArchivedAt());
        assertEquals(3, withCount.getArtifactCount());

        RuntimeSessionSummaryDTO defaultCount = RuntimeSessionSummaryMapper.toSummary(archived);
        assertEquals(0, defaultCount.getArtifactCount(), "旧调用方缺省产物数为 0");

        SessionLedgerEntity active = SessionLedgerEntity.builder()
                .sessionId("s-active")
                .archived(false)
                .archivedAt(archivedAt)
                .build();
        RuntimeSessionSummaryDTO unarchived = RuntimeSessionSummaryMapper.toSummary(active, 2);
        assertFalse(unarchived.isArchived());
        assertNull(unarchived.getArchivedAt(), "未归档时 archivedAt 必须为空");
        assertEquals(2, unarchived.getArtifactCount());

        SessionLedgerEntity legacyArchived = SessionLedgerEntity.builder()
                .sessionId("s-legacy")
                .archived(true)
                .build();
        assertNull(RuntimeSessionSummaryMapper.toSummary(legacyArchived, 1).getArchivedAt(),
                "迁移前已归档行无时间记录时返回 null");
    }

    private SessionLedgerEntity session(String title, String latestQueryText) {
        return SessionLedgerEntity.builder()
                .sessionId("s-1")
                .title(title)
                .latestQueryText(latestQueryText)
                .build();
    }

    private String abbreviate(String value) {
        return value.length() <= 22 ? value : value.substring(0, 22);
    }
}
