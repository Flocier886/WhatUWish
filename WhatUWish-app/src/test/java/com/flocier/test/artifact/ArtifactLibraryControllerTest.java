package com.flocier.test.artifact;

import com.flocier.application.agent.artifact.ArtifactContentApplicationService;
import com.flocier.application.agent.artifact.library.ArtifactLibraryService;
import com.flocier.application.agent.file.ConversationFileLibraryService;
import com.flocier.domain.agent.artifact.content.ArtifactContentAccessService;
import com.flocier.domain.agent.artifact.content.UserAwareArtifactAccessAuthorizer;
import com.flocier.domain.agent.file.ConversationFileRecord;
import com.flocier.domain.agent.file.ConversationFileSession;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryConversationFileRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.artifact.adapter.LocalArtifactContentStoreBackend;
import com.flocier.infrastructure.artifact.service.RoutingArtifactContentStore;
import com.flocier.trigger.http.ApiExceptionHandler;
import com.flocier.trigger.http.ArtifactContentController;
import com.flocier.trigger.http.ArtifactLibraryController;
import com.flocier.trigger.http.ConversationFileLibraryController;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * HTTP 集成：controller → service → 内存仓储/本地存储。
 * 覆盖 400/403/404/204、软删除后内容 404、跨用户隔离与存储字段不泄露。
 */
public class ArtifactLibraryControllerTest {

    @Rule
    public TemporaryFolder temporary = new TemporaryFolder();

    private final InMemoryRunLedgerRepository runs = new InMemoryRunLedgerRepository();
    private final InMemorySessionLedgerRepository sessions = new InMemorySessionLedgerRepository();
    private final InMemoryConversationFileRepository files = new InMemoryConversationFileRepository();
    private final InMemoryArtifactLedgerRepository artifacts =
            new InMemoryArtifactLedgerRepository(runs, sessions, files);
    private MockMvc mockMvc;

    private final Instant t1 = Instant.parse("2026-12-01T00:00:00Z");

    @Before
    public void setUp() throws Exception {
        RoutingArtifactContentStore store = new RoutingArtifactContentStore(List.of(
                new LocalArtifactContentStoreBackend(temporary.getRoot().toString())));
        ArtifactLibraryService artifactLibrary = new ArtifactLibraryService(artifacts, artifacts, runs, sessions,
                files, store, false);
        ConversationFileLibraryService fileLibrary = new ConversationFileLibraryService(files, files,
                1000, 50, false);
        ArtifactContentApplicationService content = new ArtifactContentApplicationService(
                new ArtifactContentAccessService(artifacts, new UserAwareArtifactAccessAuthorizer(), store,
                        runs, sessions, files));

        mockMvc = MockMvcBuilders.standaloneSetup(
                        new ArtifactLibraryController(artifactLibrary),
                        new ConversationFileLibraryController(fileLibrary),
                        new ArtifactContentController(content))
                .setControllerAdvice(new ApiExceptionHandler())
                .addFilters(new TestUserFilter())
                .build();

        sessions.save(SessionLedgerEntity.builder().sessionId("s-a").userId("user-a").build());
        sessions.save(SessionLedgerEntity.builder().sessionId("s-b").userId("user-b").build());
        runs.save(RunLedgerEntity.builder().runId("run-a").sessionId("s-a").userId("user-a").build());
        runs.save(RunLedgerEntity.builder().runId("run-b").sessionId("s-b").userId("user-b").build());
        write("a/report.md");
        write("b/report.md");
        artifacts.save(artifact("run-a", "s-a", "a-one", "报告.md", "a/report.md"));
        artifacts.save(artifact("run-b", "s-b", "b-one", "他人的.md", "b/report.md"));

        files.createSession(new ConversationFileSession("s-a", "0".repeat(64), t1, t1.plusSeconds(86400), "user-a"));
        files.createSession(new ConversationFileSession("s-b", "0".repeat(64), t1, t1.plusSeconds(86400), "user-b"));
        files.save(file("f-a", "s-a"));
        files.save(file("f-b", "s-b"));
    }

    @After
    public void cleanup() {
        UserRequestContext.clear();
    }

    @Test
    public void listAndDetailReturnSafeArtifactView() throws Exception {
        mockMvc.perform(get("/api/v1/artifacts").header("X-Test-User", "user-a"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"))
                .andExpect(jsonPath("$.data.items.length()").value(1))
                .andExpect(jsonPath("$.data.items[0].artifactId").value("a-one"))
                .andExpect(jsonPath("$.data.items[0].runId").value("run-a"))
                .andExpect(jsonPath("$.data.items[0].sessionId").value("s-a"))
                .andExpect(jsonPath("$.data.nextCursor").value(org.hamcrest.Matchers.nullValue()))
                .andExpect(content().string(not(containsString("storageKey"))))
                .andExpect(content().string(not(containsString("a/report.md"))));

        mockMvc.perform(get("/api/v1/artifacts/a-one").header("X-Test-User", "user-a"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.access.state").value("AVAILABLE"))
                .andExpect(jsonPath("$.data.capabilities.preview").value(true))
                .andExpect(content().string(not(containsString("storageRef"))));
    }

    @Test
    public void crossUserDetailDeleteAndSessionFilterAreHidden() throws Exception {
        mockMvc.perform(get("/api/v1/artifacts/a-one").header("X-Test-User", "user-b"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("ARTIFACT_NOT_FOUND"));

        mockMvc.perform(delete("/api/v1/artifacts/a-one").header("X-Test-User", "user-b"))
                .andExpect(status().isNotFound());

        mockMvc.perform(get("/api/v1/artifacts").header("X-Test-User", "user-a")
                        .param("sessionId", "s-b"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ARTIFACT_SESSION_FORBIDDEN"));

        mockMvc.perform(get("/api/v1/conversation-files").header("X-Test-User", "user-a")
                        .param("sessionId", "s-b"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FILE_SESSION_FORBIDDEN"));
    }

    @Test
    public void deleteIsIdempotentAndMakesDetailAndContentNotFound() throws Exception {
        mockMvc.perform(delete("/api/v1/artifacts/a-one").header("X-Test-User", "user-a"))
                .andExpect(status().isNoContent());
        mockMvc.perform(delete("/api/v1/artifacts/a-one").header("X-Test-User", "user-a"))
                .andExpect(status().isNoContent());

        mockMvc.perform(get("/api/v1/artifacts/a-one").header("X-Test-User", "user-a"))
                .andExpect(status().isNotFound());
        mockMvc.perform(get("/api/v1/artifacts/runs/run-a/a-one").header("X-Test-User", "user-a"))
                .andExpect(status().isNotFound());
        mockMvc.perform(get("/api/v1/artifacts").header("X-Test-User", "user-a"))
                .andExpect(jsonPath("$.data.items.length()").value(0));
    }

    @Test
    public void invalidCursorAndLimitUseExplicitErrorCodes() throws Exception {
        mockMvc.perform(get("/api/v1/artifacts").header("X-Test-User", "user-a")
                        .param("cursor", "broken"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_CURSOR"));

        mockMvc.perform(get("/api/v1/artifacts").header("X-Test-User", "user-a")
                        .param("limit", "999"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_LIMIT"));
    }

    @Test
    public void fileLibraryAndQuotaExposeOnlySafeMetadata() throws Exception {
        mockMvc.perform(get("/api/v1/conversation-files").header("X-Test-User", "user-a"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items.length()").value(1))
                .andExpect(jsonPath("$.data.items[0].fileId").value("f-a"))
                .andExpect(jsonPath("$.data.items[0].sessionId").value("s-a"))
                .andExpect(content().string(not(containsString("storageKey"))))
                .andExpect(content().string(not(containsString("s-a/f-a"))));

        mockMvc.perform(get("/api/v1/conversation-files/quota").header("X-Test-User", "user-a"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.usedFiles").value(1))
                .andExpect(jsonPath("$.data.usedBytes").value(128))
                .andExpect(jsonPath("$.data.maxFileBytes").value(1000))
                .andExpect(jsonPath("$.data.maxFilesPerSession").value(50));
    }

    private ArtifactLedgerEntity artifact(String runId, String sessionId, String artifactId, String name,
                                          String key) {
        return ArtifactLedgerEntity.builder()
                .artifactId(artifactId).runId(runId).sessionId(sessionId)
                .artifactName(name).fileName("report.md").artifactType("report").artifactRole("output")
                .visibility("visible").storageType("file_ref").storageKey(key).storageRef(key)
                .mimeType("text/markdown").deleted(0).createdAt(t1).updatedAt(t1).build();
    }

    private ConversationFileRecord file(String fileId, String sessionId) {
        return new ConversationFileRecord(fileId, sessionId, "文件.md", "text/markdown", 128,
                "hash-" + fileId, "file_ref", sessionId + "/" + fileId, "READY", t1, null);
    }

    private void write(String key) throws Exception {
        Path target = temporary.getRoot().toPath().resolve(key);
        Files.createDirectories(target.getParent());
        Files.write(target, "# report".getBytes(StandardCharsets.UTF_8));
    }

    private static final class TestUserFilter implements Filter {
        @Override
        public void doFilter(ServletRequest request, ServletResponse response, FilterChain chain)
                throws java.io.IOException, jakarta.servlet.ServletException {
            HttpServletRequest http = (HttpServletRequest) request;
            String userId = http.getHeader("X-Test-User");
            if (userId != null && !userId.isBlank()) {
                UserRequestContext.bind(new AuthenticatedUser(userId, "auth-" + userId,
                        UserRole.fromClaim(http.getHeader("X-Test-Role"))));
            }
            try {
                chain.doFilter(request, response);
            } finally {
                UserRequestContext.clear();
            }
        }
    }
}
