package com.flocier.test.domain.memory;

import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.memory.search.SessionSearchRequest;
import com.flocier.domain.agent.runtime.memory.working.SessionWorkingMemoryRepository;
import com.flocier.infrastructure.adapter.repository.mysql.SessionLedgerRepository;
import com.flocier.infrastructure.dao.IWorkingMemoryMessageDao;
import com.flocier.infrastructure.memory.WorkingMemorySessionSearchService;
import com.flocier.test.support.TemporarySchemaContextInitializer;
import com.flocier.test.support.TestSchemaGuard;
import com.flocier.types.auth.UserRole;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit4.SpringRunner;

import javax.sql.DataSource;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** 使用真实 MySQL 验证 FULLTEXT、INVALID 历史和消息锚点 SQL。 */
@RunWith(SpringRunner.class)
@ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)
@SpringBootTest(classes = {SessionWorkingMemoryMysqlTest.Config.class, WorkingMemorySessionSearchService.class,
        SessionLedgerRepository.class}, webEnvironment = SpringBootTest.WebEnvironment.NONE)
@ActiveProfiles("dev")
public class WorkingMemorySessionSearchMysqlTest {
    @jakarta.annotation.Resource private SessionWorkingMemoryRepository repository;
    @jakarta.annotation.Resource private WorkingMemorySessionSearchService searchService;
    @jakarta.annotation.Resource private IWorkingMemoryMessageDao messageDao;
    @jakarta.annotation.Resource private DataSource workingMemoryDataSource;
    @jakarta.annotation.Resource private Environment environment;

    /** 自定义 DataSource 直接读取该配置；同时校验实际连接 URL，防止配置被覆盖后误写共享 schema。 */
    @Before
    public void requireTemporarySchema() {
        String configuredUrl = environment.getRequiredProperty("spring.datasource.mysql.url");
        TestSchemaGuard.assertTemporarySchema(configuredUrl);
        try (java.sql.Connection connection = workingMemoryDataSource.getConnection()) {
            String actualUrl = connection.getMetaData().getURL();
            TestSchemaGuard.assertTemporarySchema(actualUrl);
            Assert.assertEquals("自定义 DataSource 实际连接库必须与配置一致",
                    TestSchemaGuard.extractDatabaseName(configuredUrl),
                    TestSchemaGuard.extractDatabaseName(actualUrl));
        } catch (java.sql.SQLException e) {
            throw new IllegalStateException("无法校验测试数据源 URL: " + e.getClass().getSimpleName());
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    public void compactedHistoryCanBeDiscoveredScrolledAndRead() {
        String suffix = UUID.randomUUID().toString();
        String session = "wm-search-" + suffix;
        String unregistered = "wm-search-unregistered-" + suffix;
        String legacy = "wm-search-legacy-" + suffix;
        String legacyToken = "legacy" + suffix.replace("-", "");
        // 跨会话 fulltext 用本次唯一 token，避免全量套件累积数据把目标会话挤出 limit。
        String crossToken = "orchid" + suffix.replace("-", "");
        JdbcTemplate jdbc = new JdbcTemplate(workingMemoryDataSource);
        try {
            jdbc.update("INSERT INTO session_ledger (session_id, title, latest_query_text, user_id) VALUES (?, ?, ?, ?)",
                    session, "旧记忆查询验收", "Orchid 项目约定", "wm-search-owner");
            repository.persistTurn(session, "first-" + suffix, suffix, List.of(
                message(LlmMessageRole.USER, "Orchid project uses an emerald deployment window " + crossToken),
                message(LlmMessageRole.ASSISTANT, "翡翠部署窗口在星期五。The deployment window is Friday"),
                message(LlmMessageRole.TOOL, "Orchid diagnostic detail")));
            repository.replaceReadyProjection(session, "compact-" + suffix,
                    List.of(message(LlmMessageRole.USER, "[WM_COMPACTION_SUMMARY] prior facts")));
            repository.persistTurn(unregistered, "unregistered-" + suffix, suffix,
                    List.of(message(LlmMessageRole.USER, "Orchid private fixture")));
            jdbc.update("INSERT INTO session_ledger (session_id, title, latest_query_text, user_id) VALUES (?, ?, ?, NULL)",
                    legacy, "历史记忆查询", "Orchid legacy");
            repository.persistTurn(legacy, "legacy-" + suffix, suffix,
                    List.of(message(LlmMessageRole.USER, "Orchid legacy fact " + legacyToken)));

        String index = jdbc.queryForObject("""
                EXPLAIN SELECT id FROM ai_agent_working_memory_message
                  WHERE MATCH(content) AGAINST ('Orchid' IN NATURAL LANGUAGE MODE)
                """, (rs, rowNum) -> rs.getString("key"));
        Assert.assertEquals("ft_wm_msg_content", index);

        Map<String, Object> discovery = searchService.search(SessionSearchRequest.builder()
                .query("Orchid").sessionId(session).userId("wm-search-owner").build());
        Assert.assertEquals(true, discovery.get("success"));
        Assert.assertEquals("fulltext", discovery.get("search_backend"));
        List<Map<String, Object>> results = (List<Map<String, Object>>) discovery.get("results");
        Assert.assertEquals(1, results.size());
        Assert.assertEquals(session, results.get(0).get("session_id"));
        Long anchor = ((Number) results.get(0).get("match_message_id")).longValue();

        Map<String, Object> scroll = searchService.search(SessionSearchRequest.builder()
                .sessionId(session).aroundMessageId(anchor).userId("wm-search-owner").build());
        Assert.assertEquals(true, scroll.get("success"));
        Assert.assertEquals(2, ((List<?>) scroll.get("messages")).size());
        Assert.assertEquals(true, ((Map<?, ?>) ((List<?>) scroll.get("messages")).get(0)).get("anchor"));

        Map<String, Object> read = searchService.search(SessionSearchRequest.builder()
                .sessionId(session).userId("wm-search-owner").build());
        Assert.assertEquals(true, read.get("success"));
        Assert.assertEquals(2, read.get("message_count"));
        Assert.assertEquals(false, read.get("truncated"));

        Map<String, Object> toolRead = searchService.search(SessionSearchRequest.builder()
                .sessionId(session).roleFilter("user,assistant,tool").userId("wm-search-owner").build());
        Assert.assertEquals(3, toolRead.get("message_count"));
        Assert.assertEquals(2, messageDao.selectScrollAnchor(session, anchor, null, false).getTurnStatus().intValue());
        Map<String, Object> crossSession = searchService.search(SessionSearchRequest.builder()
                .query(crossToken).currentSessionId("other-session").userId("wm-search-owner").build());
        Assert.assertTrue(((List<Map<String, Object>>) crossSession.get("results")).stream()
                .anyMatch(hit -> session.equals(hit.get("session_id"))));
        Assert.assertFalse(((List<Map<String, Object>>) crossSession.get("results")).stream()
                .anyMatch(hit -> unregistered.equals(hit.get("session_id"))));
        Assert.assertEquals(1, ((List<?>) searchService.search(SessionSearchRequest.builder()
                .sessionId(session).query("部署").userId("wm-search-owner").build()).get("results")).size());
        Assert.assertEquals(1, messageDao.scanHistory(session, "翡", List.of("ASSISTANT"), 5, null, false).size());
        Assert.assertEquals(1, ((List<?>) searchService.search(SessionSearchRequest.builder()
                .sessionId(session).query("diagnostic").roleFilter("tool").userId("wm-search-owner").build())
                .get("results")).size());
        Assert.assertEquals(0, ((List<?>) searchService.search(SessionSearchRequest.builder()
                .sessionId(session).query("diagnostic").userId("wm-search-owner").build()).get("results")).size());
        Assert.assertEquals(0, ((List<?>) searchService.search(SessionSearchRequest.builder()
                .sessionId(session).query("no-such-memory-" + suffix).userId("wm-search-owner").build())
                .get("results")).size());
        Assert.assertEquals(false, searchService.search(SessionSearchRequest.builder()
                .sessionId(session).aroundMessageId(Long.MAX_VALUE).userId("wm-search-owner").build()).get("success"));
        Assert.assertEquals(false, searchService.search(SessionSearchRequest.builder()
                .sessionId("missing-" + suffix).userId("wm-search-owner").build()).get("success"));
        Assert.assertTrue(((List<Map<String, Object>>) searchService.search(SessionSearchRequest.builder()
                .currentSessionId("other-session").userId("wm-search-owner").build()).get("results")).stream()
                .anyMatch(hit -> session.equals(hit.get("session_id"))));

        // 真实 MySQL 下会话检索按 session_ledger.user_id 过滤。
        Assert.assertEquals(true, searchService.search(SessionSearchRequest.builder()
                .sessionId(session).userId("wm-search-owner").role(UserRole.USER).build()).get("success"));
        Assert.assertEquals(false, searchService.search(SessionSearchRequest.builder()
                .sessionId(session).userId("wm-search-other").role(UserRole.USER).build()).get("success"));

        // 发现与浏览的归属过滤在 SQL 内完成：他人不可见，管理员额外可见空归属历史。
        List<Map<String, Object>> ownerDiscovery = resultRows(searchService.search(SessionSearchRequest.builder()
                .query("Orchid").userId("wm-search-owner").role(UserRole.USER).build()));
        Assert.assertTrue(ownerDiscovery.stream().anyMatch(hit -> session.equals(hit.get("session_id"))));
        Assert.assertFalse(ownerDiscovery.stream().anyMatch(hit -> legacy.equals(hit.get("session_id"))));
        Assert.assertEquals(0, resultRows(searchService.search(SessionSearchRequest.builder()
                .query("Orchid").userId("wm-search-other").role(UserRole.USER).build())).size());

        List<Map<String, Object>> ownerBrowse = resultRows(searchService.search(SessionSearchRequest.builder()
                .userId("wm-search-owner").role(UserRole.USER).build()));
        Assert.assertTrue(ownerBrowse.stream().anyMatch(row -> session.equals(row.get("session_id"))));
        Assert.assertFalse(ownerBrowse.stream().anyMatch(row -> legacy.equals(row.get("session_id"))));
        Assert.assertEquals(0, resultRows(searchService.search(SessionSearchRequest.builder()
                .userId("wm-search-other").role(UserRole.USER).build())).size());

        List<Map<String, Object>> adminDiscovery = resultRows(searchService.search(SessionSearchRequest.builder()
                .query(legacyToken).userId("wm-search-admin").role(UserRole.ADMIN).build()));
        Assert.assertTrue(adminDiscovery.stream().anyMatch(hit -> legacy.equals(hit.get("session_id"))));
        Assert.assertFalse(adminDiscovery.stream().anyMatch(hit -> session.equals(hit.get("session_id"))));
        List<Map<String, Object>> adminBrowse = resultRows(searchService.search(SessionSearchRequest.builder()
                .userId("wm-search-admin").role(UserRole.ADMIN).build()));
        Assert.assertTrue(adminBrowse.stream().anyMatch(row -> legacy.equals(row.get("session_id"))));
        Assert.assertFalse(adminBrowse.stream().anyMatch(row -> session.equals(row.get("session_id"))));
        } finally {
            jdbc.update("DELETE FROM ai_agent_working_memory_message WHERE session_id = ?", unregistered);
            jdbc.update("DELETE FROM ai_agent_working_memory_turn WHERE session_id = ?", unregistered);
            jdbc.update("DELETE FROM ai_agent_working_memory_message WHERE session_id = ?", legacy);
            jdbc.update("DELETE FROM ai_agent_working_memory_turn WHERE session_id = ?", legacy);
            jdbc.update("DELETE FROM ai_agent_working_memory_compaction WHERE session_id = ?", session);
            jdbc.update("DELETE FROM ai_agent_working_memory_message WHERE session_id = ?", session);
            jdbc.update("DELETE FROM ai_agent_working_memory_turn WHERE session_id = ?", session);
            jdbc.update("DELETE FROM session_ledger WHERE session_id = ?", session);
            jdbc.update("DELETE FROM session_ledger WHERE session_id = ?", legacy);
        }
    }

    private static LlmMessage message(LlmMessageRole role, String content) {
        return LlmMessage.builder().role(role).content(content).build();
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> resultRows(Map<String, Object> payload) {
        return (List<Map<String, Object>>) payload.get("results");
    }
}
