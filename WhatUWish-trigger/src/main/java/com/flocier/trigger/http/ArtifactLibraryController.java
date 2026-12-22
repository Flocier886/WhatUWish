package com.flocier.trigger.http;

import com.flocier.api.response.Response;
import com.flocier.application.agent.artifact.library.ArtifactBatchDeleteResult;
import com.flocier.application.agent.artifact.library.ArtifactBatchDownloadService;
import com.flocier.application.agent.artifact.library.ArtifactBatchLimitException;
import com.flocier.application.agent.artifact.library.ArtifactLibraryPage;
import com.flocier.application.agent.artifact.library.ArtifactLibraryService;
import com.flocier.domain.agent.artifact.view.ArtifactViewV1;
import com.flocier.trigger.http.support.ApiErrorResponses;
import com.flocier.types.exception.ApiErrorCode;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;

/**
 * 全局产物库 HTTP 边界：只输出 ArtifactViewV1，不暴露存储定位信息。
 *
 * <p>既有 run 作用域内容接口位于 {@link ArtifactContentController}，路径更具体，互不覆盖。</p>
 */
@RestController
@RequestMapping("/api/v1/artifacts")
@RequiredArgsConstructor
public class ArtifactLibraryController {
    private final ArtifactLibraryService artifactLibraryService;
    private final ArtifactBatchDownloadService artifactBatchDownloadService;

    @GetMapping
    public Response<ArtifactLibraryPage> list(@RequestParam(value = "cursor", required = false) String cursor,
                                              @RequestParam(value = "limit", required = false) String limit,
                                              @RequestParam(value = "type", required = false) String type,
                                              @RequestParam(value = "sessionId", required = false) String sessionId,
                                              @RequestParam(value = "q", required = false) String query,
                                              @RequestParam(value = "createdAfter", required = false) String createdAfter) {
        return success(artifactLibraryService.list(cursor, limit, type, sessionId, query, createdAfter));
    }

    @GetMapping("/{artifactId}")
    public Response<ArtifactViewV1> detail(@PathVariable("artifactId") String artifactId) {
        return success(artifactLibraryService.detail(artifactId));
    }

    /** 软删除成功返回 204；重复删除同样 204，不暴露记录是否曾经存在。 */
    @DeleteMapping("/{artifactId}")
    public ResponseEntity<Void> delete(@PathVariable("artifactId") String artifactId) {
        artifactLibraryService.delete(artifactId);
        return ResponseEntity.noContent().build();
    }

    /**
     * 批量软删除：200 + 逐项状态（DELETED / NOT_FOUND），部分失败不阻断其余项。
     * 请求最多 50 个非空 artifactId（去重保序）；非法请求统一 400。
     */
    @PostMapping("/batch-delete")
    public Response<ArtifactBatchDeleteResult> batchDelete(@RequestBody(required = false) ArtifactBatchRequest request) {
        return success(artifactLibraryService.deleteBatch(request == null ? null : request.artifactIds()));
    }

    /**
     * 批量下载：返回 application/zip。全部条目校验通过后才开始流式输出；
     * 任一不存在/无权 404，任一内容不可用 409，单文件/总量超限 413。
     */
    @PostMapping("/batch-download")
    public ResponseEntity<StreamingResponseBody> batchDownload(@RequestBody(required = false) ArtifactBatchRequest request) {
        ArtifactBatchDownloadService.ArtifactBatchArchive archive =
                artifactBatchDownloadService.archive(request == null ? null : request.artifactIds());
        StreamingResponseBody body = output -> {
            try (archive) {
                try {
                    Files.copy(archive.path(), output);
                } catch (IOException failure) {
                    throw failure;
                }
            }
        };
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType("application/zip"))
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename(archive.fileName(), StandardCharsets.UTF_8).build().toString())
                .header("X-Content-Type-Options", "nosniff")
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .contentLength(archive.archiveBytes())
                .body(body);
    }

    /** 打包超限在响应提交前收敛为 413；稳定业务码保留在顶层 code。 */
    @ExceptionHandler(ArtifactBatchLimitException.class)
    public ResponseEntity<Response<Void>> handleBatchLimit(ArtifactBatchLimitException exception) {
        return ApiErrorResponses.entity(ApiErrorCode.FILE_TOO_LARGE, exception.getCode(),
                exception.getMessage());
    }

    private <T> Response<T> success(T data) {
        return Response.<T>builder().code("0000").info("查询成功").data(data).build();
    }

    public record ArtifactBatchRequest(List<String> artifactIds) {
    }
}
