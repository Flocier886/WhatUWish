package com.flocier.test.artifact;

import com.alibaba.fastjson.JSON;
import com.flocier.application.agent.artifact.library.ArtifactBatchDeleteResult;
import com.flocier.application.agent.artifact.library.ArtifactLibraryPage;
import com.flocier.application.agent.artifact.library.ArtifactLibraryService;
import com.flocier.domain.agent.artifact.view.ArtifactViewV1;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerFactService;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryConversationFileRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import com.flocier.infrastructure.artifact.adapter.LocalArtifactContentStoreBackend;
import com.flocier.infrastructure.artifact.service.RoutingArtifactContentStore;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.exception.AuthorizationException;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import com.flocier.types.exception.BadRequestException;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

/**
 * 全局产物库：归属矩阵、键集游标、筛选、详情与软删除。
 * 使用真实内存仓储与本地内容存储，验证服务层到 Port 的完整路径。
 */
public class ArtifactLibraryServiceTest {

    @Rule
    public TemporaryFolder temporary = new TemporaryFolder();

    private final InMemoryRunLedgerRepository runs = new InMemoryRunLedgerRepository();
    private final InMemorySessionLedgerRepository sessions = new InMemorySessionLedgerRepository();
    private final InMemoryConversationFileRepository files = new InMemoryConversationFileRepository();
    private final InMemoryToolInvocationLedgerRepository toolInvocations =
            new InMemoryToolInvocationLedgerRepository();
    private final InMemoryArtifactLedgerRepository artifacts =
            new InMemoryArtifactLedgerRepository(runs, sessions, files);
    private ArtifactLibraryService service;
    private RoutingArtifactContentStore store;

    private final Instant t1 = Instant.parse("2026-12-01T00:00:00Z");
    private final Instant t2 = Instant.parse("2026-12-02T00:00:00Z");

    @Before
    public void setUp() throws Exception {
        store = new RoutingArtifactContentStore(List.of(
                new LocalArtifactContentStoreBackend(temporary.getRoot().toString())));
        service = new ArtifactLibraryService(artifacts, artifacts, runs, sessions, files, toolInvocations, store, false);

        sessions.save(SessionLedgerEntity.builder().sessionId("s-a").userId("user-a").build());
        sessions.save(SessionLedgerEntity.builder().sessionId("s-b").userId("user-b").build());
        sessions.save(SessionLedgerEntity.builder().sessionId("s-legacy").build());
        runs.save(RunLedgerEntity.builder().runId("run-a").sessionId("s-a").userId("user-a").build());
        runs.save(RunLedgerEntity.builder().runId("run-b").sessionId("s-b").userId("user-b").build());
        runs.save(RunLedgerEntity.builder().runId("run-legacy").sessionId("s-legacy").build());

        write("a/one.md");
        write("a/two.md");
        write("a/percent.md");
        write("b/one.md");
        write("legacy/one.md");
        artifacts.save(artifact("run-a", "s-a", "a-one", "报告.md", "report", t1, "a/one.md", "第一份"));
        artifacts.save(artifact("run-a", "s-a", "a-two", "周报.md", "report", t2, "a/two.md", "第二份"));
        artifacts.save(artifact("run-a", "s-a", "a-percent", "折扣 50%.md", "report", t2, "a/percent.md", "百分号"));
        artifacts.save(artifact("run-b", "s-b", "b-one", "他人的.md", "report", t2, "b/one.md", "b"));
        artifacts.save(artifact("run-legacy", "s-legacy", "legacy-one", "历史.md", "report", t1,
                "legacy/one.md", "历史"));
    }

    @After
    public void cleanup() {
        UserRequestContext.clear();
    }

    @Test
    public void listOnlyContainsOwnDeliverableArtifactsAndNoStorageLocation() {
        bind("user-a", UserRole.USER);

        ArtifactLibraryPage page = service.list(null, null, null, null, null);

        assertEquals(3, page.items().size());
        assertTrue(page.items().stream().allMatch(item -> item.getArtifactId().startsWith("a-")));
        assertNull(page.nextCursor());
        String json = JSON.toJSONString(page);
        assertFalse(json.contains("storageKey"));
        assertFalse(json.contains("storageRef"));
        assertFalse(json.contains("a/one.md"));
        assertFalse(json.contains("legacy-one"));
    }

    @Test
    public void cursorKeepsOldOrderWhenNewerArtifactsAreWritten() throws Exception {
        bind("user-a", UserRole.USER);

        ArtifactLibraryPage first = service.list(null, "1", null, null, null);
        assertEquals(1, first.items().size());
        // 同一秒内按 artifact_id DESC：a-two 在前。
        assertEquals("a-two", first.items().get(0).getArtifactId());
        assertNotNull(first.nextCursor());

        write("a/new.md");
        artifacts.save(artifact("run-a", "s-a", "a-new", "新产物.md", "report", Instant.parse("2026-12-03T00:00:00Z"),
                "a/new.md", "新"));

        ArtifactLibraryPage second = service.list(first.nextCursor(), "2", null, null, null);
        assertEquals(2, second.items().size());
        assertEquals("a-percent", second.items().get(0).getArtifactId());
        assertEquals("a-one", second.items().get(1).getArtifactId());
        assertNull(second.nextCursor());
    }

    @Test
    public void typeSessionAndKeywordFiltersMatchEscapedLiterals() {
        bind("user-a", UserRole.USER);

        ArtifactLibraryPage bySession = service.list(null, null, null, "s-a", "周报");
        assertEquals(1, bySession.items().size());
        assertEquals("a-two", bySession.items().get(0).getArtifactId());

        // '%' 必须按字面匹配，不能变成通配符把另外两条也带出来。
        ArtifactLibraryPage percent = service.list(null, null, "report", "s-a", "%");
        assertEquals(1, percent.items().size());
        assertEquals("a-percent", percent.items().get(0).getArtifactId());

        // '_' 同理：没有名称包含下划线，期望空页。
        assertTrue(service.list(null, null, null, null, "_").items().isEmpty());
    }

    @Test
    public void detailViewCarriesRunSessionAndSafeCapabilities() {
        bind("user-a", UserRole.USER);

        ArtifactViewV1 view = service.detail("a-one");

        assertEquals("a-one", view.getArtifactId());
        assertEquals("run-a", view.getRunId());
        assertEquals("s-a", view.getSessionId());
        assertEquals("one.md", view.getOriginFileName());
        assertEquals("AVAILABLE", view.getAccess().getState());
        assertTrue(view.getCapabilities().isPreview());
        assertEquals(t1.toString(), view.getCreatedAt());
        assertFalse(JSON.toJSONString(view).contains("storageKey"));
    }

    @Test
    public void crossUserAndLegacyVisibilityFollowOwnershipPolicy() {
        bind("user-b", UserRole.USER);
        ResourceAccessDeniedException denied = assertThrows(ResourceAccessDeniedException.class,
                () -> service.detail("a-one"));
        assertEquals("ARTIFACT_NOT_FOUND", denied.getCode());
        assertThrows(ResourceAccessDeniedException.class, () -> service.delete("a-one"));

        bind("admin", UserRole.ADMIN);
        // ADMIN 仍不能读其他真实用户的产物。
        assertThrows(ResourceAccessDeniedException.class, () -> service.detail("a-one"));
        // 历史空归属仅 ADMIN 可见。
        assertEquals("legacy-one", service.detail("legacy-one").getArtifactId());
    }

    @Test
    public void deleteIsIdempotentAndKeepsPhysicalContent() throws Exception {
        bind("user-a", UserRole.USER);

        service.delete("a-one");
        service.delete("a-one");

        assertThrows(ResourceAccessDeniedException.class, () -> service.detail("a-one"));
        assertEquals(2, service.list(null, null, null, null, null).items().size());
        ArtifactLedgerEntity deleted = artifacts.findByArtifactId("a-one").orElseThrow();
        assertEquals(Integer.valueOf(1), deleted.getDeleted());
        assertNotNull(deleted.getDeletedAt());
        assertTrue(Files.exists(temporary.getRoot().toPath().resolve("a/one.md")));
    }

    @Test
    public void invalidCursorAndLimitAreRejectedInsteadOfRestarting() {
        bind("user-a", UserRole.USER);

        BadRequestException cursor = assertThrows(BadRequestException.class,
                () -> service.list("not-a-cursor", null, null, null, null));
        assertEquals("INVALID_CURSOR", cursor.getCode());
        BadRequestException limit = assertThrows(BadRequestException.class,
                () -> service.list(null, "51", null, null, null));
        assertEquals("INVALID_LIMIT", limit.getCode());
        assertThrows(BadRequestException.class, () -> service.list(null, "0", null, null, null));
    }

    @Test
    public void deletedSessionArtifactsAreHiddenWhenLifecycleEnabled() {
        bind("user-a", UserRole.USER);
        ArtifactLibraryService lifecycle = new ArtifactLibraryService(artifacts, artifacts, runs, sessions, files,
                toolInvocations, store, true);
        assertEquals(3, lifecycle.list(null, null, null, null, null).items().size());

        sessions.findBySessionId("s-a").orElseThrow().setDeletedAt(Instant.now());

        assertTrue(lifecycle.list(null, null, null, null, null).items().isEmpty());
        assertThrows(ResourceAccessDeniedException.class, () -> lifecycle.detail("a-one"));
    }

    @Test
    public void sessionFilterForAnotherUserIsForbidden() {
        bind("user-a", UserRole.USER);

        AuthorizationException denied = assertThrows(AuthorizationException.class,
                () -> service.list(null, null, null, "s-b", null));
        assertEquals("ARTIFACT_SESSION_FORBIDDEN", denied.getCode());
        assertNotEquals(0, service.list(null, null, null, "s-a", null).items().size());
    }

    @Test
    public void completedRunProjectsPersistedPrimaryAndToolStepNo() throws Exception {
        runs.save(RunLedgerEntity.builder().runId("run-primary").sessionId("s-a").userId("user-a")
                .status("COMPLETED").queryText("整理本周周报")
                .ext(Map.of(LedgerFactService.PRIMARY_ARTIFACT_ID_ATTRIBUTE, "p-two"))
                .build());
        write("a/p-one.md");
        write("a/p-two.md");
        ArtifactLedgerEntity p1 = artifact("run-primary", "s-a", "p-one", "初稿.md", "report", t1,
                "a/p-one.md", "初稿");
        p1.setToolInvocationId("tool-1");
        ArtifactLedgerEntity p2 = artifact("run-primary", "s-a", "p-two", "终稿.md", "report", t2,
                "a/p-two.md", "终稿");
        p2.setToolInvocationId("tool-2");
        artifacts.save(p1);
        artifacts.save(p2);
        toolInvocations.save(ToolInvocationLedgerEntity.builder()
                .toolInvocationId("tool-1").runId("run-primary").stepNo(3).build());
        toolInvocations.save(ToolInvocationLedgerEntity.builder()
                .toolInvocationId("tool-2").runId("run-primary").stepNo(4).build());
        bind("user-a", UserRole.USER);

        ArtifactViewV1 primary = service.detail("p-two");
        ArtifactViewV1 other = service.detail("p-one");

        assertEquals(Boolean.TRUE, primary.getPrimary());
        assertEquals(Integer.valueOf(4), primary.getProvenance().getStepNo());
        assertEquals("整理本周周报", primary.getProvenance().getRunTask());
        assertEquals(Boolean.FALSE, other.getPrimary());
        assertEquals(Integer.valueOf(3), other.getProvenance().getStepNo());
        String json = JSON.toJSONString(service.list(null, null, null, null, null));
        assertTrue(json.contains("\"primary\":true"));
        assertTrue(json.contains("\"stepNo\":4"));
    }

    @Test
    public void completedRunWithoutPersistedPrimaryFallsBackToFirstDeliverable() throws Exception {
        runs.save(RunLedgerEntity.builder().runId("run-fallback").sessionId("s-a").userId("user-a")
                .status("COMPLETED").build());
        write("a/f-early.md");
        write("a/f-late.md");
        artifacts.save(artifact("run-fallback", "s-a", "f-late", "晚.md", "report", t2,
                "a/f-late.md", "晚"));
        artifacts.save(artifact("run-fallback", "s-a", "f-early", "早.md", "report", t1,
                "a/f-early.md", "早"));
        bind("user-a", UserRole.USER);

        assertEquals(Boolean.TRUE, service.detail("f-early").getPrimary());
        assertEquals(Boolean.FALSE, service.detail("f-late").getPrimary());
    }

    @Test
    public void failedAndRunningRunsKeepPrimaryAndMissingStepNoNull() throws Exception {
        runs.save(RunLedgerEntity.builder().runId("run-failed").sessionId("s-a").userId("user-a")
                .status("FAILED")
                .ext(Map.of(LedgerFactService.PRIMARY_ARTIFACT_ID_ATTRIBUTE, "failed-art"))
                .build());
        runs.save(RunLedgerEntity.builder().runId("run-running").sessionId("s-a").userId("user-a")
                .status("RUNNING")
                .ext(Map.of(LedgerFactService.PRIMARY_ARTIFACT_ID_ATTRIBUTE, "running-art"))
                .build());
        write("a/failed.md");
        write("a/running.md");
        ArtifactLedgerEntity failed = artifact("run-failed", "s-a", "failed-art", "失败.md", "report", t1,
                "a/failed.md", "失败");
        failed.setToolInvocationId("missing-tool");
        artifacts.save(failed);
        ArtifactLedgerEntity running = artifact("run-running", "s-a", "running-art", "运行中.md", "report", t1,
                "a/running.md", "运行中");
        running.setToolInvocationId("missing-tool-running");
        artifacts.save(running);
        bind("user-a", UserRole.USER);

        ArtifactViewV1 failedView = service.detail("failed-art");
        ArtifactViewV1 runningView = service.detail("running-art");

        assertNull(failedView.getPrimary());
        assertNull(failedView.getProvenance().getStepNo());
        assertNull(runningView.getPrimary());
        assertNull(runningView.getProvenance().getStepNo());
    }

    @Test
    public void batchDeleteReturnsPerItemStatusesWithoutLeakingCrossUserExistence() {
        bind("user-a", UserRole.USER);

        ArtifactBatchDeleteResult result = service.deleteBatch(
                List.of("a-one", "a-two", "b-one", "missing", "a-one"));

        assertEquals(4, result.requested());
        assertEquals(2, result.deleted());
        assertEquals(2, result.notFound());
        assertEquals(List.of(
                new ArtifactBatchDeleteResult.Item("a-one", ArtifactBatchDeleteResult.STATUS_DELETED),
                new ArtifactBatchDeleteResult.Item("a-two", ArtifactBatchDeleteResult.STATUS_DELETED),
                new ArtifactBatchDeleteResult.Item("b-one", ArtifactBatchDeleteResult.STATUS_NOT_FOUND),
                new ArtifactBatchDeleteResult.Item("missing", ArtifactBatchDeleteResult.STATUS_NOT_FOUND)),
                result.items());
        assertEquals(1, service.list(null, null, null, null, null).items().size());

        ArtifactBatchDeleteResult repeated = service.deleteBatch(List.of("a-one"));
        assertEquals(1, repeated.deleted());
        assertEquals(ArtifactBatchDeleteResult.STATUS_DELETED, repeated.items().get(0).status());
    }

    @Test
    public void batchDeleteRejectsEmptyBlankAndOverLimitRequests() {
        bind("user-a", UserRole.USER);

        BadRequestException empty = assertThrows(BadRequestException.class,
                () -> service.deleteBatch(List.of()));
        assertEquals("INVALID_BATCH_ARTIFACTS", empty.getCode());
        BadRequestException blank = assertThrows(BadRequestException.class,
                () -> service.deleteBatch(java.util.Arrays.asList("a-one", " ")));
        assertEquals("INVALID_BATCH_ARTIFACTS", blank.getCode());

        List<String> tooMany = new ArrayList<>();
        for (int index = 0; index < 51; index++) {
            tooMany.add("id-" + index);
        }
        BadRequestException limit = assertThrows(BadRequestException.class,
                () -> service.deleteBatch(tooMany));
        assertEquals("BATCH_LIMIT_EXCEEDED", limit.getCode());
    }

    @Test
    public void requireReadableInOrderRejectsWholeBatchOnFirstCrossUserOrMissing() throws Exception {
        bind("user-a", UserRole.USER);

        ResourceAccessDeniedException denied = assertThrows(ResourceAccessDeniedException.class,
                () -> service.requireReadableInOrder(List.of("a-one", "b-one")));
        assertEquals("ARTIFACT_NOT_FOUND", denied.getCode());
        assertEquals(3, service.list(null, null, null, null, null).items().size());
        assertEquals("a-one", service.requireReadableInOrder(List.of("a-one")).get(0).getArtifactId());
    }

    private ArtifactLedgerEntity artifact(String runId, String sessionId, String artifactId, String name,
                                          String type, Instant createdAt, String key, String summary) {
        return ArtifactLedgerEntity.builder()
                .artifactId(artifactId).runId(runId).sessionId(sessionId)
                .artifactName(name).fileName(key.substring(key.lastIndexOf('/') + 1))
                .artifactType(type).artifactRole("output").visibility("visible")
                .storageType("file_ref").storageKey(key).storageRef(key)
                .mimeType("text/markdown").contentSummary(summary)
                .deleted(0).createdAt(createdAt).updatedAt(createdAt)
                .build();
    }

    private void write(String key) throws Exception {
        Path target = temporary.getRoot().toPath().resolve(key);
        Files.createDirectories(target.getParent());
        Files.write(target, ("# " + key).getBytes(StandardCharsets.UTF_8));
    }

    private void bind(String userId, UserRole role) {
        UserRequestContext.bind(new AuthenticatedUser(userId, "auth-" + userId, role));
    }
}
