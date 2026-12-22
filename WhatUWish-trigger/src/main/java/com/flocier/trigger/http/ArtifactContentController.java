package com.flocier.trigger.http;

import com.flocier.api.response.Response;
import com.flocier.application.agent.artifact.ArtifactContentApplicationService;
import com.flocier.domain.agent.artifact.content.ArtifactContentAccessService;
import com.flocier.domain.agent.artifact.content.ArtifactContentEtag;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFile;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor;
import com.flocier.domain.agent.artifact.view.ArtifactVersionListView;
import com.flocier.domain.agent.artifact.view.ArtifactViewV1;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

import java.io.IOException;
import java.io.InputStream;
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
    static final String HEADER_ACCEPT_RANGES = HttpHeaders.ACCEPT_RANGES;
    static final String HEADER_CONTENT_RANGE = HttpHeaders.CONTENT_RANGE;
    static final String HEADER_IF_RANGE = "If-Range";
    /** 当前内容可变，必须每次向私有缓存重验证；历史快照按内容寻址可长期缓存。 */
    static final String CACHE_REVALIDATE = "private, no-cache";
    static final String CACHE_IMMUTABLE = "private, max-age=31536000, immutable";

    private static final ByteRange INVALID_RANGE = new ByteRange(-1L, -1L);

    private final ArtifactContentApplicationService artifactContentApplicationService;

    @GetMapping
    public ResponseEntity<Response<ArtifactDeliveryFile>> metadata(@PathVariable("runId") String runId,
                                                                    @PathVariable("artifactId") String artifactId) {
        return ResponseEntity.ok(success(artifactContentApplicationService.metadata(runId, artifactId)));
    }

    @RequestMapping(value = "/preview", method = {RequestMethod.GET, RequestMethod.HEAD})
    public ResponseEntity<StreamingResponseBody> preview(
            @PathVariable("runId") String runId,
            @PathVariable("artifactId") String artifactId,
            @RequestHeader(value = HttpHeaders.RANGE, required = false) String rangeHeader,
            @RequestHeader(value = HEADER_IF_RANGE, required = false) String ifRangeHeader,
            @RequestHeader(value = HttpHeaders.IF_NONE_MATCH, required = false) String ifNoneMatch,
            HttpServletRequest request) {
        ArtifactContentAccessService.ArtifactPreview preview = artifactContentApplicationService.preview(
                runId, artifactId);
        return deliver(previewDelivery(preview), rangeHeader, ifRangeHeader, ifNoneMatch, isHead(request),
                (offset, length) -> previewDelivery(artifactContentApplicationService.preview(
                        runId, artifactId, offset, length)));
    }

    @RequestMapping(value = "/download", method = {RequestMethod.GET, RequestMethod.HEAD})
    public ResponseEntity<StreamingResponseBody> download(
            @PathVariable("runId") String runId,
            @PathVariable("artifactId") String artifactId,
            @RequestHeader(value = HttpHeaders.RANGE, required = false) String rangeHeader,
            @RequestHeader(value = HEADER_IF_RANGE, required = false) String ifRangeHeader,
            @RequestHeader(value = HttpHeaders.IF_NONE_MATCH, required = false) String ifNoneMatch,
            HttpServletRequest request) {
        ArtifactContentAccessService.ArtifactDownload download = artifactContentApplicationService.download(
                runId, artifactId);
        return deliver(downloadDelivery(download), rangeHeader, ifRangeHeader, ifNoneMatch, isHead(request),
                (offset, length) -> downloadDelivery(artifactContentApplicationService.download(
                        runId, artifactId, offset, length)));
    }

    /** T-20261212-145：版本列表；不含 storageKey/hash。 */
    @GetMapping("/versions")
    public ResponseEntity<Response<ArtifactVersionListView>> versions(@PathVariable("runId") String runId,
                                                                      @PathVariable("artifactId") String artifactId) {
        return ResponseEntity.ok(success(artifactContentApplicationService.versions(runId, artifactId)));
    }

    @RequestMapping(value = "/versions/{versionId}/preview", method = {RequestMethod.GET, RequestMethod.HEAD})
    public ResponseEntity<StreamingResponseBody> previewVersion(
            @PathVariable("runId") String runId,
            @PathVariable("artifactId") String artifactId,
            @PathVariable("versionId") String versionId,
            @RequestHeader(value = HttpHeaders.RANGE, required = false) String rangeHeader,
            @RequestHeader(value = HEADER_IF_RANGE, required = false) String ifRangeHeader,
            @RequestHeader(value = HttpHeaders.IF_NONE_MATCH, required = false) String ifNoneMatch,
            HttpServletRequest request) {
        ArtifactContentAccessService.ArtifactPreview preview = artifactContentApplicationService.previewVersion(
                runId, artifactId, versionId);
        return deliver(previewDelivery(preview), rangeHeader, ifRangeHeader, ifNoneMatch, isHead(request),
                (offset, length) -> previewDelivery(artifactContentApplicationService.previewVersion(
                        runId, artifactId, versionId, offset, length)));
    }

    @RequestMapping(value = "/versions/{versionId}/download", method = {RequestMethod.GET, RequestMethod.HEAD})
    public ResponseEntity<StreamingResponseBody> downloadVersion(
            @PathVariable("runId") String runId,
            @PathVariable("artifactId") String artifactId,
            @PathVariable("versionId") String versionId,
            @RequestHeader(value = HttpHeaders.RANGE, required = false) String rangeHeader,
            @RequestHeader(value = HEADER_IF_RANGE, required = false) String ifRangeHeader,
            @RequestHeader(value = HttpHeaders.IF_NONE_MATCH, required = false) String ifNoneMatch,
            HttpServletRequest request) {
        ArtifactContentAccessService.ArtifactDownload download = artifactContentApplicationService.downloadVersion(
                runId, artifactId, versionId);
        return deliver(downloadDelivery(download), rangeHeader, ifRangeHeader, ifNoneMatch, isHead(request),
                (offset, length) -> downloadDelivery(artifactContentApplicationService.downloadVersion(
                        runId, artifactId, versionId, offset, length)));
    }

    /** 恢复成功返回更新后的受控视图；前端据此刷新版本列表与预览。 */
    @PostMapping("/versions/{versionId}/restore")
    public ResponseEntity<Response<ArtifactViewV1>> restoreVersion(@PathVariable("runId") String runId,
                                                                    @PathVariable("artifactId") String artifactId,
                                                                    @PathVariable("versionId") String versionId) {
        return ResponseEntity.ok(success(
                artifactContentApplicationService.restoreVersion(runId, artifactId, versionId)));
    }

    /**
     * 统一构造场景：条件请求 → If-Range → Range → HEAD → 正常/区间正文。
     * HEAD/304/416 都不执行正文流，避免为了响应头读取整个对象。
     *
     * <p>If-Range 使用强 ETag 比较：仅当值与当前强 ETag 完全一致时才应用 Range；
     * 不匹配（含弱 ETag、HTTP-date，当前不提供 Last-Modified）时忽略 Range 回 200 全量。</p>
     */
    private ResponseEntity<StreamingResponseBody> deliver(Delivery delivery, String rangeHeader,
                                                          String ifRangeHeader, String ifNoneMatch, boolean head,
                                                          RangeLoader rangeLoader) {
        if (matchesEtag(ifNoneMatch, delivery.etag)) {
            closeQuietly(delivery.stream);
            return ResponseEntity.status(HttpStatus.NOT_MODIFIED)
                    .header(HttpHeaders.ETAG, delivery.etag)
                    .header(HttpHeaders.CACHE_CONTROL, delivery.cacheControl)
                    .header(HEADER_ACCEPT_RANGES, "bytes")
                    .build();
        }
        boolean rangeAllowed = matchesIfRange(ifRangeHeader, delivery.etag);
        ByteRange range = rangeAllowed && delivery.totalSize >= 0
                ? parseByteRange(rangeHeader, delivery.totalSize) : null;
        if (range == INVALID_RANGE) {
            closeQuietly(delivery.stream);
            return ResponseEntity.status(HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                    .header(HEADER_CONTENT_RANGE, "bytes */" + delivery.totalSize)
                    .header(HEADER_ACCEPT_RANGES, "bytes")
                    .header(HttpHeaders.ETAG, delivery.etag)
                    .header(HttpHeaders.CACHE_CONTROL, delivery.cacheControl)
                    .build();
        }
        if (head) {
            closeQuietly(delivery.stream);
            ResponseEntity.BodyBuilder response = commonHeaders(
                    range == null ? ResponseEntity.ok() : ResponseEntity.status(HttpStatus.PARTIAL_CONTENT), delivery);
            if (range != null) {
                response.header(HEADER_CONTENT_RANGE, contentRange(range, delivery.totalSize))
                        .header(HttpHeaders.CONTENT_LENGTH, Long.toString(range.length()));
            } else if (delivery.totalSize >= 0) {
                response.header(HttpHeaders.CONTENT_LENGTH, Long.toString(delivery.totalSize));
            }
            return response.build();
        }
        if (range != null) {
            closeQuietly(delivery.stream);
            Delivery ranged = rangeLoader.load(range.start(), range.length());
            return commonHeaders(ResponseEntity.status(HttpStatus.PARTIAL_CONTENT), delivery)
                    .header(HEADER_CONTENT_RANGE, contentRange(range, delivery.totalSize))
                    .header(HttpHeaders.CONTENT_LENGTH, Long.toString(range.length()))
                    .body(body(ranged.stream, ranged.text));
        }
        ResponseEntity.BodyBuilder response = commonHeaders(ResponseEntity.ok(), delivery);
        if (delivery.totalSize >= 0) {
            response.header(HttpHeaders.CONTENT_LENGTH, Long.toString(delivery.totalSize));
        }
        return response.body(body(delivery.stream, delivery.text));
    }

    private ResponseEntity.BodyBuilder commonHeaders(ResponseEntity.BodyBuilder response, Delivery delivery) {
        response.contentType(delivery.contentType)
                .header(HEADER_CONTENT_TYPE_OPTIONS, "nosniff")
                .header(HEADER_ACCEPT_RANGES, "bytes")
                .header(HttpHeaders.ETAG, delivery.etag)
                .header(HttpHeaders.CACHE_CONTROL, delivery.cacheControl);
        if (delivery.svg) {
            response.header(HEADER_CONTENT_SECURITY_POLICY, SVG_CSP);
        }
        if (delivery.fileName != null) {
            response.header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                    .filename(safeFileName(delivery.fileName), StandardCharsets.UTF_8).build().toString());
        }
        return response;
    }

    private Delivery previewDelivery(ArtifactContentAccessService.ArtifactPreview preview) {
        MediaType contentType = preview.isBinary()
                ? parseMediaType(preview.getMimeType())
                : new MediaType("text", "plain", StandardCharsets.UTF_8);
        // 文本预览直接写存储字节；不得 getText() 再编码，否则 Range 切断在多字节字符中间时会丢原始字节。
        byte[] text = preview.isBinary() ? null : preview.getBody();
        long size = preview.getSize();
        if (text != null && size < 0) {
            size = text.length;
        }
        return new Delivery(contentType,
                isSvg(preview.getDescriptor().getKind(), preview.getMimeType(), null),
                null, size, etagOf(preview.getEtag(), size, null),
                cacheControl(preview.isImmutable()),
                preview.isBinary() ? preview.getStream() : null, text);
    }

    private Delivery downloadDelivery(ArtifactContentAccessService.ArtifactDownload download) {
        String fileName = safeFileName(download.getFileName());
        long size = download.getSize();
        return new Delivery(parseMediaType(download.getMimeType()),
                isSvg(null, download.getMimeType(), download.getFileName()),
                fileName, size, etagOf(download.getEtag(), size, fileName),
                cacheControl(download.isImmutable()), download.getStream(), null);
    }

    private static String cacheControl(boolean immutable) {
        return immutable ? CACHE_IMMUTABLE : CACHE_REVALIDATE;
    }

    /** 服务端已生成强 ETag；测试/历史构造缺失时用长度 + 名称派生同一格式。 */
    private static String etagOf(String etag, long size, String fileName) {
        if (etag == null || etag.isBlank()) {
            return ArtifactContentEtag.strong(null, size, fileName);
        }
        return etag.startsWith("\"") && etag.endsWith("\"")
                ? etag : ArtifactContentEtag.strong(etag, size, fileName);
    }

    private StreamingResponseBody body(InputStream stream, byte[] text) {
        if (text != null) {
            return output -> output.write(text);
        }
        return output -> {
            try (var input = stream) {
                input.transferTo(output);
            }
        };
    }

    /**
     * 解析单区间 Range；未知单位、空值、多区间（含逗号）忽略（返回 null，回 200 全量），
     * 单区间格式非法或不可满足返回 INVALID_RANGE（416）。
     * 多区间采用保守兼容策略：不实现 multipart/byteranges，直接回退完整 200。
     */
    static ByteRange parseByteRange(String header, long total) {
        if (header == null || header.isBlank()) {
            return null;
        }
        String value = header.trim();
        if (!value.toLowerCase(Locale.ROOT).startsWith("bytes=")) {
            return null;
        }
        String spec = value.substring(6).trim();
        if (spec.isEmpty()) {
            return INVALID_RANGE;
        }
        if (spec.indexOf(',') >= 0) {
            // HTTP 允许服务器忽略 Range；多区间不拼接 multipart，直接回 200 完整内容。
            return null;
        }
        int dash = spec.indexOf('-');
        if (dash < 0) {
            return INVALID_RANGE;
        }
        String startText = spec.substring(0, dash).trim();
        String endText = spec.substring(dash + 1).trim();
        try {
            long start;
            long end;
            if (startText.isEmpty()) {
                long suffix = Long.parseLong(endText);
                if (suffix <= 0 || total <= 0) {
                    return INVALID_RANGE;
                }
                start = Math.max(0L, total - suffix);
                end = total - 1;
            } else {
                start = Long.parseLong(startText);
                if (start < 0 || start >= total) {
                    return INVALID_RANGE;
                }
                if (endText.isEmpty()) {
                    end = total - 1;
                } else {
                    end = Long.parseLong(endText);
                    if (end < start) {
                        return INVALID_RANGE;
                    }
                    end = Math.min(end, total - 1);
                }
            }
            return new ByteRange(start, end);
        } catch (NumberFormatException ignored) {
            return INVALID_RANGE;
        }
    }

    /** If-Range 仅接受与当前强 ETag 完全一致的强校验值；缺失返回 true，不匹配/弱值/日期均返回 false。 */
    static boolean matchesIfRange(String ifRange, String etag) {
        if (ifRange == null || ifRange.isBlank()) {
            return true;
        }
        if (etag == null) {
            return false;
        }
        String candidate = ifRange.trim();
        String current = etag.trim();
        if (current.startsWith("W/") || !current.startsWith("\"") || !candidate.startsWith("\"")) {
            return false;
        }
        return current.equals(candidate);
    }

    static boolean matchesEtag(String ifNoneMatch, String etag) {
        if (ifNoneMatch == null || ifNoneMatch.isBlank() || etag == null) {
            return false;
        }
        String normalized = etag.startsWith("W/") ? etag.substring(2).trim() : etag;
        for (String candidate : ifNoneMatch.split(",")) {
            String value = candidate.trim();
            if ("*".equals(value)) {
                return true;
            }
            if (value.startsWith("W/")) {
                value = value.substring(2).trim();
            }
            if (normalized.equals(value)) {
                return true;
            }
        }
        return false;
    }

    private static String contentRange(ByteRange range, long total) {
        return "bytes " + range.start() + "-" + range.end() + "/" + total;
    }

    private static void closeQuietly(InputStream stream) {
        if (stream == null) {
            return;
        }
        try {
            stream.close();
        } catch (IOException ignored) {
            // 条件请求/HEAD/416 不需要正文，关闭失败不影响响应头。
        }
    }

    private static boolean isHead(HttpServletRequest request) {
        return "HEAD".equalsIgnoreCase(request.getMethod());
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

    /** ResponseEntity 之外的响应事实；text 与 stream 二选一。 */
    private static final class Delivery {
        private final MediaType contentType;
        private final boolean svg;
        private final String fileName;
        private final long totalSize;
        private final String etag;
        private final String cacheControl;
        private final InputStream stream;
        private final byte[] text;

        private Delivery(MediaType contentType, boolean svg, String fileName, long totalSize, String etag,
                         String cacheControl, InputStream stream, byte[] text) {
            this.contentType = contentType;
            this.svg = svg;
            this.fileName = fileName;
            this.totalSize = totalSize;
            this.etag = etag;
            this.cacheControl = cacheControl;
            this.stream = stream;
            this.text = text;
        }
    }

    @FunctionalInterface
    private interface RangeLoader {
        Delivery load(long offset, long length);
    }

    static final class ByteRange {
        private final long start;
        private final long end;

        ByteRange(long start, long end) {
            this.start = start;
            this.end = end;
        }

        long start() {
            return start;
        }

        long end() {
            return end;
        }

        long length() {
            return end - start + 1;
        }
    }
}
