package com.flocier.test.artifact;

import com.alibaba.fastjson.JSON;
import com.flocier.application.agent.artifact.ArtifactContentApplicationService;
import com.flocier.application.agent.artifact.library.ArtifactBatchDownloadService;
import com.flocier.application.agent.artifact.library.ArtifactBatchLimitException;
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
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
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
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import static org.hamcrest.Matchers.allOf;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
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
    private final InMemoryToolInvocationLedgerRepository toolInvocations =
            new InMemoryToolInvocationLedgerRepository();
    private final InMemoryArtifactLedgerRepository artifacts =
            new InMemoryArtifactLedgerRepository(runs, sessions, files);
    private MockMvc mockMvc;

    private final Instant t1 = Instant.parse("2026-12-01T00:00:00Z");

    @Before
    public void setUp() throws Exception {
        RoutingArtifactContentStore store = new RoutingArtifactContentStore(List.of(
                new LocalArtifactContentStoreBackend(temporary.getRoot().toString())));
        ArtifactLibraryService artifactLibrary = new ArtifactLibraryService(artifacts, artifacts, runs, sessions,
                files, toolInvocations, store, false);
        ArtifactBatchDownloadService batchDownload = new ArtifactBatchDownloadService(artifactLibrary, store,
                104857600, 524288000);
        ConversationFileLibraryService fileLibrary = new ConversationFileLibraryService(files, files,
                1000, 50, false);
        ArtifactContentApplicationService content = new ArtifactContentApplicationService(
                new ArtifactContentAccessService(artifacts, new UserAwareArtifactAccessAuthorizer(), store,
                        runs, sessions, files));

        mockMvc = MockMvcBuilders.standaloneSetup(
                        new ArtifactLibraryController(artifactLibrary, batchDownload),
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
    public void createdAfterFiltersInclusivelyAndRejectsInvalidValue() throws Exception {
        write("a/new.md");
        ArtifactLedgerEntity newer = artifact("run-a", "s-a", "a-new", "新报告.md", "a/new.md");
        newer.setCreatedAt(t1.plusSeconds(3600));
        newer.setUpdatedAt(t1.plusSeconds(3600));
        artifacts.save(newer);

        mockMvc.perform(get("/api/v1/artifacts").header("X-Test-User", "user-a")
                        .param("createdAfter", "2026-12-01T00:30:00Z"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items.length()").value(1))
                .andExpect(jsonPath("$.data.items[0].artifactId").value("a-new"));

        mockMvc.perform(get("/api/v1/artifacts").header("X-Test-User", "user-a")
                        .param("createdAfter", "2026-12-01"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items.length()").value(2));

        mockMvc.perform(get("/api/v1/artifacts").header("X-Test-User", "user-a")
                        .param("createdAfter", "not-a-date"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_CREATED_AFTER"));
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

    @Test
    public void batchDeleteReturnsPartialSuccessWithoutLeakingCrossUserExistence() throws Exception {
        mockMvc.perform(post("/api/v1/artifacts/batch-delete")
                        .header("X-Test-User", "user-a")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"artifactIds\":[\"a-one\",\"b-one\",\"missing\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"))
                .andExpect(jsonPath("$.data.requested").value(3))
                .andExpect(jsonPath("$.data.deleted").value(1))
                .andExpect(jsonPath("$.data.notFound").value(2))
                .andExpect(jsonPath("$.data.items[0].artifactId").value("a-one"))
                .andExpect(jsonPath("$.data.items[0].status").value("DELETED"))
                .andExpect(jsonPath("$.data.items[1].status").value("NOT_FOUND"))
                .andExpect(jsonPath("$.data.items[2].status").value("NOT_FOUND"))
                .andExpect(content().string(not(containsString("a/report.md"))));

        mockMvc.perform(get("/api/v1/artifacts").header("X-Test-User", "user-a"))
                .andExpect(jsonPath("$.data.items.length()").value(0));
    }

    @Test
    public void batchDeleteRejectsEmptyAndOversizedRequests() throws Exception {
        mockMvc.perform(post("/api/v1/artifacts/batch-delete")
                        .header("X-Test-User", "user-a")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"artifactIds\":[]}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_BATCH_ARTIFACTS"));

        List<String> tooMany = new ArrayList<>();
        for (int index = 0; index < 51; index++) {
            tooMany.add("artifact-" + index);
        }
        mockMvc.perform(post("/api/v1/artifacts/batch-delete")
                        .header("X-Test-User", "user-a")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(JSON.toJSONString(Map.of("artifactIds", tooMany))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("BATCH_LIMIT_EXCEEDED"));
    }

    @Test
    public void batchDownloadStreamsZipWithSafeHeadersAndEntryBytes() throws Exception {
        MvcResult started = mockMvc.perform(post("/api/v1/artifacts/batch-download")
                        .header("X-Test-User", "user-a")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"artifactIds\":[\"a-one\"]}"))
                .andExpect(request().asyncStarted())
                .andReturn();

        MvcResult completed = mockMvc.perform(asyncDispatch(started))
                .andExpect(status().isOk())
                .andExpect(content().contentType("application/zip"))
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, allOf(
                        containsString("attachment"), containsString("artifacts.zip"))))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(content().string(not(containsString("a/report.md"))))
                .andReturn();

        byte[] bytes = completed.getResponse().getContentAsByteArray();
        assertEquals(String.valueOf(bytes.length), completed.getResponse().getHeader(HttpHeaders.CONTENT_LENGTH));
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(bytes), StandardCharsets.UTF_8)) {
            ZipEntry entry = zip.getNextEntry();
            assertNotNull(entry);
            assertEquals("report.md", entry.getName());
            assertEquals("# report", new String(zip.readAllBytes(), StandardCharsets.UTF_8));
            assertNull(zip.getNextEntry());
        }
    }

    @Test
    public void batchDownloadRejectsWholeRequestOnNotFoundCrossUserOrUnavailableContent() throws Exception {
        artifacts.save(artifact("run-a", "s-a", "a-gone", "缺失.md", "a/missing.md"));

        mockMvc.perform(post("/api/v1/artifacts/batch-download")
                        .header("X-Test-User", "user-a")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"artifactIds\":[\"a-one\",\"b-one\"]}"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("ARTIFACT_NOT_FOUND"));

        mockMvc.perform(post("/api/v1/artifacts/batch-download")
                        .header("X-Test-User", "user-a")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"artifactIds\":[\"a-one\",\"a-gone\"]}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("ARTIFACT_UNAVAILABLE"))
                .andExpect(jsonPath("$.error.code").value("CONFLICT"));

        mockMvc.perform(post("/api/v1/artifacts/batch-download")
                        .header("X-Test-User", "user-a")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"artifactIds\":[]}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_BATCH_ARTIFACTS"));
    }

    @Test
    public void batchDownloadLimitMapsTo413WithStableCode() throws Exception {
        ArtifactBatchDownloadService limited = mock(ArtifactBatchDownloadService.class);
        when(limited.archive(List.of("a-one"))).thenThrow(new ArtifactBatchLimitException(
                ArtifactBatchDownloadService.CODE_TOTAL_TOO_LARGE, "产物批量下载总量超过大小限制"));
        MockMvc limitedMvc = MockMvcBuilders.standaloneSetup(
                        new ArtifactLibraryController(mock(ArtifactLibraryService.class), limited))
                .setControllerAdvice(new ApiExceptionHandler())
                .addFilters(new TestUserFilter())
                .build();

        limitedMvc.perform(post("/api/v1/artifacts/batch-download")
                        .header("X-Test-User", "user-a")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"artifactIds\":[\"a-one\"]}"))
                .andExpect(status().isPayloadTooLarge())
                .andExpect(jsonPath("$.code").value(ArtifactBatchDownloadService.CODE_TOTAL_TOO_LARGE))
                .andExpect(jsonPath("$.error.code").value("FILE_TOO_LARGE"));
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
