package evidence;

import com.flocier.application.agent.artifact.ArtifactContentApplicationService;
import com.flocier.application.agent.artifact.library.ArtifactBatchDownloadService;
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
import org.springframework.boot.CommandLineRunner;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;

/**
 * 仅用于 T-35 curl 证据的隔离 HTTP 服务：只加载产物库/文件库相关 Bean，
 * 不启动共享服务、不连接数据库/LLM/对象存储。身份用测试头注入，替代 JWT 过滤器。
 */
@SpringBootApplication
public class ArtifactLibraryEvidenceServer {

    public static void main(String[] args) {
        SpringApplication.run(ArtifactLibraryEvidenceServer.class, args);
    }

    @Configuration
    static class EvidenceConfig {

        private static final Instant T1 = Instant.parse("2026-12-01T00:00:00Z");
        private static final Instant T2 = Instant.parse("2026-12-02T00:00:00Z");

        @Bean
        InMemoryRunLedgerRepository runs() {
            return new InMemoryRunLedgerRepository();
        }

        @Bean
        InMemorySessionLedgerRepository sessions() {
            return new InMemorySessionLedgerRepository();
        }

        @Bean
        InMemoryConversationFileRepository files() {
            return new InMemoryConversationFileRepository();
        }

        @Bean
        InMemoryToolInvocationLedgerRepository toolInvocations() {
            return new InMemoryToolInvocationLedgerRepository();
        }

        @Bean
        InMemoryArtifactLedgerRepository artifacts(InMemoryRunLedgerRepository runs,
                                                   InMemorySessionLedgerRepository sessions,
                                                   InMemoryConversationFileRepository files) {
            return new InMemoryArtifactLedgerRepository(runs, sessions, files);
        }

        @Bean
        Path evidenceContentRoot() throws IOException {
            return Files.createTempDirectory("whatuwish-t35-evidence");
        }

        @Bean
        RoutingArtifactContentStore store(Path evidenceContentRoot) {
            return new RoutingArtifactContentStore(List.of(
                    new LocalArtifactContentStoreBackend(evidenceContentRoot.toString())));
        }

        @Bean
        ArtifactLibraryService artifactLibraryService(InMemoryArtifactLedgerRepository artifacts,
                                                      InMemoryRunLedgerRepository runs,
                                                      InMemorySessionLedgerRepository sessions,
                                                      InMemoryConversationFileRepository files,
                                                      InMemoryToolInvocationLedgerRepository toolInvocations,
                                                      RoutingArtifactContentStore store) {
            return new ArtifactLibraryService(artifacts, artifacts, runs, sessions, files, toolInvocations, store, false);
        }

        @Bean
        ArtifactBatchDownloadService batchDownloadService(ArtifactLibraryService libraryService,
                                                          RoutingArtifactContentStore store) {
            return new ArtifactBatchDownloadService(libraryService, store, 104857600, 524288000);
        }

        @Bean
        ConversationFileLibraryService fileLibraryService(InMemoryConversationFileRepository files) {
            return new ConversationFileLibraryService(files, files, 33554432, 50, false);
        }

        @Bean
        ArtifactContentApplicationService contentService(InMemoryArtifactLedgerRepository artifacts,
                                                         InMemoryRunLedgerRepository runs,
                                                         InMemorySessionLedgerRepository sessions,
                                                         InMemoryConversationFileRepository files,
                                                         RoutingArtifactContentStore store) {
            return new ArtifactContentApplicationService(new ArtifactContentAccessService(artifacts,
                    new UserAwareArtifactAccessAuthorizer(), store, runs, sessions, files));
        }

        @Bean
        ArtifactLibraryController artifactLibraryController(ArtifactLibraryService service,
                                                            ArtifactBatchDownloadService batchDownloadService) {
            return new ArtifactLibraryController(service, batchDownloadService);
        }

        @Bean
        ConversationFileLibraryController fileLibraryController(ConversationFileLibraryService service) {
            return new ConversationFileLibraryController(service);
        }

        @Bean
        ArtifactContentController artifactContentController(ArtifactContentApplicationService service) {
            return new ArtifactContentController(service);
        }

        @Bean
        ApiExceptionHandler apiExceptionHandler() {
            return new ApiExceptionHandler();
        }

        @Bean
        Filter evidenceUserFilter() {
            return new Filter() {
                @Override
                public void doFilter(ServletRequest request, ServletResponse response, FilterChain chain)
                        throws IOException, jakarta.servlet.ServletException {
                    HttpServletRequest http = (HttpServletRequest) request;
                    String userId = http.getHeader("X-Evidence-User");
                    if (userId != null && !userId.isBlank()) {
                        UserRequestContext.bind(new AuthenticatedUser(userId, "evidence",
                                UserRole.fromClaim(http.getHeader("X-Evidence-Role"))));
                    }
                    try {
                        chain.doFilter(request, response);
                    } finally {
                        UserRequestContext.clear();
                    }
                }
            };
        }

        @Bean
        CommandLineRunner seed(InMemoryArtifactLedgerRepository artifacts, InMemoryRunLedgerRepository runs,
                               InMemorySessionLedgerRepository sessions,
                               InMemoryConversationFileRepository files, Path evidenceContentRoot) {
            return args -> {
                sessions.save(SessionLedgerEntity.builder().sessionId("s-a").userId("evidence-a").build());
                sessions.save(SessionLedgerEntity.builder().sessionId("s-b").userId("evidence-b").build());
                runs.save(RunLedgerEntity.builder().runId("run-a").sessionId("s-a").userId("evidence-a").build());
                runs.save(RunLedgerEntity.builder().runId("run-b").sessionId("s-b").userId("evidence-b").build());

                write(evidenceContentRoot, "run-a/report.md");
                write(evidenceContentRoot, "run-a/table.csv");
                write(evidenceContentRoot, "run-a/notes.md");
                write(evidenceContentRoot, "run-b/secret.md");
                artifacts.save(artifact("run-a", "s-a", "a-report", "2026 年 AI Agent 报告.md", "report",
                        T2, "run-a/report.md", "包含 6 章与 23 条引用。"));
                artifacts.save(artifact("run-a", "s-a", "a-table", "折扣 50% 明细.csv", "table",
                        T1, "run-a/table.csv", "百分号关键词"));
                artifacts.save(artifact("run-a", "s-a", "a-third", "会议纪要.md", "report",
                        Instant.parse("2026-11-30T00:00:00Z"), "run-a/notes.md", "更早的产物"));
                artifacts.save(artifact("run-b", "s-b", "b-secret", "他人的产物.md", "report",
                        T2, "run-b/secret.md", "不可见"));

                files.createSession(new ConversationFileSession("fs-a", "0".repeat(64), T1, T1.plusSeconds(86400),
                        "evidence-a"));
                files.createSession(new ConversationFileSession("fs-b", "0".repeat(64), T1, T1.plusSeconds(86400),
                        "evidence-b"));
                files.save(new ConversationFileRecord("file-a1", "fs-a", "需求说明.md", "text/markdown", 2048,
                        "hash-a1", "file_ref", "fs-a/file-a1", "READY", T1, null));
                files.save(new ConversationFileRecord("file-a2", "fs-a", "附件.pdf", "application/pdf", 4096,
                        "hash-a2", "file_ref", "fs-a/file-a2", "READY", T2, null));
                files.save(new ConversationFileRecord("file-b1", "fs-b", "他人的文件.txt", "text/plain", 512,
                        "hash-b1", "file_ref", "fs-b/file-b1", "READY", T1, null));
            };
        }

        private static void write(Path root, String key) throws IOException {
            Path target = root.resolve(key);
            Files.createDirectories(target.getParent());
            Files.write(target, ("# evidence " + key).getBytes(StandardCharsets.UTF_8));
        }

        private static ArtifactLedgerEntity artifact(String runId, String sessionId, String artifactId,
                                                     String name, String type, Instant createdAt, String key,
                                                     String summary) {
            return ArtifactLedgerEntity.builder()
                    .artifactId(artifactId).runId(runId).sessionId(sessionId)
                    .artifactName(name).fileName(key.substring(key.lastIndexOf('/') + 1))
                    .artifactType(type).artifactRole("output").visibility("visible")
                    .storageType("local_artifact_storage").storageKey(key).storageRef(key)
                    .mimeType("report".equals(type) ? "text/markdown" : "text/csv")
                    .contentSummary(summary).deleted(0).createdAt(createdAt).updatedAt(createdAt)
                    .build();
        }
    }
}
