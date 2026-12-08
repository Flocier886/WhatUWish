package com.flocier.test.domain.file;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.builtin.WebFetchTool;
import com.flocier.domain.agent.runtime.agent.tool.builtin.WorkspaceFileTool;
import com.flocier.domain.agent.runtime.agent.tool.python.PythonToolClient;
import com.flocier.domain.agent.runtime.agent.tool.python.PythonToolResponseEntity;
import com.flocier.domain.agent.runtime.workspace.RunWorkspaceService;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryConversationFileRepository;
import com.flocier.infrastructure.artifact.adapter.LocalArtifactContentStoreBackend;
import com.flocier.infrastructure.artifact.service.RoutingArtifactContentStore;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.nio.file.Files;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** T-29：web_fetch 正文由 Java 代理写入 outputs/web，不默认登记可见 artifact。 */
public class WebFetchWorkspaceToolTest {

    @Rule
    public TemporaryFolder temporary = new TemporaryFolder();

    @Test
    public void writesFetchedContentToOutputsWebWithoutArtifact() throws Exception {
        Fixture fixture = new Fixture();
        try {
            fixture.workspace.prepare(fixture.context, List.of());
            ToolResultPayload result = (ToolResultPayload) fixture.tool.execute(ToolInvokeRequest.builder()
                    .toolName("web_fetch")
                    .arguments(Map.of("url", "https://public.example/start"))
                    .build(), fixture.context);

            assertTrue(result.isSuccess());
            assertEquals(List.of(), result.getArtifactRefs());
            assertEquals(List.of(), result.getArtifactDescriptors());
            Map<?, ?> structured = (Map<?, ?>) result.getStructuredOutput();
            String path = String.valueOf(structured.get("workspacePath"));
            assertTrue(path.matches("outputs/web/[0-9a-f]{12}-[a-z0-9-]+\\.md"));
            assertFalse(structured.containsKey("workspaceContent"));
            assertFalse(structured.containsKey("artifactId"));
            assertEquals("Fetched body", Files.readString(fixture.workspace.readable(fixture.context, path)));
            ToolResultPayload read = (ToolResultPayload) new WorkspaceFileTool(
                    "workspace_read", fixture.workspace, null).execute(ToolInvokeRequest.builder()
                    .toolName("workspace_read").arguments(Map.of("path", path)).build(), fixture.context);
            assertTrue(read.isSuccess());
            assertTrue(read.getLlmObservation().contains("Fetched body"));
            assertTrue(result.getLlmObservation().contains(path));
            assertTrue(result.getLlmObservation().contains("workspace_read"));
            assertTrue(result.getLlmObservation().contains("workspace_register"));
            assertFalse(result.getLlmObservation().contains("artifact_read"));
        } finally {
            fixture.workspace.finish(fixture.context);
        }
    }

    @Test
    public void returnsFailureEnvelopeWhenWorkspaceWriteFails() throws Exception {
        Fixture fixture = new Fixture();
        // 未 prepare：writable 会拒绝，模拟工作区写入失败。
        ToolResultPayload result = (ToolResultPayload) fixture.tool.execute(ToolInvokeRequest.builder()
                .toolName("web_fetch")
                .arguments(Map.of("url", "https://public.example/start"))
                .build(), fixture.context);

        assertFalse(result.isSuccess());
        assertEquals("web_fetch_workspace_write_failed", result.getErrorCode());
        assertEquals(List.of(), result.getArtifactRefs());
        assertNull(result.getStructuredOutput());
        assertTrue(result.getLlmObservation().startsWith("tool_ok=false"));
        assertTrue(result.getLlmObservation().contains("未保存"));
    }

    private class Fixture {
        private final InMemoryConversationFileRepository files = new InMemoryConversationFileRepository();
        private final RunWorkspaceService workspace;
        private final AgentContext context = AgentContext.builder().sessionId("session-web-fetch").build();
        private final WebFetchTool tool;

        private Fixture() throws Exception {
            LocalArtifactContentStoreBackend backend = new LocalArtifactContentStoreBackend(
                    temporary.newFolder("web-fetch-store").getPath());
            workspace = new RunWorkspaceService(new RoutingArtifactContentStore(List.of(backend)), files,
                    temporary.newFolder("web-fetch-runs").getPath());
            PythonToolClient client = new PythonToolClient() {
                @Override
                public PythonToolResponseEntity execute(String baseUrl, String endpoint, String toolName,
                                                        ToolInvokeRequest request, AgentContext runContext) {
                    PythonToolResponseEntity response = new PythonToolResponseEntity();
                    response.setSuccess(true);
                    response.setStatus("success");
                    response.setOutput("已抓取网页：Example");
                    response.setLlmObservation("已抓取网页：Example");
                    Map<String, Object> structured = new LinkedHashMap<>();
                    structured.put("url", "https://public.example/start");
                    structured.put("finalUrl", "https://public.example/article");
                    structured.put("title", "Example Article");
                    structured.put("sourceContentChars", 12);
                    structured.put("workspaceContent", "Fetched body");
                    response.setStructured(structured);
                    response.setMetadata(Map.of("statusCode", 200));
                    return response;
                }
            };
            tool = new WebFetchTool("web_fetch", "desc", Map.of(), "http://unused", "/unused", client, workspace);
        }
    }
}
