package com.flocier.test.domain.memory;

import com.flocier.domain.agent.runtime.memory.search.SessionSearchRequest;
import com.flocier.domain.agent.runtime.memory.model.WorkingMemorySearchMessage;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.builtin.SessionSearchTool;
import com.flocier.domain.agent.runtime.memory.search.SessionSearchService;
import com.flocier.infrastructure.dao.IWorkingMemoryMessageDao;
import com.flocier.infrastructure.memory.WorkingMemorySessionSearchService;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** 边界测试补足 master READ 截取缺口并验证身份解析、错误、扫描回退与归属参数透传。 */
public class WorkingMemorySessionSearchServiceTest {
    @Before
    public void clearContextBefore() {
        UserRequestContext.clear();
    }

    @After
    public void clearContextAfter() {
        UserRequestContext.clear();
    }
    @Test
    @SuppressWarnings("unchecked")
    public void readKeepsAllMessagesUpToThirtyAndTruncatesAfterThat() {
        IWorkingMemoryMessageDao dao = Mockito.mock(IWorkingMemoryMessageDao.class);
        Mockito.when(dao.selectSessionSummary(Mockito.eq("session"), Mockito.any(), Mockito.anyBoolean()))
                .thenReturn(Map.of("title", "test"));
        WorkingMemorySessionSearchService service = new WorkingMemorySessionSearchService(dao);
        for (int size : new int[]{20, 21, 30, 31}) {
            List<WorkingMemorySearchMessage> rows = new ArrayList<>();
            for (int i = 0; i < size; i++) rows.add(row(i + 1L, "USER", "message " + i));
            Mockito.when(dao.selectHistoryBySession(Mockito.eq("session"), Mockito.any(), Mockito.anyBoolean()))
                    .thenReturn(rows);
            Map<String, Object> result = service.search(SessionSearchRequest.builder()
                    .sessionId("session").userId("user-a").build());
            List<?> visible = (List<?>) result.get("messages");
            Assert.assertEquals(size > 30 ? 30 : size, visible.size());
            Assert.assertEquals(size > 30, result.get("truncated"));
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    public void fallbackRetainsAnchorAndRejectsInvalidArguments() {
        IWorkingMemoryMessageDao dao = Mockito.mock(IWorkingMemoryMessageDao.class);
        Mockito.when(dao.selectSessionSummary(Mockito.eq("session"), Mockito.any(), Mockito.anyBoolean()))
                .thenReturn(Map.of("title", "test"));
        Mockito.when(dao.searchFullText(Mockito.eq("session"), Mockito.eq("Orchid"), Mockito.anyList(),
                        Mockito.anyInt(), Mockito.any(), Mockito.anyBoolean()))
                .thenThrow(new IllegalStateException("FULLTEXT unavailable"));
        Mockito.when(dao.scanHistory(Mockito.eq("session"), Mockito.eq("Orchid"), Mockito.anyList(),
                        Mockito.anyInt(), Mockito.any(), Mockito.anyBoolean()))
                .thenReturn(List.of(row(3L, "USER", "Orchid is ready")));
        WorkingMemorySessionSearchService service = new WorkingMemorySessionSearchService(dao);
        Map<String, Object> result = service.search(SessionSearchRequest.builder()
                .sessionId("session").userId("user-a").query("Orchid").build());
        Assert.assertEquals("scan", result.get("search_backend"));
        Assert.assertEquals(3L, ((Map<String, Object>) ((List<?>) result.get("results")).get(0)).get("match_message_id"));
        Assert.assertEquals(false, service.search(SessionSearchRequest.builder()
                .sessionId("session").userId("user-a").query("Orchid").aroundMessageId(3L).build()).get("success"));
        Assert.assertEquals(false, service.search(SessionSearchRequest.builder()
                .sessionId("session").userId("user-a").limit(0).build()).get("success"));
    }

    @Test
    @SuppressWarnings("unchecked")
    public void discoveryDeduplicatesSourcesAndRequiresExplicitToolRole() {
        IWorkingMemoryMessageDao dao = Mockito.mock(IWorkingMemoryMessageDao.class);
        Mockito.when(dao.selectSessionSummary(Mockito.eq("session"), Mockito.any(), Mockito.anyBoolean()))
                .thenReturn(Map.of("title", "test"));
        WorkingMemorySearchMessage original = row(1L, "USER", "Orchid earlier fact");
        original.setOriginMessageKey("origin-1");
        original.setTurnStatus(2);
        WorkingMemorySearchMessage projection = row(2L, "USER", "Orchid earlier fact");
        projection.setOriginMessageKey("origin-1");
        projection.setTurnSeq(2);
        WorkingMemorySearchMessage tool = row(3L, "TOOL", "Orchid tool result");
        Mockito.when(dao.searchFullText(Mockito.eq("session"), Mockito.eq("Orchid"), Mockito.anyList(),
                        Mockito.anyInt(), Mockito.any(), Mockito.anyBoolean()))
                .thenReturn(List.of(projection, original, tool));
        WorkingMemorySessionSearchService service = new WorkingMemorySessionSearchService(dao);
        Map<String, Object> found = service.search(SessionSearchRequest.builder()
                .sessionId("session").userId("user-a").query("Orchid").build());
        Assert.assertEquals(1L, ((Map<String, Object>) ((List<?>) found.get("results")).get(0)).get("match_message_id"));
        Assert.assertEquals("user,assistant", found.get("role_filter"));

        Mockito.when(dao.selectHistoryBySession(Mockito.eq("session"), Mockito.any(), Mockito.anyBoolean()))
                .thenReturn(List.of(original, tool));
        Assert.assertEquals(1, service.search(SessionSearchRequest.builder()
                .sessionId("session").userId("user-a").build()).get("message_count"));
        Assert.assertEquals(2, service.search(SessionSearchRequest.builder()
                .sessionId("session").userId("user-a").roleFilter("user,assistant,tool").build()).get("message_count"));
        Mockito.when(dao.selectScrollAnchor(Mockito.eq("session"), Mockito.eq(3L), Mockito.any(), Mockito.anyBoolean()))
                .thenReturn(tool);
        Assert.assertEquals(false, service.search(SessionSearchRequest.builder()
                .sessionId("session").userId("user-a").aroundMessageId(3L).build()).get("success"));
    }

    /**
     * 归属过滤由 SQL 完成；这里用 DAO 桩模拟“只返回本人会话”的 SQL 行为，
     * 验证服务层正确透传 userId/includeLegacy，且不再依赖账本仓储逐条回查。
     */
    @Test
    @SuppressWarnings("unchecked")
    public void sessionSearchOnlyReturnsSessionsOwnedByCurrentUser() {
        IWorkingMemoryMessageDao dao = Mockito.mock(IWorkingMemoryMessageDao.class);
        Map<String, String> owners = Map.of("a", "user-a", "b", "user-b");
        Mockito.when(dao.selectSessionSummary(Mockito.anyString(), Mockito.any(), Mockito.anyBoolean()))
                .thenAnswer(invocation -> owned(owners, invocation.getArgument(0), invocation.getArgument(1),
                        invocation.getArgument(2)) ? Map.of("title", "test") : null);
        Mockito.when(dao.selectHistoryBySession(Mockito.anyString(), Mockito.any(), Mockito.anyBoolean()))
                .thenAnswer(invocation -> owned(owners, invocation.getArgument(0), invocation.getArgument(1),
                        invocation.getArgument(2)) ? List.of(row(1L, "USER", "fact", invocation.getArgument(0))) : List.of());
        Mockito.when(dao.searchFullText(Mockito.any(), Mockito.eq("Orchid"), Mockito.anyList(),
                        Mockito.anyInt(), Mockito.any(), Mockito.anyBoolean()))
                .thenAnswer(invocation -> {
                    List<WorkingMemorySearchMessage> hits = new ArrayList<>();
                    for (WorkingMemorySearchMessage hit : List.of(
                            row(1L, "USER", "Orchid A", "a"), row(2L, "USER", "Orchid B", "b"))) {
                        if (owned(owners, hit.getSessionId(), invocation.getArgument(4), invocation.getArgument(5))) {
                            hits.add(hit);
                        }
                    }
                    return hits;
                });
        Mockito.when(dao.selectRecentSessions(Mockito.anyInt(), Mockito.any(), Mockito.anyBoolean()))
                .thenAnswer(invocation -> {
                    List<Map<String, Object>> rows = new ArrayList<>();
                    for (Map<String, Object> row : List.of(
                            Map.<String, Object>of("sessionId", "a", "title", "A"),
                            Map.<String, Object>of("sessionId", "b", "title", "B"))) {
                        if (owned(owners, String.valueOf(row.get("sessionId")), invocation.getArgument(1),
                                invocation.getArgument(2))) {
                            rows.add(row);
                        }
                    }
                    return rows;
                });
        WorkingMemorySessionSearchService service = new WorkingMemorySessionSearchService(dao);

        Assert.assertEquals(false, service.search(request("a", "user-b", UserRole.USER)).get("success"));
        Assert.assertEquals(true, service.search(request("a", "user-a", UserRole.USER)).get("success"));

        List<Map<String, Object>> userBDiscovery = (List<Map<String, Object>>) service.search(SessionSearchRequest.builder()
                .userId("user-b").role(UserRole.USER).query("Orchid").build()).get("results");
        Assert.assertEquals(1, userBDiscovery.size());
        Assert.assertEquals("b", userBDiscovery.get(0).get("session_id"));

        List<Map<String, Object>> userBBrowse = (List<Map<String, Object>>) service.search(SessionSearchRequest.builder()
                .userId("user-b").role(UserRole.USER).build()).get("results");
        Assert.assertEquals(1, userBBrowse.size());
        Assert.assertEquals("b", userBBrowse.get(0).get("session_id"));

        Assert.assertEquals(false, service.search(request("legacy", "user-a", UserRole.USER)).get("success"));
        Assert.assertEquals(true, service.search(request("legacy", "admin", UserRole.ADMIN)).get("success"));

        // 参数透传：普通用户不包含空归属，管理员包含。
        Mockito.verify(dao).searchFullText(Mockito.any(), Mockito.eq("Orchid"), Mockito.anyList(),
                Mockito.anyInt(), Mockito.eq("user-b"), Mockito.eq(false));
        Mockito.verify(dao).selectHistoryBySession(Mockito.eq("legacy"), Mockito.eq("admin"), Mockito.eq(true));
    }

    @Test
    public void toolObservationPreservesResultsAndExplainsFailures() {
        // 可读 observation 契约：discover 展示 snippet + matched_role，不再回显原始 JSON 字段名。
        SessionSearchService service = request -> Map.of("success", true, "mode", "discover",
                "results", List.of(Map.of("session_id", "old-session", "match_message_id", 42L,
                        "matched_role", "user", "snippet", "old-session 部署窗口在星期五")), "count", 1);
        SessionSearchTool tool = new SessionSearchTool(service);
        ToolResultPayload found = (ToolResultPayload) tool.execute(ToolInvokeRequest.builder()
                .arguments(Map.of("query", "Orchid")).sessionId("current-session").build(),
                AgentContext.builder().sessionId("current-session").userId("user-a").build());
        Assert.assertTrue(found.isSuccess());
        Assert.assertTrue(found.getLlmObservation().contains("old-session"));
        Assert.assertTrue(found.getLlmObservation().contains("[user]"));

        ToolResultPayload empty = (ToolResultPayload) new SessionSearchTool(request ->
                Map.of("success", true, "mode", "discover", "results", List.of(), "count", 0))
                .execute(ToolInvokeRequest.builder().arguments(Map.of("query", "missing")).build(),
                        AgentContext.builder().userId("user-a").build());
        Assert.assertTrue(empty.isSuccess());
        Assert.assertTrue(empty.getLlmObservation().contains("找到 0 条匹配消息"));

        ToolResultPayload failed = (ToolResultPayload) new SessionSearchTool(request ->
                Map.of("success", false, "error", "session not found"))
                .execute(ToolInvokeRequest.builder().arguments(Map.of("session_id", "missing")).build(),
                        AgentContext.builder().userId("user-a").build());
        Assert.assertFalse(failed.isSuccess());
        Assert.assertTrue(failed.getLlmObservation().contains("session not found"));
    }

    /** 无显式 userId 且无请求身份时，所有模式都返回稳定失败，且 DAO 一次都不调用。 */
    @Test
    public void missingIdentityReturnsStableFailureWithoutAnyQuery() {
        IWorkingMemoryMessageDao dao = Mockito.mock(IWorkingMemoryMessageDao.class);
        WorkingMemorySessionSearchService service = new WorkingMemorySessionSearchService(dao);

        List<Map<String, Object>> results = List.of(
                service.search(SessionSearchRequest.builder().query("Orchid").build()),
                service.search(SessionSearchRequest.builder().sessionId("session").query("Orchid").build()),
                service.search(SessionSearchRequest.builder().sessionId("session").build()),
                service.search(SessionSearchRequest.builder().sessionId("session").aroundMessageId(1L).build()),
                service.search(SessionSearchRequest.builder().currentSessionId("current").build()),
                service.search(null));

        for (Map<String, Object> result : results) {
            Assert.assertEquals(false, result.get("success"));
            Assert.assertEquals("UNAUTHENTICATED", result.get("error"));
        }
        Mockito.verifyNoInteractions(dao);
    }

    /** 请求未带 userId 时回退当前请求身份，结果与显式传入同一 userId 一致。 */
    @Test
    public void requestWithoutUserIdUsesCurrentRequestIdentity() {
        IWorkingMemoryMessageDao dao = Mockito.mock(IWorkingMemoryMessageDao.class);
        Mockito.when(dao.selectSessionSummary(Mockito.eq("session"), Mockito.eq("ctx-user"), Mockito.eq(false)))
                .thenReturn(Map.of("title", "test"));
        Mockito.when(dao.selectHistoryBySession(Mockito.eq("session"), Mockito.eq("ctx-user"), Mockito.eq(false)))
                .thenReturn(List.of(row(1L, "USER", "context fact")));
        WorkingMemorySessionSearchService service = new WorkingMemorySessionSearchService(dao);
        UserRequestContext.bind(new AuthenticatedUser("ctx-user", "refresh-session", UserRole.USER));

        Map<String, Object> fromContext = service.search(SessionSearchRequest.builder().sessionId("session").build());
        Map<String, Object> explicit = service.search(SessionSearchRequest.builder()
                .sessionId("session").userId("ctx-user").build());

        Assert.assertEquals(true, fromContext.get("success"));
        Assert.assertEquals(1, fromContext.get("message_count"));
        Assert.assertEquals(explicit.get("message_count"), fromContext.get("message_count"));
        Assert.assertEquals(explicit.get("messages"), fromContext.get("messages"));
        Mockito.verify(dao, Mockito.times(2)).selectHistoryBySession("session", "ctx-user", false);
    }

    /** 显式 userId 优先于请求上下文，上下文身份不会被使用。 */
    @Test
    public void explicitUserIdTakesPrecedenceOverRequestContext() {
        IWorkingMemoryMessageDao dao = Mockito.mock(IWorkingMemoryMessageDao.class);
        Mockito.when(dao.selectSessionSummary(Mockito.eq("session"), Mockito.any(), Mockito.anyBoolean()))
                .thenReturn(Map.of("title", "test"));
        Mockito.when(dao.selectHistoryBySession(Mockito.eq("session"), Mockito.any(), Mockito.anyBoolean()))
                .thenReturn(List.of(row(1L, "USER", "fact")));
        WorkingMemorySessionSearchService service = new WorkingMemorySessionSearchService(dao);
        UserRequestContext.bind(new AuthenticatedUser("ctx-user", "refresh-session", UserRole.USER));

        Map<String, Object> result = service.search(SessionSearchRequest.builder()
                .sessionId("session").userId("explicit-user").build());

        Assert.assertEquals(true, result.get("success"));
        Mockito.verify(dao).selectHistoryBySession("session", "explicit-user", false);
        Mockito.verify(dao, Mockito.never()).selectHistoryBySession("session", "ctx-user", false);
    }

    /** 工具面在无身份时直接失败，不把 null 交给检索服务。 */
    @Test
    public void toolRejectsMissingIdentityWithoutQueryingService() {
        SessionSearchService service = Mockito.mock(SessionSearchService.class);
        SessionSearchTool tool = new SessionSearchTool(service);

        ToolResultPayload nullContext = (ToolResultPayload) tool.execute(ToolInvokeRequest.builder()
                .arguments(Map.of("query", "Orchid")).build(), null);
        ToolResultPayload blankContext = (ToolResultPayload) tool.execute(ToolInvokeRequest.builder()
                .arguments(Map.of("query", "Orchid")).build(), AgentContext.builder().sessionId("s").build());
        ToolResultPayload blankUserId = (ToolResultPayload) tool.execute(ToolInvokeRequest.builder()
                .arguments(Map.of("query", "Orchid")).build(), AgentContext.builder().sessionId("s").userId("  ").build());

        for (ToolResultPayload payload : List.of(nullContext, blankContext, blankUserId)) {
            Assert.assertFalse(payload.isSuccess());
            Assert.assertEquals("failed", payload.getStatus());
            Assert.assertEquals("session_search_unauthenticated", payload.getErrorCode());
            Assert.assertTrue(payload.getLlmObservation().startsWith("tool_ok=false"));
            Assert.assertTrue(payload.getLlmObservation().contains("重新登录"));
            Assert.assertFalse(payload.getLlmObservation().contains("Exception"));
        }
        Mockito.verifyNoInteractions(service);
    }

    /** 工具先取运行上下文 userId，再回退当前请求身份；两者都透传给检索服务。 */
    @Test
    public void toolResolvesIdentityBeforeCallingService() {
        SessionSearchService service = Mockito.mock(SessionSearchService.class);
        Mockito.when(service.search(Mockito.any())).thenReturn(Map.of(
                "success", true, "mode", "discover", "results", List.of(), "count", 0));
        SessionSearchTool tool = new SessionSearchTool(service);
        UserRequestContext.bind(new AuthenticatedUser("request-user", "refresh-session", UserRole.ADMIN));

        tool.execute(ToolInvokeRequest.builder().arguments(Map.of("query", "q")).sessionId("current").build(),
                AgentContext.builder().sessionId("current").userId("context-user").build());
        tool.execute(ToolInvokeRequest.builder().arguments(Map.of("query", "q")).sessionId("current").build(),
                AgentContext.builder().sessionId("current").build());

        ArgumentCaptor<SessionSearchRequest> captor = ArgumentCaptor.forClass(SessionSearchRequest.class);
        Mockito.verify(service, Mockito.times(2)).search(captor.capture());
        Assert.assertEquals("context-user", captor.getAllValues().get(0).getUserId());
        Assert.assertEquals("request-user", captor.getAllValues().get(1).getUserId());
        Assert.assertEquals(UserRole.ADMIN, captor.getAllValues().get(1).getRole());
    }

    private static boolean owned(Map<String, String> owners, String sessionId, String userId, boolean includeLegacy) {
        String owner = owners.get(sessionId);
        if (userId == null) return true;
        if (userId.equals(owner)) return true;
        return includeLegacy && owner == null;
    }

    private static WorkingMemorySearchMessage row(long id, String role, String content) {
        return row(id, role, content, "session");
    }

    private static WorkingMemorySearchMessage row(long id, String role, String content, String sessionId) {
        WorkingMemorySearchMessage row = new WorkingMemorySearchMessage();
        row.setId(id);
        row.setSessionId(sessionId);
        row.setRequestId("request");
        row.setTurnSeq(1);
        row.setSeqNo((int) id);
        row.setRole(role);
        row.setContent(content);
        return row;
    }

    private static SessionSearchRequest request(String sessionId, String userId, UserRole role) {
        return SessionSearchRequest.builder().sessionId(sessionId).userId(userId).role(role).build();
    }
}
