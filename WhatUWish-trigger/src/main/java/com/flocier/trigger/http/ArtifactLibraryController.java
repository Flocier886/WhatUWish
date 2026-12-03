package com.flocier.trigger.http;

import com.flocier.api.response.Response;
import com.flocier.application.agent.artifact.library.ArtifactLibraryPage;
import com.flocier.application.agent.artifact.library.ArtifactLibraryService;
import com.flocier.domain.agent.artifact.view.ArtifactViewV1;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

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

    @GetMapping
    public Response<ArtifactLibraryPage> list(@RequestParam(value = "cursor", required = false) String cursor,
                                              @RequestParam(value = "limit", required = false) String limit,
                                              @RequestParam(value = "type", required = false) String type,
                                              @RequestParam(value = "sessionId", required = false) String sessionId,
                                              @RequestParam(value = "q", required = false) String query) {
        return success(artifactLibraryService.list(cursor, limit, type, sessionId, query));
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

    private <T> Response<T> success(T data) {
        return Response.<T>builder().code("0000").info("查询成功").data(data).build();
    }
}
