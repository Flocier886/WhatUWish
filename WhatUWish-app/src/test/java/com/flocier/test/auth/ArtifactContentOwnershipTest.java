package com.flocier.test.auth;

import com.flocier.application.agent.artifact.ArtifactContentApplicationService;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentAccessService;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactDeliveryFile;
import com.flocier.domain.agent.runtime.artifact.content.UserAwareArtifactAccessAuthorizer;
import com.flocier.domain.agent.runtime.file.ConversationFileSession;
import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.ledger.model.entity.SessionLedgerEntity;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryConversationFileRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.artifact.adapter.LocalArtifactContentStoreBackend;
import com.flocier.infrastructure.artifact.service.RoutingArtifactContentStore;
import com.flocier.types.artifact.exception.ArtifactContentAccessException;
import com.flocier.types.artifact.model.ArtifactAccessState;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.exception.AuthenticationException;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;

/**
 * Artifact 内容访问的归属矩阵：主体来自登录用户，归属由 run → session 解析。
 * 他人产物与普通用户读空归属历史一律拒绝；管理员也不能读取他人产物。
 */
public class ArtifactContentOwnershipTest {

    @Rule
    public TemporaryFolder temporary = new TemporaryFolder();

    private final InMemoryArtifactLedgerRepository artifacts = new InMemoryArtifactLedgerRepository();
    private final InMemoryRunLedgerRepository runs = new InMemoryRunLedgerRepository();
    private final InMemorySessionLedgerRepository sessions = new InMemorySessionLedgerRepository();
    private final InMemoryConversationFileRepository files = new InMemoryConversationFileRepository();
    private ArtifactContentApplicationService app;

    @Before
    public void setUp() throws Exception {
        LocalArtifactContentStoreBackend backend =
                new LocalArtifactContentStoreBackend(temporary.getRoot().toString());
        ArtifactContentAccessService domain = new ArtifactContentAccessService(
                artifacts,
                new UserAwareArtifactAccessAuthorizer(),
                new RoutingArtifactContentStore(List.of(backend)),
                runs,
                sessions,
                files);
        app = new ArtifactContentApplicationService(domain);

        sessions.save(session("s-own", "user-a"));
        runs.save(run("run-own", "s-own", "user-a"));
        runs.save(run("run-session-owned", "s-own", null));
        write("own/run-own/report.md");
        artifacts.save(artifact("run-own", "a-own", "own/run-own/report.md"));
        artifacts.save(artifact("run-session-owned", "a-session-owned", "own/run-own/report.md"));

        sessions.save(session("s-legacy", null));
        runs.save(run("run-legacy", "s-legacy", null));
        artifacts.save(artifact("run-legacy", "a-legacy", "own/run-own/report.md"));

        // 图片工作台没有 Run：产物归属来自 Artifact 登记的会话，会话尚未产生 Run 时由文件会话兜底。
        files.createSession(fileSession("s-workbench", "user-a"));
        files.createSession(fileSession("s-workbench-legacy", null));
        artifacts.save(artifact("exec-workbench", "a-workbench", "own/run-own/report.md", "s-workbench"));
        artifacts.save(artifact("exec-workbench-legacy", "a-workbench-legacy",
                "own/run-own/report.md", "s-workbench-legacy"));
    }

    @After
    public void cleanup() {
        UserRequestContext.clear();
    }

    @Test
    public void ownerCanReadOwnArtifacts() throws Exception {
        bind("user-a", UserRole.USER);

        ArtifactDeliveryFile metadata = app.metadata("run-own", "a-own");
        Assert.assertEquals(ArtifactAccessState.AVAILABLE, metadata.getAccessState());
        Assert.assertEquals("# report", app.preview("run-own", "a-own").getText());
        try (var stream = app.download("run-own", "a-own").getStream()) {
            Assert.assertEquals("# report", new String(stream.readAllBytes(), StandardCharsets.UTF_8));
        }
    }

    @Test
    public void otherUserCannotReadArtifacts() {
        bind("user-b", UserRole.USER);

        assertForbidden(() -> app.metadata("run-own", "a-own"));
        assertForbidden(() -> app.preview("run-own", "a-own"));
        assertForbidden(() -> app.download("run-own", "a-own"));
    }

    @Test
    public void adminCannotReadAnotherUsersArtifacts() {
        bind("admin", UserRole.ADMIN);

        assertForbidden(() -> app.metadata("run-own", "a-own"));
        assertForbidden(() -> app.preview("run-own", "a-own"));
        assertForbidden(() -> app.download("run-own", "a-own"));
    }

    @Test
    public void runWithoutOwnerFallsBackToSessionOwner() throws Exception {
        bind("user-a", UserRole.USER);

        Assert.assertEquals(ArtifactAccessState.AVAILABLE,
                app.metadata("run-session-owned", "a-session-owned").getAccessState());
        try (var stream = app.download("run-session-owned", "a-session-owned").getStream()) {
            Assert.assertEquals("# report", new String(stream.readAllBytes(), StandardCharsets.UTF_8));
        }
    }

    @Test
    public void workbenchArtifactsWithoutRunUseSessionFileOwner() throws Exception {
        bind("user-a", UserRole.USER);

        ArtifactDeliveryFile metadata = app.metadata("exec-workbench", "a-workbench");
        Assert.assertEquals(ArtifactAccessState.AVAILABLE, metadata.getAccessState());
        Assert.assertEquals("# report", app.preview("exec-workbench", "a-workbench").getText());
        try (var stream = app.download("exec-workbench", "a-workbench").getStream()) {
            Assert.assertEquals("# report", new String(stream.readAllBytes(), StandardCharsets.UTF_8));
        }
    }

    @Test
    public void otherUserCannotReadWorkbenchArtifacts() {
        bind("user-b", UserRole.USER);

        assertForbidden(() -> app.metadata("exec-workbench", "a-workbench"));
        assertForbidden(() -> app.preview("exec-workbench", "a-workbench"));
        assertForbidden(() -> app.download("exec-workbench", "a-workbench"));
    }

    @Test
    public void legacyWorkbenchArtifactsAreVisibleOnlyToAdmin() {
        bind("user-a", UserRole.USER);
        assertForbidden(() -> app.metadata("exec-workbench-legacy", "a-workbench-legacy"));

        bind("admin", UserRole.ADMIN);
        Assert.assertEquals(ArtifactAccessState.AVAILABLE,
                app.metadata("exec-workbench-legacy", "a-workbench-legacy").getAccessState());
    }

    @Test
    public void legacyArtifactsAreVisibleOnlyToAdmin() {
        bind("user-a", UserRole.USER);
        assertForbidden(() -> app.metadata("run-legacy", "a-legacy"));

        bind("admin", UserRole.ADMIN);
        Assert.assertEquals(ArtifactAccessState.AVAILABLE, app.metadata("run-legacy", "a-legacy").getAccessState());
    }

    @Test
    public void artifactAccessRequiresAuthentication() {
        try {
            app.metadata("run-own", "a-own");
            Assert.fail("未登录不应读取 Artifact");
        } catch (AuthenticationException expected) {
            Assert.assertEquals("UNAUTHENTICATED", expected.getCode());
        }
    }

    private void bind(String userId, UserRole role) {
        UserRequestContext.bind(new AuthenticatedUser(userId, "auth-" + userId, role));
    }

    private void assertForbidden(ThrowingRunnable action) {
        try {
            action.run();
            Assert.fail("预期 Artifact 访问被拒绝");
        } catch (ArtifactContentAccessException expected) {
            Assert.assertEquals(ArtifactAccessState.FORBIDDEN, expected.getState());
        } catch (Exception unexpected) {
            throw new AssertionError("预期 ArtifactContentAccessException", unexpected);
        }
    }

    private SessionLedgerEntity session(String sessionId, String userId) {
        return SessionLedgerEntity.builder()
                .sessionId(sessionId)
                .userId(userId)
                .status("ACTIVE")
                .startedAt(Instant.EPOCH)
                .lastActiveAt(Instant.EPOCH)
                .build();
    }

    private RunLedgerEntity run(String runId, String sessionId, String userId) {
        return RunLedgerEntity.builder()
                .runId(runId)
                .sessionId(sessionId)
                .userId(userId)
                .requestId("req-" + runId)
                .status("COMPLETED")
                .startedAt(Instant.EPOCH)
                .idempotencyKey("run:start:" + runId)
                .build();
    }

    private ArtifactLedgerEntity artifact(String runId, String artifactId, String key) {
        return artifact(runId, artifactId, key, "s-own");
    }

    private ArtifactLedgerEntity artifact(String runId, String artifactId, String key, String sessionId) {
        return ArtifactLedgerEntity.builder()
                .runId(runId).sessionId(sessionId).artifactId(artifactId)
                .artifactName("report.md").fileName("report.md").artifactType("report").artifactRole("output")
                .visibility("visible").storageType("file_ref").storageKey(key).storageRef(key)
                .mimeType("text/markdown").deleted(0).build();
    }

    private ConversationFileSession fileSession(String sessionId, String userId) {
        return new ConversationFileSession(sessionId, "0".repeat(64), Instant.EPOCH,
                Instant.EPOCH.plusSeconds(3600), userId);
    }

    private void write(String key) throws Exception {
        Path target = temporary.getRoot().toPath().resolve(key);
        Files.createDirectories(target.getParent());
        Files.write(target, "# report".getBytes(StandardCharsets.UTF_8));
    }

    private interface ThrowingRunnable {
        void run() throws Exception;
    }
}
