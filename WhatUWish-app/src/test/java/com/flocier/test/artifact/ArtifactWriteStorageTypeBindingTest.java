package com.flocier.test.artifact;

import com.flocier.domain.agent.artifact.content.ArtifactContentAccessService;
import com.flocier.domain.agent.artifact.content.ArtifactContentWriteRequest;
import com.flocier.domain.agent.artifact.content.ArtifactContentWriter;
import com.flocier.domain.agent.artifact.content.ArtifactStoredContent;
import com.flocier.domain.agent.image.model.ImageWorkbenchGenerationCommand;
import com.flocier.domain.agent.image.model.ImageWorkbenchUpload;
import com.flocier.domain.agent.image.service.ImageWorkbenchArtifactService;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.rich.imagegeneration.ImageGenerationExecutionEntity;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.mcp.McpToolDefinition;
import com.flocier.domain.agent.runtime.agent.tool.mcp.McpToolResultMapper;
import io.modelcontextprotocol.spec.McpSchema;
import org.junit.Assert;
import org.junit.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.core.env.PropertySource;
import org.springframework.core.io.ClassPathResource;

import java.io.IOException;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.verify;

/**
 * 图像工作台与 MCP 产物写入必须绑定 {@code artifact.content.write-storage-type} /
 * {@code artifact.content.write-prefix}（与 application.yml 及其它写入方一致的 hyphen 键名）。
 */
public class ArtifactWriteStorageTypeBindingTest {

    private static final byte[] PNG = new byte[] {
            (byte) 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3
    };

    private ApplicationContextRunner runner(String... propertyValues) {
        ApplicationContextRunner runner = new ApplicationContextRunner()
                .withUserConfiguration(TestBeans.class);
        return propertyValues.length == 0 ? runner : runner.withPropertyValues(propertyValues);
    }

    @Test
    public void imageWorkbenchShouldBindHyphenatedS3WriteStorageTypeAndPrefix() {
        runner("artifact.content.write-storage-type=s3_object_storage",
                "artifact.content.write-prefix=tenant-a")
                .run(context -> {
                    ArtifactContentWriter writer = stubWriter(context);
                    LedgerRecordingService recording = stubRecording(context);

                    ImageWorkbenchArtifactService service = context.getBean(ImageWorkbenchArtifactService.class);
                    ImageWorkbenchArtifactService.PersistedInputs inputs =
                            service.persistInputs(execution(), referenceCommand(), Instant.now());

                    ArgumentCaptor<ArtifactContentWriteRequest> requestCaptor =
                            ArgumentCaptor.forClass(ArtifactContentWriteRequest.class);
                    verify(writer).write(requestCaptor.capture());
                    ArtifactContentWriteRequest request = requestCaptor.getValue();
                    assertEquals("s3_object_storage", request.getStorageType());
                    assertTrue(request.getStorageKey().startsWith("tenant-a/v1/artifacts/"));

                    ArgumentCaptor<ArtifactLedgerEntity> artifactCaptor =
                            ArgumentCaptor.forClass(ArtifactLedgerEntity.class);
                    verify(recording).recordArtifact(artifactCaptor.capture());
                    ArtifactLedgerEntity artifact = artifactCaptor.getValue();
                    assertEquals("s3_object_storage", artifact.getStorageType());
                    assertEquals(request.getStorageKey(), artifact.getStorageKey());
                    assertNull(artifact.getStorageRef());

                    assertEquals(1, inputs.references().size());
                    assertEquals("s3_object_storage", inputs.references().get(0).getStorageType());
                    assertEquals(request.getStorageKey(), inputs.references().get(0).getStorageKey());
                });
    }

    @Test
    public void mcpShouldBindHyphenatedS3WriteStorageTypeAndPrefix() {
        runner("artifact.content.write-storage-type=s3_object_storage",
                "artifact.content.write-prefix=tenant-a")
                .run(context -> {
                    ArtifactContentWriter writer = stubWriter(context);
                    McpToolResultMapper mapper = context.getBean(McpToolResultMapper.class);

                    ToolResultPayload payload = imagePayload(mapper);

                    assertTrue(payload.isSuccess());
                    ArgumentCaptor<ArtifactContentWriteRequest> requestCaptor =
                            ArgumentCaptor.forClass(ArtifactContentWriteRequest.class);
                    verify(writer).write(requestCaptor.capture());
                    ArtifactContentWriteRequest request = requestCaptor.getValue();
                    assertEquals("s3_object_storage", request.getStorageType());
                    assertTrue(request.getStorageKey().startsWith("tenant-a/v1/artifacts/"));

                    Map<String, Object> descriptor = payload.getArtifactDescriptors().get(0);
                    assertEquals("s3_object_storage", descriptor.get("storageType"));
                    assertEquals(request.getStorageKey(), descriptor.get("storageKey"));
                    assertFalse(descriptor.containsKey("storageRef"));
                });
    }

    @Test
    public void imageWorkbenchShouldKeepExplicitLocalWriteStorageTypePrefixAndRef() {
        runner("artifact.content.write-storage-type=local_artifact_storage",
                "artifact.content.write-prefix=local-a")
                .run(context -> {
                    ArtifactContentWriter writer = stubWriter(context);
                    LedgerRecordingService recording = stubRecording(context);

                    ImageWorkbenchArtifactService service = context.getBean(ImageWorkbenchArtifactService.class);
                    service.persistInputs(execution(), referenceCommand(), Instant.now());

                    ArgumentCaptor<ArtifactContentWriteRequest> requestCaptor =
                            ArgumentCaptor.forClass(ArtifactContentWriteRequest.class);
                    verify(writer).write(requestCaptor.capture());
                    ArtifactContentWriteRequest request = requestCaptor.getValue();
                    assertEquals("local_artifact_storage", request.getStorageType());
                    assertTrue(request.getStorageKey().startsWith("local-a/v1/artifacts/"));

                    ArgumentCaptor<ArtifactLedgerEntity> artifactCaptor =
                            ArgumentCaptor.forClass(ArtifactLedgerEntity.class);
                    verify(recording).recordArtifact(artifactCaptor.capture());
                    ArtifactLedgerEntity artifact = artifactCaptor.getValue();
                    assertEquals("local_artifact_storage", artifact.getStorageType());
                    assertEquals(request.getStorageKey(), artifact.getStorageRef());
                });
    }

    @Test
    public void mcpShouldKeepExplicitLocalWriteStorageTypePrefixAndRef() {
        runner("artifact.content.write-storage-type=local_artifact_storage",
                "artifact.content.write-prefix=local-a")
                .run(context -> {
                    ArtifactContentWriter writer = stubWriter(context);
                    McpToolResultMapper mapper = context.getBean(McpToolResultMapper.class);

                    ToolResultPayload payload = imagePayload(mapper);

                    assertTrue(payload.isSuccess());
                    ArgumentCaptor<ArtifactContentWriteRequest> requestCaptor =
                            ArgumentCaptor.forClass(ArtifactContentWriteRequest.class);
                    verify(writer).write(requestCaptor.capture());
                    ArtifactContentWriteRequest request = requestCaptor.getValue();
                    assertEquals("local_artifact_storage", request.getStorageType());
                    assertTrue(request.getStorageKey().startsWith("local-a/v1/artifacts/"));

                    Map<String, Object> descriptor = payload.getArtifactDescriptors().get(0);
                    assertEquals("local_artifact_storage", descriptor.get("storageType"));
                    assertEquals(request.getStorageKey(), descriptor.get("storageRef"));
                });
    }

    @Test
    public void imageWorkbenchShouldUseLocalDefaultAndEmptyPrefixWhenPropertiesAbsent() {
        runner().run(context -> {
            ArtifactContentWriter writer = stubWriter(context);
            stubRecording(context);

            ImageWorkbenchArtifactService service = context.getBean(ImageWorkbenchArtifactService.class);
            service.persistInputs(execution(), referenceCommand(), Instant.now());

            ArgumentCaptor<ArtifactContentWriteRequest> requestCaptor =
                    ArgumentCaptor.forClass(ArtifactContentWriteRequest.class);
            verify(writer).write(requestCaptor.capture());
            assertEquals("local_artifact_storage", requestCaptor.getValue().getStorageType());
            assertTrue(requestCaptor.getValue().getStorageKey().startsWith("v1/artifacts/"));
        });
    }

    @Test
    public void mcpShouldUseLocalDefaultAndEmptyPrefixWhenPropertiesAbsent() {
        runner().run(context -> {
            ArtifactContentWriter writer = stubWriter(context);
            McpToolResultMapper mapper = context.getBean(McpToolResultMapper.class);

            ToolResultPayload payload = imagePayload(mapper);

            assertTrue(payload.isSuccess());
            ArgumentCaptor<ArtifactContentWriteRequest> requestCaptor =
                    ArgumentCaptor.forClass(ArtifactContentWriteRequest.class);
            verify(writer).write(requestCaptor.capture());
            assertEquals("local_artifact_storage", requestCaptor.getValue().getStorageType());
            assertTrue(requestCaptor.getValue().getStorageKey().startsWith("v1/artifacts/"));
            assertEquals("local_artifact_storage", payload.getArtifactDescriptors().get(0).get("storageType"));
        });
    }

    @Test
    public void imageWorkbenchShouldPassUnknownStorageTypeToWriterInsteadOfFallingBackToLocal() {
        runner("artifact.content.write-storage-type=filesystem")
                .run(context -> {
                    ArtifactContentWriter writer = rejectingWriter(context);
                    ImageWorkbenchArtifactService service = context.getBean(ImageWorkbenchArtifactService.class);

                    Assert.assertThrows(IllegalArgumentException.class,
                            () -> service.persistInputs(execution(), referenceCommand(), Instant.now()));

                    ArgumentCaptor<ArtifactContentWriteRequest> requestCaptor =
                            ArgumentCaptor.forClass(ArtifactContentWriteRequest.class);
                    verify(writer).write(requestCaptor.capture());
                    assertEquals("filesystem", requestCaptor.getValue().getStorageType());
                });
    }

    @Test
    public void mcpShouldFailClosedWhenConfiguredStorageTypeIsUnavailable() {
        runner("artifact.content.write-storage-type=filesystem")
                .run(context -> {
                    ArtifactContentWriter writer = rejectingWriter(context);
                    McpToolResultMapper mapper = context.getBean(McpToolResultMapper.class);

                    ToolResultPayload payload = imagePayload(mapper);

                    assertFalse(payload.isSuccess());
                    assertEquals("failed", payload.getStatus());
                    assertEquals("mcp_content_unavailable", payload.getErrorCode());
                    assertTrue(payload.getArtifactDescriptors().isEmpty());
                    assertTrue(payload.getArtifactRefs().isEmpty());
                    assertTrue(payload.getLlmObservation().contains("Artifact write storage type is unavailable"));

                    ArgumentCaptor<ArtifactContentWriteRequest> requestCaptor =
                            ArgumentCaptor.forClass(ArtifactContentWriteRequest.class);
                    verify(writer).write(requestCaptor.capture());
                    assertEquals("filesystem", requestCaptor.getValue().getStorageType());
                });
    }

    @Test
    public void mainApplicationYamlDeclaresHyphenatedWriteKeysOnly() throws IOException {
        List<PropertySource<?>> sources = new YamlPropertySourceLoader()
                .load("application", new ClassPathResource("application.yml"));
        assertFalse(sources.isEmpty());
        PropertySource<?> source = sources.get(0);

        assertThat(source.containsProperty("artifact.content.write-storage-type")).isTrue();
        assertThat(source.containsProperty("artifact.content.write-prefix")).isTrue();
        assertThat(source.containsProperty("artifact.content.write.storage-type")).isFalse();
        assertThat(source.containsProperty("artifact.content.write.prefix")).isFalse();
        assertThat(source.getProperty("artifact.content.write-storage-type"))
                .isEqualTo("${AI_AGENT_ARTIFACT_STORAGE_TYPE:local_artifact_storage}");
    }

    private static ArtifactContentWriter stubWriter(ApplicationContext context) {
        ArtifactContentWriter writer = context.getBean(ArtifactContentWriter.class);
        Mockito.when(writer.write(Mockito.any(ArtifactContentWriteRequest.class))).thenAnswer(invocation -> {
            ArtifactContentWriteRequest request = invocation.getArgument(0);
            return new ArtifactStoredContent(request.getContent().length);
        });
        return writer;
    }

    private static LedgerRecordingService stubRecording(ApplicationContext context) {
        LedgerRecordingService recording = context.getBean(LedgerRecordingService.class);
        Mockito.when(recording.recordArtifact(Mockito.any(ArtifactLedgerEntity.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));
        return recording;
    }

    private static ArtifactContentWriter rejectingWriter(ApplicationContext context) {
        ArtifactContentWriter writer = context.getBean(ArtifactContentWriter.class);
        Mockito.when(writer.write(Mockito.any(ArtifactContentWriteRequest.class)))
                .thenThrow(new IllegalArgumentException("Artifact write storage type is unavailable"));
        return writer;
    }

    private static ToolResultPayload imagePayload(McpToolResultMapper mapper) {
        String encoded = Base64.getEncoder().encodeToString(PNG);
        return mapper.map(definition(), new McpSchema.CallToolResult(List.of(
                new McpSchema.ImageContent(null, encoded, "image/png")
        ), false));
    }

    private static ImageGenerationExecutionEntity execution() {
        return ImageGenerationExecutionEntity.builder()
                .imageGenerationExecutionId("exec-1")
                .sessionId("session-1")
                .requestId("request-1")
                .build();
    }

    private static ImageWorkbenchGenerationCommand referenceCommand() {
        return ImageWorkbenchGenerationCommand.builder()
                .sessionId("session-1")
                .prompt("把参考图改成雨夜城市")
                .mode("edits")
                .references(List.of(ImageWorkbenchUpload.builder()
                        .fileName("source.png")
                        .declaredMimeType("image/png")
                        .content(PNG)
                        .build()))
                .masks(List.of())
                .build();
    }

    private static McpToolDefinition definition() {
        return McpToolDefinition.builder()
                .mcpId("server-1")
                .remoteToolName("search")
                .exposedToolName("mcp__server-1__search")
                .description("search")
                .transportType("stdio")
                .inputSchema(Map.of("type", "object"))
                .build();
    }

    @Configuration
    @Import({ImageWorkbenchArtifactService.class, McpToolResultMapper.class})
    static class TestBeans {

        @Bean
        ArtifactContentWriter artifactContentWriter() {
            return Mockito.mock(ArtifactContentWriter.class);
        }

        @Bean
        ArtifactContentAccessService artifactContentAccessService() {
            return Mockito.mock(ArtifactContentAccessService.class);
        }

        @Bean
        LedgerRecordingService ledgerRecordingService() {
            return Mockito.mock(LedgerRecordingService.class);
        }
    }
}
