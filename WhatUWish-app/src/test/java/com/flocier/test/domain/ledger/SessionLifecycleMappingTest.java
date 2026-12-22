package com.flocier.test.domain.ledger;

import com.flocier.infrastructure.dao.IConversationFileDao;
import com.flocier.infrastructure.dao.ISessionLedgerDao;
import com.flocier.infrastructure.dao.po.SessionLedgerPO;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.session.Configuration;
import org.junit.Test;

import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

/**
 * 迁移 SQL 未执行时的安全边界：旧查询/旧更新不引用新增列，
 * 只有生命周期专用语句才读取 pinned / archived / deleted_at。
 */
public class SessionLifecycleMappingTest {

    @Test
    public void legacySessionStatementsNeverReferenceLifecycleColumns() throws Exception {
        Configuration configuration = parse("mybatis/mapper/session_ledger_mapper.xml");
        String prefix = ISessionLedgerDao.class.getName() + ".";
        Map<String, Object> params = new HashMap<>();
        params.put("userId", "user-1");
        params.put("limit", 10);

        String recent = configuration.getMappedStatement(prefix + "queryRecentActiveSessionsByUser")
                .getBoundSql(params).getSql();
        String legacy = configuration.getMappedStatement(prefix + "queryLegacySessions")
                .getBoundSql(params).getSql();
        String update = configuration.getMappedStatement(prefix + "updateBySessionId")
                .getBoundSql(new SessionLedgerPO()).getSql();

        for (String sql : new String[]{recent, legacy, update}) {
            assertFalse(sql, sql.contains("pinned"));
            assertFalse(sql, sql.contains("archived"));
            assertFalse(sql, sql.contains("archived_at"));
            assertFalse(sql, sql.contains("deleted_at"));
        }
    }

    @Test
    public void lifecycleStatementsOptIntoNewColumnsAndOrdering() throws Exception {
        Configuration configuration = parse("mybatis/mapper/session_ledger_mapper.xml");
        String prefix = ISessionLedgerDao.class.getName() + ".";
        Map<String, Object> params = new HashMap<>();
        params.put("userId", "user-1");
        params.put("limit", 10);
        params.put("archived", false);
        params.put("cursorSessionId", null);

        String sessionPage = configuration.getMappedStatement(prefix + "querySessionsV2ByUser")
                .getBoundSql(params).getSql();
        String searchPage = configuration.getMappedStatement(prefix + "querySessionsV2ByUser")
                .getBoundSql(withSearch(params, "报告")).getSql();
        String lifecycleUpdate = configuration.getMappedStatement(prefix + "updateLifecycleBySessionId")
                .getBoundSql(new SessionLedgerPO()).getSql();
        String lockedRead = configuration.getMappedStatement(prefix + "queryBySessionIdWithLifecycleForUpdate")
                .getBoundSql(Map.of("sessionId", "s-1")).getSql();
        String unlockedRead = configuration.getMappedStatement(prefix + "queryBySessionIdWithLifecycle")
                .getBoundSql(Map.of("sessionId", "s-1")).getSql();

        assertTrue(sessionPage.contains("deleted_at IS NULL"));
        assertTrue(sessionPage.contains("archived = ?"));
        assertTrue(sessionPage.contains("ORDER BY pinned DESC, last_active_at DESC, session_id DESC"));
        assertTrue(searchPage.contains("title LIKE"));
        assertTrue(searchPage.contains("latest_query_text LIKE"));
        assertTrue(lifecycleUpdate.contains("pinned = ?"));
        assertTrue(lifecycleUpdate.contains("archived = ?"));
        assertTrue(lifecycleUpdate.contains("archived_at = ?"));
        // 已删除时间只写入一次：改名/置顶不会把并发软删除撤销掉。
        assertTrue(lifecycleUpdate.contains("COALESCE(deleted_at, ?)"));
        assertFalse(lifecycleUpdate.contains("last_active_at"));
        assertTrue(lockedRead.contains("FOR UPDATE"));
        assertFalse(unlockedRead.contains("FOR UPDATE"));
    }

    @Test
    public void sessionArtifactCountQueryAggregatesOncePerSessionPage() throws Exception {
        Configuration configuration = parse("mybatis/mapper/artifact_ledger_mapper.xml");
        String prefix = com.flocier.infrastructure.dao.IArtifactLedgerDao.class.getName() + ".";
        String sql = configuration.getMappedStatement(prefix + "queryArtifactCountsBySessionIds")
                .getBoundSql(Map.of("sessionIds", java.util.List.of("s-1", "s-2"))).getSql();

        assertTrue(sql.contains("COALESCE(NULLIF(r.session_id, ''), a.session_id)"));
        assertTrue(sql.contains("GROUP BY COALESCE(NULLIF(r.session_id, ''), a.session_id)"));
        assertTrue(sql.contains("a.deleted IS NULL OR a.deleted = 0"));
        assertTrue(sql.contains("LOWER(a.visibility) = 'visible'"));
        assertTrue(sql.contains("LOWER(a.artifact_role) = 'output'"));
        assertTrue(sql.contains("GROUP BY"));
        assertTrue(configuration.getMappedStatement(prefix + "queryArtifactCountsBySessionIds")
                .getBoundSql(Map.of("sessionIds", java.util.List.of("s-1"))).getSql().contains("IN"));
    }

    @Test
    public void conversationFileSoftDeleteIsSeparateFromLegacyQueries() throws Exception {
        Configuration configuration = parse("mybatis/mapper/conversation_file_mapper.xml");
        String prefix = IConversationFileDao.class.getName() + ".";
        Map<String, Object> params = new HashMap<>();
        params.put("sessionId", "s-1");

        String softDelete = configuration.getMappedStatement(prefix + "softDeleteSession")
                .getBoundSql(params).getSql();

        assertTrue(softDelete.contains("deleted_at = ?"));
        assertTrue(softDelete.contains("deleted_at IS NULL"));
        assertFalse(configuration.getMappedStatement(prefix + "findSession").getBoundSql(params).getSql()
                .contains("deleted_at"));
    }

    private Configuration parse(String resource) throws Exception {
        Configuration configuration = new Configuration();
        try (InputStream input = getClass().getClassLoader().getResourceAsStream(resource)) {
            assertNotNull(input);
            new XMLMapperBuilder(input, configuration, resource, configuration.getSqlFragments()).parse();
        }
        return configuration;
    }

    private Map<String, Object> withSearch(Map<String, Object> params, String q) {
        Map<String, Object> copy = new HashMap<>(params);
        copy.put("q", q);
        return copy;
    }
}
