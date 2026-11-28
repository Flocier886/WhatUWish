package com.flocier.test.auth;

import com.flocier.application.agent.file.ConversationFileService;
import com.flocier.application.agent.file.ConversationFileSessionService;
import com.flocier.domain.agent.runtime.file.ConversationFileSession;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryConversationFileRepository;
import com.flocier.infrastructure.artifact.adapter.LocalArtifactContentStoreBackend;
import com.flocier.infrastructure.artifact.service.RoutingArtifactContentStore;
import com.flocier.infrastructure.artifact.service.RoutingArtifactContentWriter;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.exception.AuthenticationException;
import com.flocier.types.file.exception.ConversationFileAccessException;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.ByteArrayInputStream;
import java.time.Instant;
import java.util.List;

/**
 * 会话文件的用户边界：上传、列表、元数据、预览、下载、删除都先校验会话归属。
 * 他人会话与普通用户读空归属历史统一拒绝；管理员只额外放行历史会话。
 */
public class ConversationFileSessionOwnershipTest {

    @Rule
    public TemporaryFolder temporary = new TemporaryFolder();

    private InMemoryConversationFileRepository repository;
    private ConversationFileSessionService sessions;
    private ConversationFileService files;
    private String ownedSessionId;

    @Before
    public void setUp() throws Exception {
        repository = new InMemoryConversationFileRepository();
        sessions = new ConversationFileSessionService(repository, 30);
        LocalArtifactContentStoreBackend backend =
                new LocalArtifactContentStoreBackend(temporary.getRoot().toString());
        RoutingArtifactContentWriter writer = new RoutingArtifactContentWriter(List.of(backend));
        files = new ConversationFileService(sessions, repository, writer, writer,
                new RoutingArtifactContentStore(List.of(backend)),
                "local_artifact_storage", "", 1024, 5, 2);

        bind("user-owner", UserRole.USER);
        ownedSessionId = sessions.create().sessionId();
        files.upload(ownedSessionId, "note.txt", "text/plain", 5,
                new ByteArrayInputStream("hello".getBytes()));
    }

    @After
    public void cleanup() {
        UserRequestContext.clear();
    }

    @Test
    public void ownerKeepsFullAccessToOwnSession() throws Exception {
        bind("user-owner", UserRole.USER);

        String fileId = files.list(ownedSessionId).get(0).fileId();
        Assert.assertEquals("note.txt", files.metadata(ownedSessionId, fileId).name());
        try (var stream = files.download(ownedSessionId, fileId)) {
            Assert.assertEquals("hello", new String(stream.readAllBytes()));
        }
        Assert.assertEquals("text/plain; charset=UTF-8", files.preview(ownedSessionId, fileId).contentType());
        files.remove(ownedSessionId, fileId);
        Assert.assertEquals("REMOVED", files.metadata(ownedSessionId, fileId).status());
    }

    @Test
    public void otherUserCannotUploadListPreviewOrDelete() throws Exception {
        String fileId = files.list(ownedSessionId).get(0).fileId();
        bind("user-intruder", UserRole.USER);

        assertForbidden(() -> files.upload(ownedSessionId, "x.txt", "text/plain", 1,
                new ByteArrayInputStream("x".getBytes())));
        assertForbidden(() -> files.list(ownedSessionId));
        assertForbidden(() -> files.metadata(ownedSessionId, fileId));
        assertForbidden(() -> files.download(ownedSessionId, fileId));
        assertForbidden(() -> files.preview(ownedSessionId, fileId));
        assertForbidden(() -> files.remove(ownedSessionId, fileId));
        assertForbidden(() -> sessions.requireAccess(ownedSessionId));
        // 失败路径不改变文件状态。
        bind("user-owner", UserRole.USER);
        Assert.assertEquals("READY", files.metadata(ownedSessionId, fileId).status());
    }

    @Test
    public void adminCannotAccessAnotherUsersSession() {
        bind("admin", UserRole.ADMIN);
        assertForbidden(() -> sessions.requireAccess(ownedSessionId));
        assertForbidden(() -> files.list(ownedSessionId));
    }

    @Test
    public void adminCanAccessLegacySessionWithoutOwner() {
        repository.createSession(new ConversationFileSession(
                "legacy-session", "0".repeat(64), Instant.now(), Instant.now().plusSeconds(60), null));
        bind("admin", UserRole.ADMIN);

        sessions.requireAccess("legacy-session");
        Assert.assertTrue(files.list("legacy-session").isEmpty());
    }

    @Test
    public void normalUserCannotAccessLegacySession() {
        repository.createSession(new ConversationFileSession(
                "legacy-session", "0".repeat(64), Instant.now(), Instant.now().plusSeconds(60), null));
        bind("user-owner", UserRole.USER);

        assertForbidden(() -> sessions.requireAccess("legacy-session"));
    }

    @Test
    public void unauthenticatedFileSessionIsRejected() {
        UserRequestContext.clear();
        try {
            sessions.create();
            Assert.fail("未登录不应签发文件会话");
        } catch (AuthenticationException expected) {
            Assert.assertEquals("UNAUTHENTICATED", expected.getCode());
        }
        try {
            sessions.requireAccess(ownedSessionId);
            Assert.fail("未登录不应访问文件会话");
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
            Assert.fail("预期会话文件访问被拒绝");
        } catch (ConversationFileAccessException expected) {
            Assert.assertEquals("FILE_SESSION_FORBIDDEN", expected.getCode());
        } catch (Exception unexpected) {
            throw new AssertionError("预期 ConversationFileAccessException", unexpected);
        }
    }

    private interface ThrowingRunnable {
        void run() throws Exception;
    }
}
