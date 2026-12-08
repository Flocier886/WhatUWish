package com.flocier.domain.agent.runtime.artifact;

import com.flocier.domain.agent.artifact.ArtifactAlias;
import com.flocier.domain.agent.runtime.artifact.read.ArtifactReadAccessException;
import com.flocier.domain.agent.runtime.artifact.read.ArtifactReadAccessResolver;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.builtin.ArtifactReadTool;
import com.flocier.domain.agent.runtime.agent.tool.python.PythonToolClient;
import com.flocier.domain.agent.runtime.agent.tool.python.PythonToolResponseEntity;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Assert;
import org.junit.Test;
import org.mockito.Mockito;

/** Agent 文本产物读取以 alias 面向模型；完整 ID 仅内部兼容，locator 只出现在 Java 私有请求中。 */
public class ArtifactReadToolBoundaryTest {

    @Test
    public void shouldResolveOnlyCurrentRunVisibleTextArtifact() {
        InMemoryArtifactLedgerRepository repository = new InMemoryArtifactLedgerRepository();
        repository.save(artifact("artifact-1", "run-1", "session-1", "text/markdown", "report.md", 128L));
        ArtifactReadAccessResolver resolver = new ArtifactReadAccessResolver(repository);

        ArtifactLedgerEntity resolved = resolver.resolve(context(), "artifact-1");
        Assert.assertEquals("artifact-1", resolver.resolve(context(), ArtifactAlias.of("artifact-1")).getArtifactId());

        Assert.assertEquals("s3_object_storage", resolved.getStorageType());
        Assert.assertEquals("v1/artifacts/artifact-1/content", resolved.getStorageKey());

        ArtifactLedgerEntity localArtifact = artifact("artifact-local", "run-1", "session-1", "text/plain", "local.txt", 32L);
        localArtifact.setStorageType("local_artifact_storage");
        localArtifact.setStorageKey("v1/artifacts/artifact-local/content");
        repository.save(localArtifact);
        Assert.assertEquals("local_artifact_storage", resolver.resolve(context(), "artifact-local").getStorageType());

        ArtifactLedgerEntity deleted = artifact("artifact-deleted", "run-1", "session-1", "text/plain", "deleted.txt", 16L);
        deleted.setDeleted(1);
        repository.save(deleted);
        assertAccessFailure(resolver, "artifact-deleted", "artifact_read_forbidden");

        repository.save(artifact("artifact-image", "run-1", "session-1", "image/png", "poster.png", 16L));
        assertAccessFailure(resolver, "artifact-image", "artifact_read_unsupported");

        repository.save(artifact("artifact-prior-run", "run-0", "session-1", "text/plain", "prior.txt", 16L));
        Assert.assertEquals("artifact-prior-run", resolver.resolve(context(), "artifact-prior-run").getArtifactId());

        repository.save(artifact("artifact-other-session", "run-2", "session-2", "text/plain", "other.txt", 16L));
        assertAccessFailure(resolver, "artifact-other-session", "artifact_read_forbidden");

        ArtifactLedgerEntity webSource = artifact("web-source", "run-0", "session-1", "text/plain", "web-page.txt", 32L);
        webSource.setArtifactRole("source");
        webSource.setArtifactType("web_page");
        webSource.setSourceType("web_fetch");
        webSource.setSourceName("web_fetch");
        repository.save(webSource);
        Assert.assertEquals("web-source", resolver.resolve(context(), "web-source").getArtifactId());
        webSource.setDeleted(1);
        repository.save(webSource);
        assertAccessFailure(resolver, "web-source", "artifact_read_forbidden");
        webSource.setDeleted(0);
        webSource.setSourceName("another_tool");
        repository.save(webSource);
        assertAccessFailure(resolver, "web-source", "artifact_read_forbidden");
    }

    @Test
    public void shouldRejectAmbiguousAliasWithoutGuessing() {
        InMemoryArtifactLedgerRepository repository = Mockito.mock(InMemoryArtifactLedgerRepository.class);
        ArtifactLedgerEntity duplicate = artifact("dup-id", "run-1", "session-1", "text/plain", "dup.txt", 16L);
        Mockito.when(repository.findByRunId("run-1")).thenReturn(java.util.List.of(duplicate, duplicate));
        ArtifactReadAccessResolver resolver = new ArtifactReadAccessResolver(repository);
        try {
            resolver.resolveAliasReference(context(), ArtifactAlias.of("dup-id"));
            Assert.fail("不唯一别名不得猜测");
        } catch (ArtifactReadAccessException exception) {
            Assert.assertEquals("artifact_read_invalid_argument", exception.getErrorCode());
            Assert.assertFalse(exception.getMessage().contains("dup-id"));
        }
    }

    @Test
    public void shouldInjectLocatorPrivatelyAndProjectOnlyPublicResultFields() {
        InMemoryArtifactLedgerRepository repository = new InMemoryArtifactLedgerRepository();
        repository.save(artifact("artifact-1", "run-1", "session-1", "text/plain", "source.txt", 128L));
        AtomicReference<ToolInvokeRequest> privateRequest = new AtomicReference<>();
        ArtifactReadTool tool = tool(repository, privateRequest);

        Object value = tool.execute(ToolInvokeRequest.builder()
                .toolName("artifact_read")
                .arguments(Map.of("artifactId", ArtifactAlias.of("artifact-1"), "offset", 10, "limit", 20))
                .build(), context());

        ToolResultPayload result = (ToolResultPayload) value;
        Assert.assertTrue(result.isSuccess());
        Assert.assertEquals("artifact-1", privateRequest.get().getArguments().get("artifactId"));
        Assert.assertEquals("s3_object_storage", privateRequest.get().getArguments().get("storageType"));
        Assert.assertEquals("v1/artifacts/artifact-1/content", privateRequest.get().getArguments().get("storageKey"));
        Assert.assertEquals(10, privateRequest.get().getArguments().get("offset"));
        Assert.assertFalse(result.getStructuredOutput().toString().contains("storageKey"));
        Assert.assertFalse(result.getStructuredOutput().toString().contains("storageType"));
        Assert.assertFalse(result.getLlmObservation().contains("storageKey"));
        Assert.assertFalse(result.getLlmObservation().contains("storageType"));
        Assert.assertFalse(result.getLlmObservation().contains("artifact-1"));
        Assert.assertTrue(result.getLlmObservation().contains(ArtifactAlias.of("artifact-1")));
    }

    @Test
    public void shouldNotAdvertiseFullArtifactIdInDescriptionOrLocatorFailure() {
        InMemoryArtifactLedgerRepository repository = new InMemoryArtifactLedgerRepository();
        AtomicReference<ToolInvokeRequest> privateRequest = new AtomicReference<>();
        ArtifactReadTool tool = tool(repository, privateRequest);

        Assert.assertFalse(tool.description().contains("Artifact ID"));
        ToolResultPayload result = (ToolResultPayload) tool.execute(ToolInvokeRequest.builder()
                .toolName("artifact_read")
                .arguments(Map.of("artifactId", "artifact-1", "storageKey", "private/key"))
                .build(), context());

        Assert.assertFalse(result.isSuccess());
        Assert.assertEquals("artifact_read_invalid_argument", result.getErrorCode());
        Assert.assertFalse(result.getLlmObservation().contains("Artifact ID"));
        Assert.assertTrue(result.getLlmObservation().contains("artifact-<12hex>"));
        Assert.assertNull(privateRequest.get());
    }

    @Test
    public void shouldKeepFullIdAsInternalCompatibilityButResolveAliasAsPublicHandle() {
        InMemoryArtifactLedgerRepository repository = new InMemoryArtifactLedgerRepository();
        String fullId = "0123456789abcdef0123456789abcdef";
        repository.save(artifact(fullId, "run-1", "session-1", "text/markdown", "full.md", 64L));
        ArtifactReadAccessResolver resolver = new ArtifactReadAccessResolver(repository);

        Assert.assertEquals(fullId, resolver.resolve(context(), fullId).getArtifactId());
        Assert.assertEquals(fullId, resolver.resolve(context(), ArtifactAlias.of(fullId)).getArtifactId());
    }

    @Test
    public void shouldRedactOnlyKnownFullArtifactIdsFromModelObservation() {
        String fullId = "0123456789abcdef0123456789abcdef";
        String uuid = "781dc20b-6e3a-339a-935d-365c150d1ec0";
        String otherHash = "fedcba9876543210fedcba9876543210";
        String text = "产物 " + fullId + "；UUID " + uuid + "；正文哈希 " + otherHash;

        String redacted = ArtifactAlias.redactIds(text, java.util.List.of(fullId, uuid));

        Assert.assertFalse(redacted.contains(fullId));
        Assert.assertFalse(redacted.contains(uuid));
        Assert.assertTrue(redacted.contains(ArtifactAlias.of(fullId)));
        Assert.assertTrue(redacted.contains(ArtifactAlias.of(uuid)));
        Assert.assertTrue(redacted.contains(otherHash));
    }

    @Test
    public void shouldPreserveWorkspacePathInSourceArtifactIdsObservation() {
        String path = "outputs/web/0123456789ab-spring-ai-tool-calling.md";
        String text = "已导入 " + path + " 作为分析输入。";

        String redacted = ArtifactAlias.redactIds(text, java.util.List.of(path));

        Assert.assertEquals(text, redacted);
        Assert.assertFalse(redacted.contains(ArtifactAlias.of(path)));
    }

    @Test
    public void shouldRejectLocatorInjectionBeforeCallingPython() {
        InMemoryArtifactLedgerRepository repository = new InMemoryArtifactLedgerRepository();
        AtomicReference<ToolInvokeRequest> privateRequest = new AtomicReference<>();
        ArtifactReadTool tool = tool(repository, privateRequest);

        ToolResultPayload result = (ToolResultPayload) tool.execute(ToolInvokeRequest.builder()
                .toolName("artifact_read")
                .arguments(Map.of(
                        "artifactId", "artifact-1",
                        "storageKey", "v1/artifacts/artifact-1/content"
                ))
                .build(), context());

        Assert.assertFalse(result.isSuccess());
        Assert.assertEquals("artifact_read_invalid_argument", result.getErrorCode());
        Assert.assertNull(privateRequest.get());
    }

    private ArtifactReadTool tool(InMemoryArtifactLedgerRepository repository,
                                  AtomicReference<ToolInvokeRequest> privateRequest) {
        PythonToolClient client = new PythonToolClient() {
            @Override
            public PythonToolResponseEntity execute(String baseUrl, String endpoint, String toolName,
                                                    ToolInvokeRequest request, AgentContext context) {
                privateRequest.set(request);
                PythonToolResponseEntity response = new PythonToolResponseEntity();
                response.setSuccess(true);
                response.setStatus("success");
                response.setOutput("已读取 artifact：source.txt\n正文片段");
                response.setLlmObservation("已读取 artifact：source.txt\n产物别名："
                        + ArtifactAlias.of("artifact-1") + "\n正文片段");
                response.setStructured(new LinkedHashMap<>(Map.of(
                        "artifactId", "artifact-1",
                        "fileName", "source.txt",
                        "contentLength", 128,
                        "offset", 10,
                        "hasMore", false,
                        "storageType", "s3_object_storage",
                        "storageKey", "v1/artifacts/artifact-1/content"
                )));
                return response;
            }
        };
        return new ArtifactReadTool(
                "artifact_read", "按产物别名 artifact-<12hex> 读取文本", Map.of(), "http://unused", "/unused", client,
                new ArtifactReadAccessResolver(repository)
        );
    }

    private void assertAccessFailure(ArtifactReadAccessResolver resolver, String artifactId, String errorCode) {
        try {
            resolver.resolve(context(), artifactId);
            Assert.fail("当前 Artifact 应被拒绝读取");
        } catch (ArtifactReadAccessException exception) {
            Assert.assertEquals(errorCode, exception.getErrorCode());
        }
    }

    private ArtifactLedgerEntity artifact(String artifactId, String runId, String sessionId,
                                          String mimeType, String fileName, long fileSize) {
        return ArtifactLedgerEntity.builder()
                .artifactId(artifactId)
                .runId(runId)
                .sessionId(sessionId)
                .artifactRole("output")
                .visibility("visible")
                .artifactType("file")
                .artifactName(fileName)
                .fileName(fileName)
                .mimeType(mimeType)
                .fileSize(fileSize)
                .size(fileSize)
                .storageType("s3_object_storage")
                .storageKey("v1/artifacts/" + artifactId + "/content")
                .storageRef("private/" + artifactId)
                .deleted(0)
                .build();
    }

    private AgentContext context() {
        AgentContext context = AgentContext.builder().sessionId("session-1").build();
        context.setAttribute("runId", "run-1");
        return context;
    }
}
