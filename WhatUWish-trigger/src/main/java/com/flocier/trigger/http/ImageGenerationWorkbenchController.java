package com.flocier.trigger.http;

import com.flocier.api.response.Response;
import com.flocier.application.agent.artifact.ArtifactContentApplicationService;
import com.flocier.application.agent.image.ImageWorkbenchApplicationService;
import com.flocier.application.agent.image.ImageWorkbenchCancellationService;
import com.flocier.application.agent.image.ImageWorkbenchNotCancellableException;
import com.flocier.application.agent.image.command.ImageWorkbenchCommand;
import com.flocier.application.agent.image.command.ImageWorkbenchUpload;
import com.flocier.application.agent.image.result.ImageWorkbenchArtifactView;
import com.flocier.application.agent.image.result.ImageWorkbenchCancelResultView;
import com.flocier.application.agent.image.result.ImageWorkbenchHistoryPageView;
import com.flocier.application.agent.image.result.ImageWorkbenchResultView;
import com.flocier.domain.agent.artifact.content.ArtifactContentAccessService;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFile;
import com.flocier.trigger.http.support.ApiErrorResponses;
import com.flocier.types.exception.ApiErrorCode;
import com.flocier.types.imagegeneration.exception.WorkbenchImageGenerationException;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

/** 图片工作台直接生成入口，不创建 Agent Runtime SSE 订阅或 Run。 */
@RestController
@RequestMapping("/api/v1/image-generation-workbench")
@RequiredArgsConstructor
public class ImageGenerationWorkbenchController {
    private final ImageWorkbenchApplicationService imageWorkbenchApplicationService;
    private final ImageWorkbenchCancellationService imageWorkbenchCancellationService;
    private final ArtifactContentApplicationService artifactContentApplicationService;

    @PostMapping(value = "generations", consumes = MediaType.MULTIPART_FORM_DATA_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public Response<ImageWorkbenchResultView> generate(
            @RequestParam("sessionId") String sessionId,
            @RequestParam("prompt") String prompt,
            @RequestParam(name = "executionId", required = false) String executionId,
            @RequestParam(name = "mode", required = false) String mode,
            @RequestParam(name = "outputFileName", required = false) String outputFileName,
            @RequestParam(name = "size", required = false) String size,
            @RequestParam(name = "n", required = false) Integer count,
            @RequestParam(name = "references", required = false) List<MultipartFile> references,
            @RequestParam(name = "masks", required = false) List<MultipartFile> masks
    ) throws IOException {
        ImageWorkbenchResultView result = imageWorkbenchApplicationService.generate(ImageWorkbenchCommand.builder()
                .sessionId(sessionId)
                .executionId(executionId)
                .prompt(prompt)
                .mode(mode)
                .outputFileName(outputFileName)
                .size(size)
                .count(count)
                .references(inputs(references))
                .masks(inputs(masks))
                .build());
        return Response.<ImageWorkbenchResultView>builder().code("0000").info("请求完成").data(result).build();
    }

    /**
     * 停止一次本人工作台图片生成。
     *
     * <p>200 accepted=true 表示停止信号已受理（status=cancelling）；200 accepted=false 表示执行已终态。
     * 非终态但无活跃令牌返回显式 409；不存在、跨用户、已删除会话统一 404。</p>
     */
    @PostMapping(value = "executions/{executionId}/cancel", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Response<ImageWorkbenchCancelResultView>> cancel(
            @PathVariable("executionId") String executionId
    ) {
        try {
            ImageWorkbenchCancelResultView result = imageWorkbenchCancellationService.cancel(executionId);
            return ResponseEntity.ok(Response.<ImageWorkbenchCancelResultView>builder()
                    .code("0000")
                    .info(result.isAccepted() ? "已请求停止" : "图片生成已结束")
                    .data(result)
                    .build());
        } catch (ImageWorkbenchNotCancellableException exception) {
            return ApiErrorResponses.entity(ApiErrorCode.CONFLICT,
                    "image_generation_not_cancellable", "图片生成当前无法停止，请刷新后查看。");
        }
    }

    @GetMapping(value = "history", produces = MediaType.APPLICATION_JSON_VALUE)
    public Response<ImageWorkbenchHistoryPageView> history(
            @RequestParam("sessionId") String sessionId,
            @RequestParam(name = "pageNo", required = false) Integer pageNo,
            @RequestParam(name = "pageSize", required = false) Integer pageSize
    ) {
        return Response.<ImageWorkbenchHistoryPageView>builder()
                .code("0000")
                .info("查询成功")
                .data(imageWorkbenchApplicationService.queryHistory(sessionId, pageNo, pageSize))
                .build();
    }

    @GetMapping(value = "executions/{executionId}/artifacts/{artifactId}", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Response<ImageWorkbenchArtifactView>> metadata(
            @PathVariable("executionId") String executionId,
            @PathVariable("artifactId") String artifactId
    ) {
        ArtifactDeliveryFile delivery = artifactContentApplicationService.metadata(executionId, artifactId);
        return ResponseEntity.ok(Response.<ImageWorkbenchArtifactView>builder()
                .code("0000")
                .info("查询成功")
                .data(toWorkbenchArtifact(delivery))
                .build());
    }

    @GetMapping("executions/{executionId}/artifacts/{artifactId}/preview")
    public ResponseEntity<StreamingResponseBody> preview(
            @PathVariable("executionId") String executionId,
            @PathVariable("artifactId") String artifactId
    ) {
        ArtifactContentAccessService.ArtifactPreview preview = artifactContentApplicationService.preview(executionId, artifactId);
        StreamingResponseBody body = output -> {
            if (!preview.isBinary()) {
                output.write(preview.getText().getBytes(StandardCharsets.UTF_8));
                return;
            }
            try (var input = preview.getStream()) {
                input.transferTo(output);
            }
        };
        MediaType contentType = preview.isBinary()
                ? mediaType(preview.getMimeType())
                : new MediaType("text", "plain", StandardCharsets.UTF_8);
        ResponseEntity.BodyBuilder response = ResponseEntity.ok().contentType(contentType)
                .header(ArtifactContentController.HEADER_CONTENT_TYPE_OPTIONS, "nosniff");
        if (ArtifactContentController.isSvg(preview.getDescriptor().getKind(),
                preview.getMimeType(), null)) {
            response.header(ArtifactContentController.HEADER_CONTENT_SECURITY_POLICY,
                    ArtifactContentController.SVG_CSP);
        }
        return response.body(body);
    }

    @GetMapping("executions/{executionId}/artifacts/{artifactId}/download")
    public ResponseEntity<StreamingResponseBody> download(
            @PathVariable("executionId") String executionId,
            @PathVariable("artifactId") String artifactId
    ) {
        ArtifactContentAccessService.ArtifactDownload download = artifactContentApplicationService.download(executionId, artifactId);
        StreamingResponseBody body = output -> {
            try (var input = download.getStream()) {
                input.transferTo(output);
            }
        };
        ResponseEntity.BodyBuilder response = ResponseEntity.ok()
                .contentType(mediaType(download.getMimeType()))
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename(safeFileName(download.getFileName()), StandardCharsets.UTF_8).build().toString())
                .header(ArtifactContentController.HEADER_CONTENT_TYPE_OPTIONS, "nosniff");
        if (ArtifactContentController.isSvg(null, download.getMimeType(), download.getFileName())) {
            response.header(ArtifactContentController.HEADER_CONTENT_SECURITY_POLICY,
                    ArtifactContentController.SVG_CSP);
        }
        return response.body(body);
    }

    private List<ImageWorkbenchUpload> inputs(List<MultipartFile> files) throws IOException {
        if (files == null || files.isEmpty()) return List.of();
        java.util.ArrayList<ImageWorkbenchUpload> values = new java.util.ArrayList<>();
        for (MultipartFile file : files) {
            if (file == null || file.isEmpty()) {
                throw new WorkbenchImageGenerationException("image_generation_request_invalid", "上传图片不能为空。");
            }
            values.add(ImageWorkbenchUpload.builder()
                    .fileName(file.getOriginalFilename())
                    .declaredMimeType(file.getContentType())
                    .content(file.getBytes())
                    .build());
        }
        return List.copyOf(values);
    }

    private MediaType mediaType(String value) {
        try {
            return value == null || value.isBlank() ? MediaType.APPLICATION_OCTET_STREAM : MediaType.parseMediaType(value);
        } catch (IllegalArgumentException ignored) {
            return MediaType.APPLICATION_OCTET_STREAM;
        }
    }

    private String safeFileName(String value) {
        String name = value == null ? "artifact.bin" : value.replaceAll("[\\r\\n]", "").trim();
        return name.isBlank() ? "artifact.bin" : name;
    }

    private ImageWorkbenchArtifactView toWorkbenchArtifact(ArtifactDeliveryFile delivery) {
        return ImageWorkbenchArtifactView.builder()
                .artifactId(delivery.getArtifactId())
                .name(delivery.getName())
                .mimeType(delivery.getMimeType())
                .size(delivery.getSize())
                .accessState(delivery.getAccessState().name())
                .preview(delivery.getPreview())
                .previewSupported(delivery.isPreviewSupported())
                .downloadSupported(delivery.isDownloadSupported())
                .build();
    }
}
