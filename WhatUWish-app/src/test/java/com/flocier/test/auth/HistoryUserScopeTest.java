package com.flocier.test.auth;

import com.flocier.application.agent.runtimeevent.history.RuntimeHistoryQueryService;
import com.flocier.application.agent.runtimeevent.history.RuntimeHistoryReplayAssembler;
import com.flocier.domain.agent.runtime.event.RuntimeReplayAssembler;
import com.flocier.domain.agent.runtime.event.RuntimeReplayEventMapper;
import com.flocier.domain.agent.file.ConversationFileRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.LedgerRunView;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.agent.ledger.model.replay.RunReplayTimeline;
import com.flocier.domain.agent.ledger.service.ExecutionReplayService;
import com.flocier.domain.agent.ledger.service.LedgerQueryService;
import com.flocier.domain.agent.ledger.service.replay.rich.RichRuntimeReplayProjectorRegistry;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.exception.AuthenticationException;
import org.junit.After;
import org.junit.Assert;
import org.junit.Test;
import org.mockito.Mockito;

import java.time.Instant;
import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;

/**
 * 历史查询的归属矩阵：所有者、他人、管理员读空归属、管理员读他人。
 * 跨用户与普通用户读历史数据统一表现为「不存在」。
 */
public class HistoryUserScopeTest {

    private final LedgerQueryService ledgerQuery = Mockito.mock(LedgerQueryService.class);
    private final ExecutionReplayService replayService = Mockito.mock(ExecutionReplayService.class);
    private final RuntimeHistoryQueryService service = new RuntimeHistoryQueryService(
            ledgerQuery,
            replayService,
            new RuntimeHistoryReplayAssembler(
                    new RuntimeReplayEventMapper(),
                    new RichRuntimeReplayProjectorRegistry(List.of()),
                    new RuntimeReplayAssembler(),
                    Mockito.mock(IArtifactLedgerRepository.class),
                    Mockito.mock(ConversationFileRepository.class)));

    @After
    public void cleanup() {
        UserRequestContext.clear();
    }

    @Test
    public void normalUserListOnlyQueriesOwnedSessions() {
        bind("user-a", UserRole.USER);
        Mockito.when(ledgerQuery.queryRecentSessionsByUser("user-a", 51, null, null))
                .thenReturn(List.of(session("s-own", "user-a", 10)));

        List<String> ids = service.listSessions(50).stream().map(item -> item.getSessionId()).toList();

        Assert.assertEquals(List.of("s-own"), ids);
        Mockito.verify(ledgerQuery, Mockito.never()).queryLegacySessions(any(), any(), any());
    }

    @Test
    public void adminListMergesOwnedAndLegacySessionsByRecency() {
        bind("admin", UserRole.ADMIN);
        Mockito.when(ledgerQuery.queryRecentSessionsByUser("admin", 51, null, null))
                .thenReturn(List.of(session("s-own", "admin", 10)));
        Mockito.when(ledgerQuery.queryLegacySessions(51, null, null))
                .thenReturn(List.of(session("s-legacy", null, 20)));

        List<String> ids = service.listSessions(50).stream().map(item -> item.getSessionId()).toList();

        Assert.assertEquals(List.of("s-legacy", "s-own"), ids);
    }

    @Test
    public void ownerCanReadOwnSession() {
        bind("user-a", UserRole.USER);
        Mockito.when(ledgerQuery.querySession("s-own")).thenReturn(java.util.Optional.of(session("s-own", "user-a", 10)));
        Mockito.when(ledgerQuery.queryRuns(any())).thenReturn(List.of());
        Mockito.when(replayService.replayRuns(any())).thenReturn(List.of());

        Assert.assertTrue(service.findSession("s-own", 50, true).isPresent());
    }

    @Test
    public void otherUserSessionIsNotFound() {
        bind("user-a", UserRole.USER);
        Mockito.when(ledgerQuery.querySession("s-other")).thenReturn(java.util.Optional.of(session("s-other", "user-b", 10)));

        Assert.assertTrue(service.findSession("s-other", 50, true).isEmpty());
        Mockito.verifyNoInteractions(replayService);
    }

    @Test
    public void adminCanReadLegacySessionButNotAnotherUsersSession() {
        bind("admin", UserRole.ADMIN);
        Mockito.when(ledgerQuery.querySession("s-legacy")).thenReturn(java.util.Optional.of(session("s-legacy", null, 10)));
        Mockito.when(ledgerQuery.queryRuns(any())).thenReturn(List.of());
        Mockito.when(replayService.replayRuns(any())).thenReturn(List.of());
        Mockito.when(ledgerQuery.querySession("s-other")).thenReturn(java.util.Optional.of(session("s-other", "user-b", 10)));

        Assert.assertTrue(service.findSession("s-legacy", 50, true).isPresent());
        Assert.assertTrue(service.findSession("s-other", 50, true).isEmpty());
    }

    @Test
    public void ownerCanReadOwnRun() {
        bind("user-a", UserRole.USER);
        RunLedgerEntity run = run("run-own", "s-own", "user-a");
        Mockito.when(ledgerQuery.queryRunView("run-own")).thenReturn(java.util.Optional.of(view(run, null)));
        Mockito.when(replayService.replayRun("run-own")).thenReturn(timeline(run));

        Assert.assertTrue(service.findRun("run-own", true).isPresent());
    }

    @Test
    public void otherUserRunIsNotFound() {
        bind("user-a", UserRole.USER);
        RunLedgerEntity run = run("run-other", "s-other", "user-b");
        Mockito.when(ledgerQuery.queryRunView("run-other")).thenReturn(java.util.Optional.of(view(run, null)));

        Assert.assertTrue(service.findRun("run-other", true).isEmpty());
        Mockito.verifyNoInteractions(replayService);
    }

    @Test
    public void runWithoutOwnerFallsBackToSessionOwner() {
        bind("user-a", UserRole.USER);
        RunLedgerEntity run = run("run-legacy-owned", "s-own", null);
        Mockito.when(ledgerQuery.queryRunView("run-legacy-owned"))
                .thenReturn(java.util.Optional.of(view(run, session("s-own", "user-a", 10))));
        Mockito.when(replayService.replayRun("run-legacy-owned")).thenReturn(timeline(run));

        Assert.assertTrue(service.findRun("run-legacy-owned", true).isPresent());
    }

    @Test
    public void legacyRunIsVisibleOnlyToAdmin() {
        RunLedgerEntity run = run("run-legacy", "s-legacy", null);
        Mockito.when(ledgerQuery.queryRunView("run-legacy")).thenReturn(java.util.Optional.of(view(run, null)));
        Mockito.when(replayService.replayRun("run-legacy")).thenReturn(timeline(run));

        bind("user-a", UserRole.USER);
        Assert.assertTrue(service.findRun("run-legacy", true).isEmpty());

        bind("admin", UserRole.ADMIN);
        Assert.assertTrue(service.findRun("run-legacy", true).isPresent());
    }

    @Test
    public void historyWithoutIdentityIsUnauthenticated() {
        try {
            service.listSessions(50);
            Assert.fail("历史查询必须要求登录身份");
        } catch (AuthenticationException expected) {
            Assert.assertEquals("UNAUTHENTICATED", expected.getCode());
        }
        Mockito.verify(ledgerQuery, Mockito.never()).queryRecentSessionsByUser(anyString(), any(), any(), any());
    }

    private void bind(String userId, UserRole role) {
        UserRequestContext.bind(new AuthenticatedUser(userId, "auth-" + userId, role));
    }

    private SessionLedgerEntity session(String sessionId, String userId, long lastActiveEpochSecond) {
        return SessionLedgerEntity.builder()
                .sessionId(sessionId)
                .userId(userId)
                .startedAt(Instant.EPOCH)
                .lastActiveAt(Instant.EPOCH.plusSeconds(lastActiveEpochSecond))
                .build();
    }

    private RunLedgerEntity run(String runId, String sessionId, String userId) {
        return RunLedgerEntity.builder()
                .runId(runId)
                .sessionId(sessionId)
                .userId(userId)
                .requestId("req-" + runId)
                .agentId("react-runtime")
                .status("COMPLETED")
                .startedAt(Instant.EPOCH)
                .finishedAt(Instant.EPOCH)
                .build();
    }

    private LedgerRunView view(RunLedgerEntity run, SessionLedgerEntity session) {
        return LedgerRunView.builder().run(run).session(session).build();
    }

    private RunReplayTimeline timeline(RunLedgerEntity run) {
        return RunReplayTimeline.builder()
                .runId(run.getRunId())
                .sessionId(run.getSessionId())
                .entries(List.of())
                .build();
    }
}
