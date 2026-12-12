package com.flocier.trigger.http;

import com.flocier.api.response.Response;
import com.flocier.application.agent.artifact.ArtifactContentApplicationService;
import com.flocier.domain.agent.artifact.content.ArtifactContentAccessService;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFile;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor;
import com.flocier.domain.agent.artifact.view.ArtifactVersionListView;
import com.flocier.domain.agent.artifact.view.ArtifactViewV1;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

import java.nio.charset.StandardCharsets;
import java.util.Locale;

/** 面向用户交付物的独立内容 API，不暴露内部 Artifact locator。 */
@RestController
@RequestMapping("/api/v1/artifacts/runs/{runId}/{artifactId}")
@RequiredArgsConstructor
public class ArtifactContentController {
    static final String SVG_MIME = "image/svg+xml";
    /** 顶层打开 SVG 时禁止脚本/外部资源执行；sandbox 进一步隔离文档。 */
    static final String SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
    static final String HEADER_CONTENT_SECURITY_POLICY = "Content-Security-Policy";
    static final String HEADER_CONTENT_TYPE_OPTIONS = "X-Content-Type-Options";

    private final ArtifactContentApplicationService artifactContentApplicationService;

    @GetMapping
    public ResponseEntity<Response<ArtifactDeliveryFile>> metadata(@PathVariable("runId") String runId,
                                                                    @PathVariable("artifactId") String artifactId) {
        return ResponseEntity.ok(success(artifactContentApplicationService.metadata(runId, artifactId)));
    }

    @GetMapping("/preview")
    public ResponseEntity<StreamingResponseBody> preview(@PathVariable("runId") String runId,
                                                          @PathVariable("artifactId") String artifactId) {
        return previewResponse(artifactContentApplicationService.preview(runId, artifactId));
    }

    @GetMapping("/download")
    public ResponseEntity<StreamingResponseBody> download(@PathVariable("runId") String runId,
                                                           @PathVariable("artifactId") String artifactId) {
        return downloadResponse(artifactContentApplicationService.download(runId, artifactId));
    }

    /** T-20261212-145：版本列表；不含 storageKey/hash。 */
    @GetMapping("/versions")
    public ResponseEntity<Response<ArtifactVersionListView>> versions(@PathVariable("runId") String runId,
                                                                      @PathVariable("artifactId") String artifactId) {
        return ResponseEntity.ok(success(artifactContentApplicationService.versions(runId, artifactId)));
    }

    @GetMapping("/versions/{versionId}/preview")
    public ResponseEntity<StreamingResponseBody> previewVersion(@PathVariable("runId") String runId,
                                                                 @PathVariable("artifactId") String artifactId,
                                                                 @PathVariable("versionId") String versionId) {
        return previewResponse(artifactContentApplicationService.previewVersion(runId, artifactId, versionId));
    }

    @GetMapping("/versions/{versionId}/download")
    public ResponseEntity<StreamingResponseBody> downloadVersion(@PathVariable("runId") String runId,
                                                                  @PathVariable("artifactId") String artifactId,
                                                                  @PathVariable("versionId") String versionId) {
        return downloadResponse(artifactContentApplicationService.downloadVersion(runId, artifactId, versionId));
    }

    /** 恢复成功返回更新后的受控视图；前端据此刷新版本列表与预览。 */
    @PostMapping("/versions/{versionId}/restore")
    public ResponseEntity<Response<ArtifactViewV1>> restoreVersion(@PathVariable("runId") String runId,
                                                                    @PathVariable("artifactId") String artifactId,
                                                                    @PathVariable("versionId") String versionId) {
        return ResponseEntity.ok(success(
                artifactContentApplicationService.restoreVersion(runId, artifactId, versionId)));
    }

    private ResponseEntity<StreamingResponseBody> previewResponse(
            ArtifactContentAccessService.ArtifactPreview preview) {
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
                ? parseMediaType(preview.getMimeType())
                : new MediaType("text", "plain", StandardCharsets.UTF_8);
        return previewResponse(contentType,
                isSvg(preview.getDescriptor().getKind(), preview.getMimeType(), null)).body(body);
    }

    private ResponseEntity<StreamingResponseBody> downloadResponse(
            ArtifactContentAccessService.ArtifactDownload download) {
        MediaType mediaType = parseMediaType(download.getMimeType());
        StreamingResponseBody body = output -> {
            try (var input = download.getStream()) {
                input.transferTo(output);
            }
        };
        ResponseEntity.BodyBuilder response = ResponseEntity.ok().contentType(mediaType)
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename(safeFileName(download.getFileName()), StandardCharsets.UTF_8).build().toString())
                .header(HEADER_CONTENT_TYPE_OPTIONS, "nosniff");
        if (isSvg(null, download.getMimeType(), download.getFileName())) {
            response.header(HEADER_CONTENT_SECURITY_POLICY, SVG_CSP);
        }
        return response.body(body);
    }

    /**
     * SVG 一旦被顶层打开会在应用源执行脚本，因此预览必须带 CSP sandbox + nosniff；
     * 非 SVG 也加 nosniff，防止浏览器 MIME 嗅探。{@code <img>} 渲染不受这些响应头影响。
     */
    private ResponseEntity.BodyBuilder previewResponse(MediaType contentType, boolean svg) {
        ResponseEntity.BodyBuilder response = ResponseEntity.ok().contentType(contentType)
                .header(HEADER_CONTENT_TYPE_OPTIONS, "nosniff");
        if (svg) {
            response.header(HEADER_CONTENT_SECURITY_POLICY, SVG_CSP);
        }
        return response;
    }

    static boolean isSvg(String kind, String mimeType, String fileName) {
        if (ArtifactPreviewDescriptor.SVG_KIND.equals(kind)) {
            return true;
        }
        String mime = mimeType == null ? "" : mimeType.split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
        return SVG_MIME.equals(mime)
                || (fileName != null && fileName.toLowerCase(Locale.ROOT).endsWith(".svg"));
    }

    private MediaType parseMediaType(String value) {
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

    private <T> Response<T> success(T data) {
        return Response.<T>builder().code("0000").info("查询成功").data(data).build();
    }
}
