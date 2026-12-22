package com.flocier.test.trigger;

import com.flocier.application.agent.artifact.ArtifactContentApplicationService;
import com.flocier.application.agent.image.ImageWorkbenchApplicationService;
import com.flocier.application.agent.image.ImageWorkbenchCancellationService;
import com.flocier.application.agent.image.ImageWorkbenchNotCancellableException;
import com.flocier.application.agent.image.command.ImageWorkbenchCommand;
import com.flocier.application.agent.image.result.ImageWorkbenchArtifactView;
import com.flocier.application.agent.image.result.ImageWorkbenchCancelResultView;
import com.flocier.application.agent.image.result.ImageWorkbenchHistoryItemView;
import com.flocier.application.agent.image.result.ImageWorkbenchHistoryPageView;
import com.flocier.application.agent.image.result.ImageWorkbenchResultView;
import com.flocier.domain.agent.artifact.content.ArtifactContentAccessService;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFile;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor;
import com.flocier.trigger.http.ApiExceptionHandler;
import com.flocier.trigger.http.ImageGenerationWorkbenchController;
import com.flocier.types.artifact.exception.ArtifactContentAccessException;
import com.flocier.types.artifact.model.ArtifactAccessState;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import com.flocier.types.file.exception.ConversationFileAccessException;
import com.flocier.types.imagegeneration.exception.WorkbenchImageGenerationException;
import java.io.ByteArrayInputStream;
import java.time.Instant;
import java.util.List;
import org.junit.Before;
import org.junit.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.junit.Assert.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** 工作台 HTTP 合同只暴露 execution 和受控 Artifact，不回落到 Runtime API。 */
public class ImageGenerationWorkbenchControllerTest {
    private ImageWorkbenchApplicationService imageWorkbenchService;
    private ImageWorkbenchCancellationService cancellationService;
    private ArtifactContentApplicationService artifactContentService;
    private MockMvc mockMvc;

    @Before
    public void setUp() {
        imageWorkbenchService = mock(ImageWorkbenchApplicationService.class);
        cancellationService = mock(ImageWorkbenchCancellationService.class);
        artifactContentService = mock(ArtifactContentApplicationService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(new ImageGenerationWorkbenchController(
                imageWorkbenchService, cancellationService, artifactContentService))
                .setControllerAdvice(new ApiExceptionHandler())
                .build();
    }

    @Test
    public void shouldSubmitDirectMultipartGenerationWithoutRuntimeIdentifiers() throws Exception {
        when(imageWorkbenchService.generate(any())).thenReturn(ImageWorkbenchResultView.builder()
                .executionId("workbench-execution-1")
                .status("completed")
                .summary("图片生成完成")
                .requestedCount(1)
                .generatedCount(1)
                .artifacts(List.of(artifact()))
                .build());

        mockMvc.perform(multipart("/api/v1/image-generation-workbench/generations")
                        .file(new MockMultipartFile("references", "source.png", "image/png", new byte[] {1, 2, 3}))
                        .param("sessionId", "workspace-session")
                        .param("prompt", "生成海报")
                        .param("mode", "edits"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"))
                .andExpect(jsonPath("$.data.executionId").value("workbench-execution-1"))
                .andExpect(jsonPath("$.data.artifacts[0].artifactId").value("artifact-1"))
                .andExpect(content().string(not(containsString("runId"))))
                .andExpect(content().string(not(containsString("storageKey"))))
                .andExpect(content().string(not(containsString("storageRef"))));
    }

    @Test
    public void shouldReturnControlledRequestValidationFailure() throws Exception {
        when(imageWorkbenchService.generate(any())).thenThrow(new WorkbenchImageGenerationException(
                "image_generation_request_invalid", "图片工作台缺少会话或生成描述。"));

        mockMvc.perform(multipart("/api/v1/image-generation-workbench/generations")
                        .param("sessionId", "workspace-session")
                        .param("prompt", "生成海报"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("image_generation_request_invalid"))
                .andExpect(jsonPath("$.error.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.error.action").value("FIX_INPUT"))
                .andExpect(jsonPath("$.info").value("请求参数有误，请检查后重试"));
    }

    @Test
    public void shouldReturnHistoryValidationAsBadRequest() throws Exception {
        when(imageWorkbenchService.queryHistory("workspace-session", 0, 12))
                .thenThrow(new WorkbenchImageGenerationException(
                        "image_generation_history_invalid", "分页参数无效。"));

        mockMvc.perform(get("/api/v1/image-generation-workbench/history")
                        .param("sessionId", "workspace-session")
                        .param("pageNo", "0")
                        .param("pageSize", "12"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("image_generation_history_invalid"))
                .andExpect(jsonPath("$.error.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.info").value("查询参数有误，请检查后重试"));
    }

    /** 执行期失败是 200 in-band 结果，不能被统一异常出口改写成 HTTP 错误。 */
    @Test
    public void shouldKeepExecutionFailureInBand() throws Exception {
        when(imageWorkbenchService.generate(any())).thenReturn(ImageWorkbenchResultView.builder()
                .executionId("workbench-execution-1")
                .status("failed")
                .errorCode("image_generation_artifact_invalid")
                .errorMessage("图片生成未产出可用产物")
                .requestedCount(1)
                .generatedCount(0)
                .artifacts(List.of())
                .build());

        mockMvc.perform(multipart("/api/v1/image-generation-workbench/generations")
                        .param("sessionId", "workspace-session")
                        .param("prompt", "生成海报"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"))
                .andExpect(jsonPath("$.data.status").value("failed"))
                .andExpect(jsonPath("$.data.errorCode").value("image_generation_artifact_invalid"))
                .andExpect(jsonPath("$.data.executionId").value("workbench-execution-1"))
                .andExpect(jsonPath("$.error").doesNotExist());
    }

    @Test
    public void shouldReturnWorkbenchHistoryAndControlledImageMetadata() throws Exception {
        when(imageWorkbenchService.queryHistory("workspace-session", 1, 12)).thenReturn(
                ImageWorkbenchHistoryPageView.builder()
                        .sessionId("workspace-session")
                        .pageNo(1)
                        .pageSize(12)
                        .total(1)
                        .hasMore(false)
                        .items(List.of(ImageWorkbenchHistoryItemView.builder()
                                .executionId("workbench-execution-1")
                                .status("completed")
                                .startedAt(Instant.parse("2026-08-31T08:00:00Z"))
                                .artifacts(List.of(artifact()))
                                .build()))
                        .build());
        when(artifactContentService.metadata("workbench-execution-1", "artifact-1")).thenReturn(new ArtifactDeliveryFile(
                "artifact-1", "workbench-execution-1", "output.png", "image", "image/png", 128L,
                "图片", "image_generation_workbench", ArtifactAccessState.AVAILABLE,
                ArtifactPreviewDescriptor.imageV1(), true, true));

        mockMvc.perform(get("/api/v1/image-generation-workbench/history")
                        .param("sessionId", "workspace-session")
                        .param("pageNo", "1")
                        .param("pageSize", "12"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.total").value(1))
                .andExpect(jsonPath("$.data.items[0].executionId").value("workbench-execution-1"))
                .andExpect(content().string(not(containsString("agentId"))));
        mockMvc.perform(get("/api/v1/image-generation-workbench/executions/workbench-execution-1/artifacts/artifact-1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.artifactId").value("artifact-1"))
                .andExpect(content().string(not(containsString("runId"))))
                .andExpect(content().string(not(containsString("storageKey"))))
                .andExpect(content().string(not(containsString("storageRef"))));
    }

    @Test
    public void shouldStreamPreviewAndKeepArtifactFailureControlled() throws Exception {
        byte[] png = new byte[] {(byte) 0x89, 0x50, 0x4e, 0x47};
        when(artifactContentService.preview("workbench-execution-1", "artifact-1")).thenReturn(
                ArtifactContentAccessService.ArtifactPreview.binary(ArtifactPreviewDescriptor.imageV1(), "image/png",
                        new ByteArrayInputStream(png)));
        when(artifactContentService.download("workbench-execution-1", "artifact-1")).thenReturn(
                new ArtifactContentAccessService.ArtifactDownload("output.png", "image/png", new ByteArrayInputStream(png)));
        when(artifactContentService.metadata("workbench-execution-1", "deleted"))
                .thenThrow(new ArtifactContentAccessException(ArtifactAccessState.NOT_FOUND));

        MvcResult result = mockMvc.perform(get("/api/v1/image-generation-workbench/executions/workbench-execution-1/artifacts/artifact-1/preview"))
                .andExpect(request().asyncStarted())
                .andReturn();
        mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(content().contentTypeCompatibleWith("image/png"))
                .andExpect(content().bytes(png));
        MvcResult downloadResult = mockMvc.perform(get("/api/v1/image-generation-workbench/executions/workbench-execution-1/artifacts/artifact-1/download"))
                .andExpect(request().asyncStarted())
                .andReturn();
        mockMvc.perform(asyncDispatch(downloadResult))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("Content-Disposition", containsString("attachment")))
                .andExpect(content().contentTypeCompatibleWith("image/png"))
                .andExpect(content().bytes(png));
        mockMvc.perform(get("/api/v1/image-generation-workbench/executions/workbench-execution-1/artifacts/deleted"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"))
                .andExpect(content().string(not(containsString("storage"))));
    }

    @Test
    public void shouldSandboxSvgArtifactServedThroughWorkbenchPath() throws Exception {
        byte[] svg = "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        when(artifactContentService.preview("workbench-execution-1", "artifact-svg")).thenReturn(
                ArtifactContentAccessService.ArtifactPreview.binary(ArtifactPreviewDescriptor.svgV1(),
                        "image/svg+xml", new ByteArrayInputStream(svg)));
        when(artifactContentService.download("workbench-execution-1", "artifact-svg")).thenReturn(
                new ArtifactContentAccessService.ArtifactDownload("figure.svg", "image/svg+xml",
                        new ByteArrayInputStream(svg)));

        MvcResult preview = mockMvc.perform(get("/api/v1/image-generation-workbench/executions/workbench-execution-1/artifacts/artifact-svg/preview"))
                .andExpect(request().asyncStarted()).andReturn();
        mockMvc.perform(asyncDispatch(preview))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("Content-Security-Policy", containsString("sandbox")))
                .andExpect(content().contentTypeCompatibleWith("image/svg+xml"));

        MvcResult download = mockMvc.perform(get("/api/v1/image-generation-workbench/executions/workbench-execution-1/artifacts/artifact-svg/download"))
                .andExpect(request().asyncStarted()).andReturn();
        mockMvc.perform(asyncDispatch(download))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("Content-Security-Policy", containsString("sandbox")));
    }

    @Test
    public void shouldHideCrossUserWorkbenchSessionAsNotFound() throws Exception {
        when(imageWorkbenchService.queryHistory("other-session", 1, 12))
                .thenThrow(new ConversationFileAccessException("FILE_SESSION_FORBIDDEN"));

        mockMvc.perform(get("/api/v1/image-generation-workbench/history")
                        .param("sessionId", "other-session")
                        .param("pageNo", "1")
                        .param("pageSize", "12"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("FILE_SESSION_FORBIDDEN"))
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"));
    }

    @Test
    public void shouldForwardOptionalClientExecutionIdToGenerateCommand() throws Exception {
        when(imageWorkbenchService.generate(any())).thenReturn(ImageWorkbenchResultView.builder()
                .executionId("client-execution-1").status("completed").artifacts(List.of()).build());

        mockMvc.perform(multipart("/api/v1/image-generation-workbench/generations")
                        .param("sessionId", "workspace-session")
                        .param("executionId", "client-execution-1")
                        .param("prompt", "生成海报"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.executionId").value("client-execution-1"));

        ArgumentCaptor<ImageWorkbenchCommand> captor = ArgumentCaptor.forClass(ImageWorkbenchCommand.class);
        verify(imageWorkbenchService).generate(captor.capture());
        assertEquals("client-execution-1", captor.getValue().getExecutionId());
    }

    @Test
    public void shouldAcceptCancelWhileGenerationIsRunning() throws Exception {
        when(cancellationService.cancel("workbench-execution-1")).thenReturn(
                ImageWorkbenchCancelResultView.builder()
                        .executionId("workbench-execution-1")
                        .status("cancelling")
                        .accepted(true)
                        .retryable(true)
                        .build());

        mockMvc.perform(post("/api/v1/image-generation-workbench/executions/workbench-execution-1/cancel"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"))
                .andExpect(jsonPath("$.info").value("已请求停止"))
                .andExpect(jsonPath("$.data.executionId").value("workbench-execution-1"))
                .andExpect(jsonPath("$.data.status").value("cancelling"))
                .andExpect(jsonPath("$.data.accepted").value(true))
                .andExpect(jsonPath("$.data.retryable").value(true))
                .andExpect(content().string(not(containsString("storageKey"))));
    }

    @Test
    public void shouldReturnIdempotentTerminalStateWhenAlreadyCompleted() throws Exception {
        when(cancellationService.cancel("workbench-execution-1")).thenReturn(
                ImageWorkbenchCancelResultView.builder()
                        .executionId("workbench-execution-1")
                        .status("completed")
                        .accepted(false)
                        .retryable(false)
                        .build());

        mockMvc.perform(post("/api/v1/image-generation-workbench/executions/workbench-execution-1/cancel"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"))
                .andExpect(jsonPath("$.info").value("图片生成已结束"))
                .andExpect(jsonPath("$.data.status").value("completed"))
                .andExpect(jsonPath("$.data.accepted").value(false))
                .andExpect(jsonPath("$.data.retryable").value(false));
    }

    @Test
    public void shouldMapNotCancellableToStableConflict() throws Exception {
        when(cancellationService.cancel("workbench-execution-1"))
                .thenThrow(new ImageWorkbenchNotCancellableException("workbench-execution-1"));

        mockMvc.perform(post("/api/v1/image-generation-workbench/executions/workbench-execution-1/cancel"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("image_generation_not_cancellable"))
                .andExpect(jsonPath("$.error.code").value("CONFLICT"))
                .andExpect(jsonPath("$.error.action").value("REFRESH"))
                .andExpect(jsonPath("$.error.retryable").value(false))
                .andExpect(header().exists("X-Trace-Id"));
    }

    @Test
    public void shouldHideMissingOrCrossUserExecutionAsNotFound() throws Exception {
        when(cancellationService.cancel("hidden-execution"))
                .thenThrow(new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "图片生成记录不存在或已被删除"));

        mockMvc.perform(post("/api/v1/image-generation-workbench/executions/hidden-execution/cancel"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"))
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"));
    }

    private ImageWorkbenchArtifactView artifact() {
        return ImageWorkbenchArtifactView.builder()
                .artifactId("artifact-1")
                .name("output.png")
                .mimeType("image/png")
                .size(128L)
                .accessState("AVAILABLE")
                .preview(ArtifactPreviewDescriptor.imageV1())
                .previewSupported(true)
                .downloadSupported(true)
                .build();
    }
}
