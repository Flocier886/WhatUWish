package com.flocier.test.artifact;

import com.alibaba.fastjson.JSON;
import com.flocier.application.agent.file.ConversationFileLibraryPage;
import com.flocier.application.agent.file.ConversationFileLibraryService;
import com.flocier.application.agent.file.ConversationFileQuota;
import com.flocier.domain.agent.file.ConversationFileRecord;
import com.flocier.domain.agent.file.ConversationFileSession;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryConversationFileRepository;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.exception.AuthorizationException;
import com.flocier.types.exception.BadRequestException;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

import java.time.Instant;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

/**
 * 跨会话文件库：归属聚合、移除过滤、键集游标、会话筛选与配额。
 */
public class ConversationFileLibraryServiceTest {

    private final InMemoryConversationFileRepository repository = new InMemoryConversationFileRepository();
    private ConversationFileLibraryService service;

    private final Instant t1 = Instant.parse("2026-12-01T00:00:00Z");
    private final Instant t2 = Instant.parse("2026-12-02T00:00:00Z");

    @Before
    public void setUp() {
        service = new ConversationFileLibraryService(repository, repository, 1000, 50, false);
        repository.createSession(session("s-a", "user-a"));
        repository.createSession(session("s-b", "user-b"));
        repository.createSession(session("s-legacy", null));

        repository.save(file("f-one", "s-a", "周报.md", 100, "READY", t1, null));
        repository.save(file("f-two", "s-a", "报告.md", 200, "READY", t2, null));
        repository.save(file("f-removed", "s-a", "已移除.md", 300, "REMOVED", t2, t2));
        repository.save(file("f-other", "s-b", "他人的.md", 400, "READY", t2, null));
        repository.save(file("f-legacy", "s-legacy", "历史.md", 500, "READY", t1, null));
    }

    @After
    public void cleanup() {
        UserRequestContext.clear();
    }

    @Test
    public void listAggregatesAcrossSessionsAndExcludesRemovedFiles() {
        bind("user-a", UserRole.USER);

        ConversationFileLibraryPage page = service.list(null, null, null, null);

        assertEquals(2, page.items().size());
        assertEquals("f-two", page.items().get(0).fileId());
        assertEquals("f-one", page.items().get(1).fileId());
        assertNull(page.nextCursor());
        String json = JSON.toJSONString(page);
        assertFalse(json.contains("storageKey"));
        assertFalse(json.contains("s-a/f-two"));
    }

    @Test
    public void cursorPagesWithoutDuplicatesAndMatchesKeyword() {
        bind("user-a", UserRole.USER);

        ConversationFileLibraryPage first = service.list(null, "1", null, null);
        assertEquals("f-two", first.items().get(0).fileId());
        assertNotNull(first.nextCursor());

        ConversationFileLibraryPage second = service.list(first.nextCursor(), "1", null, null);
        assertEquals("f-one", second.items().get(0).fileId());
        assertNull(second.nextCursor());

        assertEquals(1, service.list(null, null, null, "周报").items().size());
        assertTrue(service.list(null, null, null, "%").items().isEmpty());
    }

    @Test
    public void quotaMatchesActiveFilesAndConfiguredLimits() {
        bind("user-a", UserRole.USER);

        ConversationFileQuota quota = service.quota();

        assertEquals(2, quota.usedFiles());
        assertEquals(300, quota.usedBytes());
        assertEquals(1000, quota.maxFileBytes());
        assertEquals(50, quota.maxFilesPerSession());
    }

    @Test
    public void otherUsersFilesAndSessionFiltersAreHidden() {
        bind("user-b", UserRole.USER);
        assertEquals(1, service.list(null, null, null, null).items().size());
        assertEquals("f-other", service.list(null, null, null, null).items().get(0).fileId());

        bind("user-a", UserRole.USER);
        AuthorizationException denied = assertThrows(AuthorizationException.class,
                () -> service.list(null, null, "s-b", null));
        assertEquals("FILE_SESSION_FORBIDDEN", denied.getCode());
        assertEquals(2, service.list(null, null, "s-a", null).items().size());
    }

    @Test
    public void legacyEmptyOwnerIsVisibleOnlyToAdmin() {
        bind("user-a", UserRole.USER);
        assertTrue(service.list(null, null, null, "历史").items().isEmpty());

        bind("admin", UserRole.ADMIN);
        assertEquals(1, service.list(null, null, null, "历史").items().size());
        assertEquals(1, service.quota().usedFiles());
    }

    @Test
    public void invalidCursorAndLimitAreRejected() {
        bind("user-a", UserRole.USER);

        BadRequestException cursor = assertThrows(BadRequestException.class,
                () -> service.list("bad", null, null, null));
        assertEquals("INVALID_CURSOR", cursor.getCode());
        BadRequestException limit = assertThrows(BadRequestException.class,
                () -> service.list(null, "abc", null, null));
        assertEquals("INVALID_LIMIT", limit.getCode());
    }

    private ConversationFileSession session(String sessionId, String userId) {
        return new ConversationFileSession(sessionId, "0".repeat(64), t1, t1.plusSeconds(86400), userId);
    }

    private ConversationFileRecord file(String fileId, String sessionId, String name, long size, String status,
                                        Instant createdAt, Instant removedAt) {
        return new ConversationFileRecord(fileId, sessionId, name, "text/markdown", size,
                "hash-" + fileId, "file_ref", sessionId + "/" + fileId, status, createdAt, removedAt);
    }

    private void bind(String userId, UserRole role) {
        UserRequestContext.bind(new AuthenticatedUser(userId, "auth-" + userId, role));
    }
}
