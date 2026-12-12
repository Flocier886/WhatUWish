package com.flocier.test.artifact;

import com.alibaba.fastjson.JSON;
import com.flocier.application.agent.artifact.ArtifactContentApplicationService;
import com.flocier.domain.agent.artifact.content.ArtifactAccessSubject;
import com.flocier.domain.agent.artifact.content.ArtifactContentAccessService;
import com.flocier.domain.agent.artifact.content.UserAwareArtifactAccessAuthorizer;
import com.flocier.domain.agent.artifact.version.ArtifactVersionHistory;
import com.flocier.domain.agent.artifact.view.ArtifactVersionListView;
import com.flocier.domain.agent.artifact.view.ArtifactViewV1;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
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
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.springframework.test.util.ReflectionTestUtils;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * T-20261212-145：版本列表、历史预览/下载、恢复与归属/归档（内存仓储 + 本地内容存储）。
 * 不连 MySQL、不启动 Spring 容器。
 */
public class ArtifactVersionServiceTest {

    private static final String H1 = "1111aaaa1111aaaa1111aaaa1111aaaa";
    private static final String H2 = "2222bbbb2222bbbb2222bbbb2222bbbb";
    private static final String H3 = "3333cccc3333cccc3333cccc3333cccc";
    private static final ArtifactAccessSubject OWNER = ArtifactAccessSubject.authenticated("user-a", UserRole.USER);

    @Rule
    public TemporaryFolder temporary = new TemporaryFolder();

    private final InMemoryRunLedgerRepository runs = new InMemoryRunLedgerRepository();
    private final InMemorySessionLedgerRepository sessions = new InMemorySessionLedgerRepository();
    private final InMemoryConversationFileRepository files = new InMemoryConversationFileRepository();
    private final InMemoryArtifactLedgerRepository artifacts =
            new InMemoryArtifactLedgerRepository(runs, sessions, files);
    private ArtifactContentAccessService service;

    @Before
    public void setUp() throws Exception {
        sessions.save(SessionLedgerEntity.builder().sessionId("s-a").userId("user-a").build());
        sessions.save(SessionLedgerEntity.builder().sessionId("s-b").userId("user-b").build());
        runs.save(RunLedgerEntity.builder().runId("run-a").sessionId("s-a").userId("user-a").build());
        runs.save(RunLedgerEntity.builder().runId("run-b").sessionId("s-b").userId("user-b").build());

        write("a/v1.md", "# v1");
        write("a/v2.md", "# v2");
        write("a/v3.md", "# v3");
        write("a/v4.md", "# v4");
        write("a/v5.md", "# v5");
        write("a/v6.md", "# v6");

        RoutingArtifactContentStore store = new RoutingArtifactContentStore(List.of(
                new LocalArtifactContentStoreBackend(temporary.getRoot().toString())));
        service = new ArtifactContentAccessService(artifacts, new UserAwareArtifactAccessAuthorizer(), store,
                runs, sessions, files);
        artifacts.save(versioned(H3, "a/v3.md", 4L, List.of(
                snapshot(H1, "a/v1.md", 4L, "2026-12-01T00:00:00Z"),
                snapshot(H2, "a/v2.md", 4L, "2026-12-02T00:00:00Z"))));
    }

    @After
    public void cleanup() {
        UserRequestContext.clear();
    }

    @Test
    public void listsThreeVersionsWithoutStorageKey() {
        ArtifactVersionListView list = service.versions("run-a", "a-versioned", OWNER);

        Assert.assertEquals("a-versioned", list.getArtifactId());
        Assert.assertEquals(3, list.getVersionCount());
        Assert.assertEquals("ver-cur-3333cccc3333", list.getCurrentVersionId());
        Assert.assertEquals(3, list.getVersions().size());
        Assert.assertEquals(Integer.valueOf(1), list.getVersions().get(0).getIndex());
        Assert.assertTrue(list.getVersions().get(2).isCurrent());

        String json = JSON.toJSONString(list);
        Assert.assertFalse(json.contains("storageKey"));
        Assert.assertFalse(json.contains("a/v1.md"));
        Assert.assertFalse(json.contains("a/v2.md"));
        Assert.assertFalse(json.contains("a/v3.md"));
    }

    @Test
    public void previewsAndDownloadsHistoricalContent() throws Exception {
        ArtifactContentAccessService.ArtifactPreview preview =
                service.previewVersion("run-a", "a-versioned", "ver-1-1111aaaa1111", OWNER);
        Assert.assertEquals("markdown", preview.getDescriptor().getKind());
        Assert.assertEquals("# v1", preview.getText());

        ArtifactContentAccessService.ArtifactDownload download =
                service.downloadVersion("run-a", "a-versioned", "ver-2-2222bbbb2222", OWNER);
        String content = new String(download.getStream().readAllBytes(), StandardCharsets.UTF_8);
        Assert.assertEquals("# v2", content);
        Assert.assertEquals("report.md", download.getFileName());
        Assert.assertEquals("text/markdown", download.getMimeType());
    }

    @Test
    public void restoreSwitchesContentAndAppendsPreviousCurrentToHistory() {
        ArtifactLedgerEntity restored = service.restoreVersion("run-a", "a-versioned",
                "ver-1-1111aaaa1111", OWNER);

        Assert.assertEquals(H1, restored.getFileHash());
        Assert.assertEquals("a/v1.md", restored.getStorageKey());
        Assert.assertEquals("a/v1.md", restored.getStorageRef());
        Assert.assertEquals(Long.valueOf(4L), restored.getFileSize());
        List<Map<String, Object>> snapshots = ArtifactVersionHistory.snapshotsOf(restored.getExt());
        Assert.assertEquals("v1/v2 保留 + 原当前 v3 追加", 3, snapshots.size());
        Assert.assertEquals(H1, snapshots.get(0).get("fileHash"));
        Assert.assertEquals(H3, snapshots.get(2).get("fileHash"));

        ArtifactVersionListView list = service.versions("run-a", "a-versioned", OWNER);
        Assert.assertEquals(4, list.getVersionCount());
        Assert.assertEquals("ver-cur-1111aaaa1111", list.getCurrentVersionId());
        Assert.assertTrue(list.getVersions().get(3).isCurrent());
    }

    @Test
    public void applicationRestoreReturnsUpdatedSafeView() {
        UserRequestContext.bind(new AuthenticatedUser("user-a", "auth-a", UserRole.USER));
        ArtifactContentApplicationService application = new ArtifactContentApplicationService(service);

        ArtifactViewV1 view = application.restoreVersion("run-a", "a-versioned", "ver-1-1111aaaa1111");

        Assert.assertEquals("a-versioned", view.getArtifactId());
        Assert.assertEquals(Integer.valueOf(4), view.getVersionCount());
        Assert.assertEquals("ver-cur-1111aaaa1111", view.getCurrentVersionId());
        Assert.assertEquals(4, view.getVersions().size());
        Assert.assertTrue(view.getVersions().get(3).isCurrent());
        Assert.assertEquals("AVAILABLE", view.getAccess().getState());
        String json = JSON.toJSONString(view);
        Assert.assertFalse(json.contains("storageKey"));
        Assert.assertFalse(json.contains("a/v1.md"));
    }

    @Test
    public void repeatedRestoreIsIdempotentAndDoesNotGrowHistory() {
        ArtifactLedgerEntity first = service.restoreVersion("run-a", "a-versioned",
                "ver-1-1111aaaa1111", OWNER);
        Instant firstUpdatedAt = first.getUpdatedAt();
        int historySize = ArtifactVersionHistory.snapshotsOf(first.getExt()).size();

        ArtifactLedgerEntity second = service.restoreVersion("run-a", "a-versioned",
                "ver-1-1111aaaa1111", OWNER);

        Assert.assertEquals(H1, second.getFileHash());
        Assert.assertEquals(firstUpdatedAt, second.getUpdatedAt());
        Assert.assertEquals(historySize, ArtifactVersionHistory.snapshotsOf(second.getExt()).size());
    }

    @Test
    public void restoreHistoryIsCappedAtFive() {
        // 覆盖初始夹具：当前版本 + 5 条历史，恢复后仍保持 5 条。
        ArtifactLedgerEntity base = versioned(H3, "a/v3.md", 4L, List.of(
                snapshot(H1, "a/v1.md", 4L, "2026-12-01T00:00:00Z"),
                snapshot(H2, "a/v2.md", 4L, "2026-12-02T00:00:00Z"),
                snapshot("4444dddd4444", "a/v4.md", 4L, "2026-12-04T00:00:00Z"),
                snapshot("5555eeee5555", "a/v5.md", 4L, "2026-12-05T00:00:00Z"),
                snapshot("6666ffff6666", "a/v6.md", 4L, "2026-12-06T00:00:00Z")));
        ArtifactLedgerEntity current = artifacts.findByArtifactId("a-versioned").orElseThrow();
        Assert.assertTrue(artifacts.updateArtifact(base, current.getFileHash()));

        ArtifactLedgerEntity restored = service.restoreVersion("run-a", "a-versioned",
                "ver-1-1111aaaa1111", OWNER);

        Assert.assertEquals(H1, restored.getFileHash());
        Assert.assertEquals(5, ArtifactVersionHistory.snapshotsOf(restored.getExt()).size());
        // 最旧的两条被淘汰；原当前 v3 追加在尾部。
        Assert.assertEquals(H2, ArtifactVersionHistory.snapshotsOf(restored.getExt()).get(0).get("fileHash"));
        Assert.assertEquals(H3, ArtifactVersionHistory.snapshotsOf(restored.getExt()).get(4).get("fileHash"));
    }

    @Test
    public void unknownAndStaleVersionIdsAreRejectedWithStableCodes() {
        ArtifactContentAccessException unknown = Assert.assertThrows(ArtifactContentAccessException.class,
                () -> service.previewVersion("run-a", "a-versioned", "ver-99-1111aaaa1111", OWNER));
        Assert.assertEquals(ArtifactAccessState.NOT_FOUND, unknown.getState());
        Assert.assertEquals("VERSION_NOT_FOUND", unknown.getCode());

        ArtifactContentAccessException stale = Assert.assertThrows(ArtifactContentAccessException.class,
                () -> service.downloadVersion("run-a", "a-versioned", "ver-1-2222bbbb2222", OWNER));
        Assert.assertEquals(ArtifactAccessState.UNAVAILABLE, stale.getState());
        Assert.assertEquals("VERSION_STALE", stale.getCode());

        ArtifactContentAccessException restoreStale = Assert.assertThrows(ArtifactContentAccessException.class,
                () -> service.restoreVersion("run-a", "a-versioned", "ver-cur-2222bbbb2222", OWNER));
        Assert.assertEquals("VERSION_STALE", restoreStale.getCode());
    }

    @Test
    public void crossUserIsForbiddenAndDeletedSessionIsNotFound() {
        ArtifactContentAccessException denied = Assert.assertThrows(ArtifactContentAccessException.class,
                () -> service.versions("run-a", "a-versioned",
                        ArtifactAccessSubject.authenticated("user-b", UserRole.USER)));
        Assert.assertEquals(ArtifactAccessState.FORBIDDEN, denied.getState());

        sessions.findBySessionId("s-a").orElseThrow().setDeletedAt(Instant.now());
        ReflectionTestUtils.setField(service, "sessionLifecycleEnabled", true);

        ArtifactContentAccessException hidden = Assert.assertThrows(ArtifactContentAccessException.class,
                () -> service.restoreVersion("run-a", "a-versioned", "ver-1-1111aaaa1111", OWNER));
        Assert.assertEquals(ArtifactAccessState.NOT_FOUND, hidden.getState());
    }

    private ArtifactLedgerEntity versioned(String hash, String storageKey, Long size,
                                           List<Map<String, Object>> snapshots) {
        Map<String, Object> ext = new LinkedHashMap<>();
        ext.put(ArtifactVersionHistory.SUPERSEDED_VERSIONS_KEY, snapshots);
        return ArtifactLedgerEntity.builder()
                .artifactId("a-versioned").runId("run-a").sessionId("s-a")
                .artifactName("报告.md").fileName("report.md").artifactType("report")
                .artifactRole("output").visibility("visible").sourceName("code_execution")
                .storageType("local_artifact_storage").storageKey(storageKey).storageRef(storageKey)
                .mimeType("text/markdown").fileHash(hash).fileSize(size).size(size)
                .deleted(0).createdAt(Instant.parse("2026-12-01T00:00:00Z"))
                .updatedAt(Instant.parse("2026-12-03T00:00:00Z"))
                .ext(ext)
                .build();
    }

    private Map<String, Object> snapshot(String hash, String key, Long size, String updatedAt) {
        Map<String, Object> snapshot = new LinkedHashMap<>();
        snapshot.put("fileHash", hash);
        snapshot.put("storageKey", key);
        snapshot.put("fileSize", size);
        // 生产 toolCallId 是模型调用 ID，不是路径；测试夹具也不能把它伪装成 storage 路径。
        snapshot.put("toolCallId", "call-tool");
        snapshot.put("updatedAt", updatedAt);
        return snapshot;
    }

    private void write(String key, String content) throws Exception {
        Path target = temporary.getRoot().toPath().resolve(key);
        Files.createDirectories(target.getParent());
        Files.write(target, content.getBytes(StandardCharsets.UTF_8));
    }
}
