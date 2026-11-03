package com.flocier.test.domain.file;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.DefaultToolRunner;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.impl.MaterialTool;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolClient;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolResponseEntity;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentRemover;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentWriter;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactStoredContent;
import com.flocier.domain.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.runtime.file.MaterialFileAccessResolver;
import org.junit.Test;
import org.junit.Rule;
import org.junit.rules.TemporaryFolder;
import org.springframework.test.util.ReflectionTestUtils;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.time.Duration;

import static org.junit.Assert.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** 共享工作区产物由 Java 保存，写入失败时不得向 Agent 宣称 Artifact 已交付。 */
public class MaterialToolOutputTest {
    @Rule public TemporaryFolder temporary = new TemporaryFolder();
    @Test
    public void materialBridgeUsesDedicatedTimeoutAndFailsClosedOnTimeout() throws Exception {
        PythonToolClient client = new PythonToolClient();
        HttpClient transport = mock(HttpClient.class);
        ReflectionTestUtils.setField(client, "httpClient", transport);
        ReflectionTestUtils.setField(client, "materialBridgeToken", "test-secret");
        ReflectionTestUtils.setField(client, "materialTimeoutSeconds", 3);
        when(transport.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class)))
                .thenThrow(new HttpTimeoutException("timed out"));
        var response = client.executeMaterial("http://unused.invalid", "csv_processor",
                ToolInvokeRequest.builder().toolName("csv_processor").arguments(Map.of()).build(),
                AgentContext.builder().build(), new MaterialFileAccessResolver.Prepared(Map.of(), List.of(), "C:/shared/run"));

        assertFalse(response.isSuccess());
        assertEquals("material_transport_error", response.getErrorCode());
        var request = org.mockito.ArgumentCaptor.forClass(HttpRequest.class);
        verify(transport).send(request.capture(), any(HttpResponse.BodyHandler.class));
        assertEquals(Duration.ofSeconds(3), request.getValue().timeout().orElseThrow());
        assertEquals("application/json", request.getValue().headers().firstValue("Content-Type").orElseThrow());
    }

    @Test
    public void materialBridgePreservesInterruptedStatus() throws Exception {
        PythonToolClient client = new PythonToolClient();
        HttpClient transport = mock(HttpClient.class);
        ReflectionTestUtils.setField(client, "httpClient", transport);
        ReflectionTestUtils.setField(client, "materialBridgeToken", "test-secret");
        when(transport.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class)))
                .thenThrow(new InterruptedException("stopped"));
        try {
            var response = client.executeMaterial("http://unused.invalid", "csv_processor",
                    ToolInvokeRequest.builder().toolName("csv_processor").arguments(Map.of()).build(),
                    AgentContext.builder().build(), new MaterialFileAccessResolver.Prepared(Map.of(), List.of(), "C:/shared/run"));
            assertFalse(response.isSuccess());
            assertEquals("material_interrupted", response.getErrorCode());
            assertTrue(Thread.currentThread().isInterrupted());
        } finally {
            Thread.interrupted();
        }
    }

    @Test
    public void storesSharedWorkspaceFileOnJavaSideAndPreservesArtifactId() throws Exception {
        byte[] content = "a,b\n1,2\n".getBytes(StandardCharsets.UTF_8);
        Path root = workspaceWithOutput(content);
        PythonToolResponseEntity response = response();
        MaterialFileAccessResolver access = mock(MaterialFileAccessResolver.class);
        when(access.prepare(any(), anyString(), anyMap())).thenReturn(
                new MaterialFileAccessResolver.Prepared(Map.of(), List.of(), root.toString()));
        PythonToolClient client = mock(PythonToolClient.class);
        when(client.executeMaterial(anyString(), anyString(), any(), any(), any())).thenReturn(response);
        ArtifactContentWriter writer = mock(ArtifactContentWriter.class);
        when(writer.write(any())).thenReturn(new ArtifactStoredContent(content.length));
        ArtifactContentRemover remover = mock(ArtifactContentRemover.class);
        ToolResultPayload result = (ToolResultPayload) tool(client, access, writer, remover).execute(
                ToolInvokeRequest.builder().toolName("data_clean").arguments(Map.of()).build(),
                AgentContext.builder().build());

        assertTrue(result.isSuccess());
        assertEquals("sample-id", result.getArtifactRefs().get(0));
        assertEquals("local_artifact_storage", result.getArtifactDescriptors().get(0).get("storageType"));
        verify(writer).write(argThat(write -> java.util.Arrays.equals(content, write.getContent())));
    }

    @Test
    public void failsClosedWhenJavaStoreCannotPersistOutput() throws Exception {
        Path root = workspaceWithOutput("data".getBytes(StandardCharsets.UTF_8));
        MaterialFileAccessResolver access = mock(MaterialFileAccessResolver.class);
        when(access.prepare(any(), anyString(), anyMap())).thenReturn(
                new MaterialFileAccessResolver.Prepared(Map.of(), List.of(), root.toString()));
        PythonToolClient client = mock(PythonToolClient.class);
        when(client.executeMaterial(anyString(), anyString(), any(), any(), any()))
                .thenReturn(response());
        ArtifactContentWriter writer = mock(ArtifactContentWriter.class);
        when(writer.write(any())).thenThrow(new IllegalStateException("store unavailable"));
        ArtifactContentRemover remover = mock(ArtifactContentRemover.class);
        ToolResultPayload result = (ToolResultPayload) tool(client, access, writer, remover).execute(
                ToolInvokeRequest.builder().toolName("data_clean").arguments(Map.of()).build(),
                AgentContext.builder().build());

        assertFalse(result.isSuccess());
        assertTrue(result.getArtifactRefs().isEmpty());
        assertEquals("material_output_failed", result.getErrorCode());
        verify(remover, never()).remove(any());
    }

    @Test
    public void refusesOutputPathOutsideSharedRunDirectory() throws Exception {
        Path root = workspaceWithOutput("data".getBytes(StandardCharsets.UTF_8));
        MaterialFileAccessResolver access = mock(MaterialFileAccessResolver.class);
        when(access.prepare(any(), anyString(), anyMap())).thenReturn(
                new MaterialFileAccessResolver.Prepared(Map.of(), List.of(), root.toString()));
        PythonToolResponseEntity invalid = response();
        invalid.setMaterialOutputs(List.of(Map.of("artifactId", "sample-id", "fileName", "data.csv",
                "relativePath", "outputs/../../private/data.csv")));
        PythonToolClient client = mock(PythonToolClient.class);
        when(client.executeMaterial(anyString(), anyString(), any(), any(), any())).thenReturn(invalid);
        ArtifactContentWriter writer = mock(ArtifactContentWriter.class);
        ToolResultPayload result = (ToolResultPayload) tool(client, access, writer,
                mock(ArtifactContentRemover.class)).execute(
                ToolInvokeRequest.builder().toolName("data_clean").arguments(Map.of()).build(),
                AgentContext.builder().build());
        assertFalse(result.isSuccess());
        verify(writer, never()).write(any());
    }

    @Test
    public void compensationOnlyRemovesObjectsWithoutLedgerIdentity() {
        DefaultToolRunner runner = new DefaultToolRunner();
        ArtifactContentRemover remover = mock(ArtifactContentRemover.class);
        IArtifactLedgerRepository repository = mock(IArtifactLedgerRepository.class);
        ReflectionTestUtils.setField(runner, "materialArtifactRemover", remover);
        ReflectionTestUtils.setField(runner, "materialArtifactRepository", repository);
        when(repository.findByArtifactId("existing-id")).thenReturn(
                java.util.Optional.of(ArtifactLedgerEntity.builder().artifactId("existing-id").build()));
        when(repository.findByArtifactId("new-id")).thenReturn(java.util.Optional.empty());

        AgentContext context = AgentContext.builder().build();
        context.setAttribute("runId", "run-1");
        ReflectionTestUtils.invokeMethod(runner, "cleanupUnregisteredMaterialObjects", List.of(
                Map.of("artifactId", "existing-id", "storageType", "s3_object_storage",
                        "storageKey", "v1/artifacts/existing-id/content"),
                Map.of("artifactId", "new-id", "storageType", "s3_object_storage",
                        "storageKey", "v1/artifacts/new-id/content")), context,
                ToolInvokeRequest.builder().toolCallId("call-1").build());

        verify(remover, times(1)).remove(argThat(locator ->
                "v1/artifacts/new-id/content".equals(locator.getStorageKey())));
    }

    @Test
    public void compensationPreservesObjectReferencedByAnotherLedgerId() {
        DefaultToolRunner runner = new DefaultToolRunner();
        ArtifactContentRemover remover = mock(ArtifactContentRemover.class);
        IArtifactLedgerRepository repository = mock(IArtifactLedgerRepository.class);
        ReflectionTestUtils.setField(runner, "materialArtifactRemover", remover);
        ReflectionTestUtils.setField(runner, "materialArtifactRepository", repository);
        when(repository.findByRunIdAndToolCallId("run-1", "call-1")).thenReturn(List.of(
                ArtifactLedgerEntity.builder().artifactId("ledger-id")
                        .storageType("s3_object_storage")
                        .storageKey("v1/artifacts/new-id/content").build()));
        AgentContext context = AgentContext.builder().build();
        context.setAttribute("runId", "run-1");

        ReflectionTestUtils.invokeMethod(runner, "cleanupUnregisteredMaterialObjects", List.of(
                Map.of("artifactId", "new-id", "storageType", "s3_object_storage",
                        "storageKey", "v1/artifacts/new-id/content")), context,
                ToolInvokeRequest.builder().toolCallId("call-1").build());

        verify(remover, never()).remove(any());
    }

    private Path workspaceWithOutput(byte[] content) throws Exception {
        Path root = temporary.newFolder("workspace").toPath();
        Files.createDirectory(root.resolve("outputs"));
        Files.write(root.resolve("outputs/data.csv"), content);
        return root;
    }

    private PythonToolResponseEntity response() {
        PythonToolResponseEntity response = new PythonToolResponseEntity();
        response.setSuccess(true);
        response.setOutput("done");
        response.setLlmObservation("done");
        response.setMaterialOutputs(List.of(Map.of("artifactId", "sample-id", "fileName", "data.csv",
                "relativePath", "outputs/data.csv")));
        return response;
    }

    private MaterialTool tool(PythonToolClient client, MaterialFileAccessResolver access,
                              ArtifactContentWriter writer, ArtifactContentRemover remover) {
        return new MaterialTool("data_clean", "clean", Map.of(), "http://python", client, access,
                writer, remover, "local_artifact_storage", "");
    }
}
