package com.flocier.test.lifecycle;

import com.flocier.application.agent.file.ConversationFileSessionService;
import com.flocier.application.agent.runtimeevent.history.RuntimeHistoryQueryService;
import com.flocier.application.agent.runtimeevent.history.RuntimeHistoryReplayAssembler;
import com.flocier.application.agent.runtimeevent.history.SessionLifecycleService;
import com.flocier.application.agent.runtimeevent.history.dto.DeleteSessionResultDTO;
import com.flocier.domain.agent.artifact.content.ArtifactAccessSubject;
import com.flocier.domain.agent.artifact.content.ArtifactContentAccessService;
import com.flocier.domain.agent.artifact.content.UserAwareArtifactAccessAuthorizer;
import com.flocier.domain.agent.file.ConversationFileRecord;
import com.flocier.domain.agent.file.ConversationFileSession;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.agent.ledger.service.ExecutionReplayService;
import com.flocier.domain.agent.ledger.service.LedgerQueryService;
import com.flocier.domain.agent.runtime.event.RuntimeReplayAssembler;
import com.flocier.domain.agent.runtime.event.RuntimeReplayEventMapper;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryConversationFileRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import com.flocier.infrastructure.artifact.adapter.LocalArtifactContentStoreBackend;
import com.flocier.infrastructure.artifact.service.RoutingArtifactContentStore;
import com.flocier.types.artifact.exception.ArtifactContentAccessException;
import com.flocier.types.artifact.model.ArtifactAccessState;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Instant;
import java.util.List;

/**
 * 软删除后的可见性：列表、会话详情、Run 回放、文件会话与 Artifact 内容同时按不存在处理。
 * 使用真实内存仓储串联完整删除链路，而不是单独桩住某一层。
 */
public class SessionLifecycleVisibilityTest {

    private static final String OWNER = "user-owner";
    private static final String SESSION_ID = "session-delete-me";
    private static final String RUN_ID = "run-delete-me";
    private static final String ARTIFACT_ID = "artifact-delete-me";

    @Rule
    public TemporaryFolder temporary = new TemporaryFolder();

    private final InMemorySessionLedgerRepository sessions = new InMemorySessionLedgerRepository();
    private final InMemoryRunLedgerRepository runs = new InMemoryRunLedgerRepository();
    private final InMemoryArtifactLedgerRepository artifacts = new InMemoryArtifactLedgerRepository();
    private final InMemoryConversationFileRepository files = new InMemoryConversationFileRepository();

    private SessionLifecycleService lifecycle;
    private RuntimeHistoryQueryService history;
    private ConversationFileSessionService fileSessions;
    private ArtifactContentAccessService artifactAccess;

    @Before
    public void setUp() {
        UserRequestContext.bind(new AuthenticatedUser(OWNER, "auth-owner", UserRole.USER));

        Instant now = Instant.now();
        sessions.save(SessionLedgerEntity.builder()
                .sessionId(SESSION_ID).userId(OWNER).title("待删除会话")
                .status("ACTIVE").startedAt(now).lastActiveAt(now).updatedAt(now)
                .runCount(1).finishedRunCount(1).failedRunCount(0).build());
        runs.save(RunLedgerEntity.builder()
                .runId(RUN_ID).sessionId(SESSION_ID).userId(OWNER).requestId("req-" + RUN_ID)
                .agentId("react-runtime").status("COMPLETED").queryText("问题")
                .startedAt(now).finishedAt(now).build());
        artifacts.save(ArtifactLedgerEntity.builder()
                .artifactId(ARTIFACT_ID).runId(RUN_ID).sessionId(SESSION_ID)
                .artifactRole("output").visibility("visible").deleted(0)
                .artifactType("report").storageType("local_artifact_storage")
                .storageKey("missing/" + RUN_ID + "/report.md").fileName("report.md")
                .mimeType("text/markdown").createdAt(now).build());
        files.createSession(new ConversationFileSession(SESSION_ID, "0".repeat(64), now,
                now.plusSeconds(3600), OWNER));
        files.save(new ConversationFileRecord("file-1", SESSION_ID, "note.txt", "text/plain", 5L, "hash",
                "local_artifact_storage", "missing/file-1", "READY", now, null));

        LedgerQueryService ledgerQuery = new LedgerQueryService(sessions, runs,
                new InMemoryLlmInvocationLedgerRepository(), new InMemoryToolInvocationLedgerRepository(),
                artifacts);
        ExecutionReplayService replayService = org.mockito.Mockito.mock(ExecutionReplayService.class);
        org.mockito.Mockito.when(replayService.replayRuns(org.mockito.ArgumentMatchers.any()))
                .thenReturn(List.of());
        org.mockito.Mockito.when(replayService.replayRun(org.mockito.ArgumentMatchers.anyString()))
                .thenReturn(com.flocier.domain.agent.ledger.model.replay.RunReplayTimeline.builder()
                        .runId(RUN_ID).sessionId(SESSION_ID).entries(List.of()).build());

        history = new RuntimeHistoryQueryService(ledgerQuery, replayService,
                new RuntimeHistoryReplayAssembler(new RuntimeReplayEventMapper(),
                        new com.flocier.domain.agent.ledger.service.replay.rich.RichRuntimeReplayProjectorRegistry(
                                List.of()),
                        new RuntimeReplayAssembler(), artifacts, files));
        ReflectionTestUtils.setField(history, "sessionLifecycleEnabled", true);

        fileSessions = new ConversationFileSessionService(files, 30);
        ReflectionTestUtils.setField(fileSessions, "sessionLifecycleEnabled", true);
        ReflectionTestUtils.setField(fileSessions, "sessionLedgerRepository", sessions);

        LocalArtifactContentStoreBackend backend =
                new LocalArtifactContentStoreBackend(temporary.getRoot().toString());
        artifactAccess = new ArtifactContentAccessService(artifacts,
                new UserAwareArtifactAccessAuthorizer(),
                new RoutingArtifactContentStore(List.of(backend)), runs, sessions, files);
        ReflectionTestUtils.setField(artifactAccess, "sessionLifecycleEnabled", true);

        lifecycle = new SessionLifecycleService(sessions, runs, artifacts, files, true);
        ReflectionTestUtils.setField(fileSessions, "sessionLifecycleService", lifecycle);
    }

    @After
    public void cleanup() {
        UserRequestContext.clear();
    }

    @Test
    public void softDeleteHidesSessionFromEveryReadPath() {
        ArtifactAccessSubject subject = ArtifactAccessSubject.authenticated(OWNER, UserRole.USER);

        // 删除前均可读，证明删除是可见性翻转的唯一原因。
        var detailBefore = history.findSession(SESSION_ID, 20, false).orElseThrow();
        Assert.assertEquals(1, detailBefore.getSession().getArtifactCount());
        Assert.assertNull(detailBefore.getSession().getArchivedAt());
        var listBefore = history.listSessions(20).stream()
                .filter(item -> SESSION_ID.equals(item.getSessionId())).findFirst().orElseThrow();
        Assert.assertEquals(1, listBefore.getArtifactCount());
        Assert.assertTrue(history.findSession(SESSION_ID, 20, false).isPresent());
        Assert.assertTrue(history.findRun(RUN_ID).isPresent());
        Assert.assertEquals(ArtifactAccessState.UNAVAILABLE,
                artifactAccess.metadata(RUN_ID, ARTIFACT_ID, subject).getAccessState());
        fileSessions.requireAccess(SESSION_ID);
        fileSessions.requireForRun(SESSION_ID, false);
        Assert.assertEquals(List.of(SESSION_ID), history.listSessions(20).stream()
                .map(item -> item.getSessionId()).toList());

        DeleteSessionResultDTO deleted = lifecycle.delete(SESSION_ID);

        Assert.assertTrue(deleted.deleted());
        Assert.assertEquals(1, deleted.runCount());
        Assert.assertEquals(1, deleted.fileCount());
        Assert.assertEquals(1, deleted.artifactCount());

        Assert.assertTrue(history.findSession(SESSION_ID, 20, false).isEmpty());
        Assert.assertTrue(history.findRun(RUN_ID).isEmpty());
        Assert.assertTrue(history.listSessions(20).stream()
                .noneMatch(item -> SESSION_ID.equals(item.getSessionId())));
        assertFileForbidden();
        try {
            artifactAccess.metadata(RUN_ID, ARTIFACT_ID, subject);
            Assert.fail("已删除会话下的 Artifact 应不可读");
        } catch (ArtifactContentAccessException expected) {
            Assert.assertEquals(ArtifactAccessState.NOT_FOUND, expected.getState());
        }
    }

    @Test
    public void archiveUpdateRecordsArchivedAtAndSummaryArtifactCount() {
        var updated = lifecycle.update(SESSION_ID,
                new com.flocier.application.agent.runtimeevent.history.dto.SessionUpdateCommand(
                        null, null, true));

        Assert.assertTrue(updated.isArchived());
        Assert.assertNotNull(updated.getArchivedAt());
        Assert.assertEquals(1, updated.getArtifactCount());
        var archivedList = history.listSessions(20, null, null, true);
        Assert.assertEquals(1, archivedList.getSessions().size());
        Assert.assertEquals(updated.getArchivedAt(), archivedList.getSessions().get(0).getArchivedAt());
        Assert.assertEquals(1, archivedList.getSessions().get(0).getArtifactCount());

        var restored = lifecycle.update(SESSION_ID,
                new com.flocier.application.agent.runtimeevent.history.dto.SessionUpdateCommand(
                        null, null, false));
        Assert.assertFalse(restored.isArchived());
        Assert.assertNull(restored.getArchivedAt());
    }

    @Test
    public void artifactCountCountsOnlyVisibleOutputArtifactsOfSession() {
        Instant now = Instant.now();
        artifacts.save(ArtifactLedgerEntity.builder()
                .artifactId("artifact-input").runId(RUN_ID).sessionId(SESSION_ID)
                .artifactRole("input").visibility("visible").deleted(0).createdAt(now).build());
        artifacts.save(ArtifactLedgerEntity.builder()
                .artifactId("artifact-internal").runId(RUN_ID).sessionId(SESSION_ID)
                .artifactRole("output").visibility("internal").deleted(0).createdAt(now).build());
        artifacts.save(ArtifactLedgerEntity.builder()
                .artifactId("artifact-deleted").runId(RUN_ID).sessionId(SESSION_ID)
                .artifactRole("output").visibility("visible").deleted(1).createdAt(now).build());
        artifacts.save(ArtifactLedgerEntity.builder()
                .artifactId("artifact-other-session").runId("run-other").sessionId("session-other")
                .artifactRole("output").visibility("visible").deleted(0).createdAt(now).build());

        var summary = lifecycle.update(SESSION_ID,
                new com.flocier.application.agent.runtimeevent.history.dto.SessionUpdateCommand(
                        "新标题", null, null));

        Assert.assertEquals(1, summary.getArtifactCount());
        Assert.assertEquals(1, history.listSessions(20, null, null, false)
                .getSessions().stream().filter(item -> SESSION_ID.equals(item.getSessionId()))
                .findFirst().orElseThrow().getArtifactCount());
    }

    @Test
    public void repeatedDeleteIsIdempotentAndKeepsCountsAtZero() {
        Assert.assertTrue(lifecycle.delete(SESSION_ID).deleted());

        DeleteSessionResultDTO second = lifecycle.delete(SESSION_ID);

        Assert.assertFalse(second.deleted());
        Assert.assertEquals(0, second.runCount());
        Assert.assertEquals(0, second.fileCount());
        Assert.assertEquals(0, second.artifactCount());
    }

    @Test
    public void deletedSessionCannotBeUpdatedOrReadByAnotherUser() {
        lifecycle.delete(SESSION_ID);

        Assert.assertEquals("RESOURCE_NOT_FOUND", Assert.assertThrows(ResourceAccessDeniedException.class,
                () -> lifecycle.update(SESSION_ID,
                        new com.flocier.application.agent.runtimeevent.history.dto.SessionUpdateCommand(
                                "新标题", null, null))).getCode());

        UserRequestContext.bind(new AuthenticatedUser("user-intruder", "auth-intruder", UserRole.USER));
        Assert.assertEquals("RESOURCE_NOT_FOUND", Assert.assertThrows(ResourceAccessDeniedException.class,
                () -> lifecycle.delete(SESSION_ID)).getCode());
    }

    private void assertFileForbidden() {
        try {
            fileSessions.requireAccess(SESSION_ID);
            Assert.fail("已删除会话的文件访问应被拒绝");
        } catch (ResourceAccessDeniedException expected) {
            Assert.assertEquals("RESOURCE_NOT_FOUND", expected.getCode());
        }
        try {
            fileSessions.requireForRun(SESSION_ID, false);
            Assert.fail("已删除会话不应允许启动 Run");
        } catch (ResourceAccessDeniedException expected) {
            Assert.assertEquals("RESOURCE_NOT_FOUND", expected.getCode());
        }
    }
}
