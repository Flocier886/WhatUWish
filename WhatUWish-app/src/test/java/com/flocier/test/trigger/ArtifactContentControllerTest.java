package com.flocier.test.trigger;

import com.flocier.application.agent.artifact.ArtifactContentApplicationService;
import com.flocier.types.artifact.model.ArtifactAccessState;
import com.flocier.types.artifact.exception.ArtifactContentAccessException;
import com.flocier.domain.agent.artifact.content.ArtifactContentAccessService;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFile;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor;
import com.flocier.trigger.http.ApiExceptionHandler;
import com.flocier.trigger.http.ArtifactContentController;
import org.junit.Before;
import org.junit.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.head;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

public class ArtifactContentControllerTest {
    private ArtifactContentApplicationService service;
    private MockMvc mockMvc;

    @Before
    public void setUp() {
        service = mock(ArtifactContentApplicationService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(new ArtifactContentController(service))
                .setControllerAdvice(new ApiExceptionHandler())
                .build();
    }

    @Test
    public void shouldReturnControlledMetadataWithoutStorageFields() throws Exception {
        when(service.metadata("run-1", "artifact-1")).thenReturn(new ArtifactDeliveryFile(
                "artifact-1", "run-1", "report.md", "report", "text/markdown", 128L,
                "safe summary", "deep_search_tool", ArtifactAccessState.AVAILABLE,
                ArtifactPreviewDescriptor.markdownV1(), true, true));

        mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.artifactId").value("artifact-1"))
                .andExpect(jsonPath("$.data.runId").value("run-1"))
                .andExpect(jsonPath("$.data.preview.kind").value("markdown"))
                .andExpect(jsonPath("$.data.preview.schemaVersion").value("v1"))
                .andExpect(jsonPath("$.data.previewSupported").value(true))
                .andExpect(jsonPath("$.data.downloadSupported").value(true))
                .andExpect(content().string(not(containsString("storageKey"))))
                .andExpect(content().string(not(containsString("storageRef"))))
                .andExpect(content().string(not(containsString("private/"))));
    }

    @Test
    public void shouldReturnPlainMarkdownPreview() throws Exception {
        when(service.preview("run-1", "artifact-1")).thenReturn(
                ArtifactContentAccessService.ArtifactPreview.text(ArtifactPreviewDescriptor.markdownV1(), "# Preview"));

        MvcResult result = mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-1/preview"))
                .andExpect(request().asyncStarted())
                .andReturn();

        mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(content().contentType("text/plain;charset=UTF-8"))
                .andExpect(content().string("# Preview"));
    }

    @Test
    public void shouldSandboxSvgPreviewAgainstTopLevelScriptExecution() throws Exception {
        byte[] svg = "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>".getBytes(StandardCharsets.UTF_8);
        when(service.preview("run-1", "artifact-svg")).thenReturn(
                ArtifactContentAccessService.ArtifactPreview.binary(ArtifactPreviewDescriptor.svgV1(),
                        "image/svg+xml", new ByteArrayInputStream(svg)));

        MvcResult result = mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-svg/preview"))
                .andExpect(request().asyncStarted())
                .andReturn();

        mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("Content-Security-Policy", containsString("default-src 'none'")))
                .andExpect(header().string("Content-Security-Policy", containsString("sandbox")))
                .andExpect(content().contentTypeCompatibleWith("image/svg+xml"))
                .andExpect(content().bytes(svg));
    }

    @Test
    public void shouldSandboxSvgDownloadAndKeepNosniffForOtherDownloads() throws Exception {
        byte[] svg = "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>".getBytes(StandardCharsets.UTF_8);
        when(service.download("run-1", "artifact-svg")).thenReturn(
                new ArtifactContentAccessService.ArtifactDownload("figure.svg", "image/svg+xml",
                        new ByteArrayInputStream(svg)));
        when(service.download("run-1", "artifact-md")).thenReturn(
                new ArtifactContentAccessService.ArtifactDownload("report.md", "text/markdown",
                        new ByteArrayInputStream("# report".getBytes(StandardCharsets.UTF_8))));

        MvcResult svgResult = mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-svg/download"))
                .andExpect(request().asyncStarted()).andReturn();
        mockMvc.perform(asyncDispatch(svgResult))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("Content-Security-Policy", containsString("sandbox")))
                .andExpect(content().contentTypeCompatibleWith("image/svg+xml"));

        MvcResult markdownResult = mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-md/download"))
                .andExpect(request().asyncStarted()).andReturn();
        mockMvc.perform(asyncDispatch(markdownResult))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().doesNotExist("Content-Security-Policy"));
    }

    @Test
    public void shouldStreamBinaryImagePreviewWithExactMimeType() throws Exception {
        byte[] png = new byte[] {(byte) 0x89, 0x50, 0x4E, 0x47};
        when(service.preview("run-1", "artifact-image")).thenReturn(
                ArtifactContentAccessService.ArtifactPreview.binary(ArtifactPreviewDescriptor.imageV1(), "image/png",
                        new ByteArrayInputStream(png)));

        MvcResult result = mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-image/preview"))
                .andExpect(request().asyncStarted())
                .andReturn();

        mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(content().contentTypeCompatibleWith("image/png"))
                .andExpect(content().bytes(png));
    }

    @Test
    public void shouldStreamOfficePreviewWithExactMimeType() throws Exception {
        byte[] office = new byte[]{'P', 'K', 3, 4, 1};
        String mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        when(service.preview("run-1", "artifact-docx")).thenReturn(
                ArtifactContentAccessService.ArtifactPreview.binary(ArtifactPreviewDescriptor.docxV1(), mime,
                        new ByteArrayInputStream(office)));

        MvcResult result = mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-docx/preview"))
                .andExpect(request().asyncStarted()).andReturn();

        mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(mime))
                .andExpect(content().bytes(office));
    }

    @Test
    public void shouldStreamAttachmentWithSanitizedFileName() throws Exception {
        byte[] content = "download-body".getBytes(StandardCharsets.UTF_8);
        when(service.download("run-1", "artifact-1")).thenReturn(
                new ArtifactContentAccessService.ArtifactDownload("report\r\nInjected.md", "text/markdown",
                        new ByteArrayInputStream(content)));

        MvcResult result = mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-1/download"))
                .andExpect(request().asyncStarted())
                .andReturn();

        mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Disposition", containsString("attachment")))
                .andExpect(header().string("Content-Disposition", not(containsString("Injected.md\r\n"))))
                .andExpect(content().contentTypeCompatibleWith("text/markdown"))
                .andExpect(content().bytes(content));
    }

    @Test
    public void shouldMapCrossRunDeletedMissingAndUnsupportedStatesWithoutDetails() throws Exception {
        when(service.metadata("run-other", "artifact-1"))
                .thenThrow(new ArtifactContentAccessException(ArtifactAccessState.NOT_FOUND));
        when(service.metadata("run-1", "deleted"))
                .thenThrow(new ArtifactContentAccessException(ArtifactAccessState.NOT_FOUND));
        when(service.metadata("run-1", "missing"))
                .thenReturn(new ArtifactDeliveryFile("missing", "run-1", "missing.md", "report",
                        "text/markdown", 10L, null, null, ArtifactAccessState.UNAVAILABLE, null, false, false));
        when(service.preview("run-1", "binary"))
                .thenThrow(new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE));

        mockMvc.perform(get("/api/v1/artifacts/runs/run-other/artifact-1"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"))
                .andExpect(content().string(not(containsString("run-1"))))
                .andExpect(content().string(not(containsString("storage"))));
        mockMvc.perform(get("/api/v1/artifacts/runs/run-1/deleted"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"));
        mockMvc.perform(get("/api/v1/artifacts/runs/run-1/missing"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.accessState").value("UNAVAILABLE"))
                .andExpect(jsonPath("$.data.previewSupported").value(false))
                .andExpect(jsonPath("$.data.downloadSupported").value(false));
        mockMvc.perform(get("/api/v1/artifacts/runs/run-1/binary/preview"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("UNAVAILABLE"))
                .andExpect(jsonPath("$.error.code").value("CONFLICT"))
                .andExpect(jsonPath("$.error.action").value("REFRESH"))
                .andExpect(content().string(not(containsString("private"))));
    }

    @Test
    public void shouldServeByteRangeWith206AndContentRange() throws Exception {
        byte[] content = "0123456789".getBytes(StandardCharsets.UTF_8);
        byte[] slice = "3456".getBytes(StandardCharsets.UTF_8);
        when(service.preview("run-1", "artifact-pdf")).thenReturn(
                ArtifactContentAccessService.ArtifactPreview.binary(ArtifactPreviewDescriptor.pdfV1(),
                        "application/pdf", new ByteArrayInputStream(content), content.length, "\"hash-pdf\"", false));
        when(service.preview("run-1", "artifact-pdf", 3L, 4L)).thenReturn(
                ArtifactContentAccessService.ArtifactPreview.binary(ArtifactPreviewDescriptor.pdfV1(),
                        "application/pdf", new ByteArrayInputStream(slice), content.length, "\"hash-pdf\"", false));

        MvcResult result = mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-pdf/preview")
                        .header(HttpHeaders.RANGE, "bytes=3-6"))
                .andExpect(request().asyncStarted()).andReturn();
        mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isPartialContent())
                .andExpect(header().string("Accept-Ranges", "bytes"))
                .andExpect(header().string("Content-Range", "bytes 3-6/10"))
                .andExpect(header().string("Content-Length", "4"))
                .andExpect(header().string("ETag", "\"hash-pdf\""))
                .andExpect(header().string("Cache-Control", "private, no-cache"))
                .andExpect(content().bytes(slice));
        assertNoLocator(result);
    }

    /**
     * T-20261213-162：文本 Range 正文来自原始字节 body，而不是 lossy getText() 重编码。
     * 16 字节区间恰好切在 UTF-8 多字节字符中间，旧实现会写出 ef bf bd 且长度漂移。
     */
    @Test
    public void shouldServeTextRangeAsRawBytesInsteadOfReencodedString() throws Exception {
        String content = "0123456789ab报告：Cute report 42\n";
        byte[] source = content.getBytes(StandardCharsets.UTF_8);
        byte[] slice = java.util.Arrays.copyOfRange(source, 0, 16);
        String lossy = new String(slice, StandardCharsets.UTF_8);
        assertTrue(lossy.contains("�"), "夹具必须切断在多字节字符中间，旧路径才会产生替换字符");

        when(service.preview("run-1", "artifact-text")).thenReturn(
                ArtifactContentAccessService.ArtifactPreview.text(ArtifactPreviewDescriptor.markdownV1(), content,
                        source, source.length, "\"hash-text\"", false));
        when(service.preview("run-1", "artifact-text", 0L, 16L)).thenReturn(
                ArtifactContentAccessService.ArtifactPreview.text(ArtifactPreviewDescriptor.markdownV1(), lossy,
                        slice, source.length, "\"hash-text\"", false));

        MvcResult result = mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-text/preview")
                        .header(HttpHeaders.RANGE, "bytes=0-15"))
                .andExpect(request().asyncStarted()).andReturn();
        mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isPartialContent())
                .andExpect(header().string("Content-Range", "bytes 0-15/" + source.length))
                .andExpect(header().string("Content-Length", "16"))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(content().contentType("text/plain;charset=UTF-8"))
                .andExpect(content().bytes(slice));
        assertNoLocator(result);
    }

    @Test
    public void shouldReturn304WithoutBodyAndCloseStream() throws Exception {
        byte[] content = "# report".getBytes(StandardCharsets.UTF_8);
        TrackingInputStream stream = new TrackingInputStream(content);
        when(service.download("run-1", "artifact-1")).thenReturn(
                new ArtifactContentAccessService.ArtifactDownload("report.md", "text/markdown", stream,
                        content.length, "\"hash-md\"", false));

        mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-1/download")
                        .header(HttpHeaders.IF_NONE_MATCH, "\"hash-md\""))
                .andExpect(status().isNotModified())
                .andExpect(header().string("ETag", "\"hash-md\""))
                .andExpect(header().string("Cache-Control", "private, no-cache"))
                .andExpect(header().string("Accept-Ranges", "bytes"))
                .andExpect(content().string(""));
        assertTrue(stream.closed);
        assertEquals(0, stream.reads);
    }

    @Test
    public void shouldReturn416WithUnsatisfiedContentRange() throws Exception {
        byte[] content = "0123456789".getBytes(StandardCharsets.UTF_8);
        when(service.download("run-1", "artifact-1")).thenReturn(
                new ArtifactContentAccessService.ArtifactDownload("report.bin", "application/octet-stream",
                        new ByteArrayInputStream(content), content.length, "\"hash-bin\"", false));

        mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-1/download")
                        .header(HttpHeaders.RANGE, "bytes=20-30"))
                .andExpect(status().isRequestedRangeNotSatisfiable())
                .andExpect(header().string("Content-Range", "bytes */10"))
                .andExpect(header().string("Accept-Ranges", "bytes"))
                .andExpect(header().string("ETag", "\"hash-bin\""));
    }

    @Test
    public void shouldAnswerHeadWithLengthWithoutReadingBody() throws Exception {
        TrackingInputStream stream = new TrackingInputStream(new byte[100]);
        when(service.download("run-1", "artifact-1")).thenReturn(
                new ArtifactContentAccessService.ArtifactDownload("report.bin", "application/octet-stream", stream,
                        100L, "\"hash-head\"", false));

        mockMvc.perform(head("/api/v1/artifacts/runs/run-1/artifact-1/download"))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Length", "100"))
                .andExpect(header().string("Accept-Ranges", "bytes"))
                .andExpect(header().string("ETag", "\"hash-head\""));
        assertTrue(stream.closed);
        assertEquals(0, stream.reads);
    }

    @Test
    public void shouldKeepSvgCspAndNosniffForRangedPreview() throws Exception {
        byte[] svg = "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>".getBytes(StandardCharsets.UTF_8);
        byte[] first = "<svg ".getBytes(StandardCharsets.UTF_8);
        when(service.preview("run-1", "artifact-svg")).thenReturn(
                ArtifactContentAccessService.ArtifactPreview.binary(ArtifactPreviewDescriptor.svgV1(),
                        "image/svg+xml", new ByteArrayInputStream(svg), svg.length, "\"hash-svg\"", false));
        when(service.preview("run-1", "artifact-svg", 0L, 5L)).thenReturn(
                ArtifactContentAccessService.ArtifactPreview.binary(ArtifactPreviewDescriptor.svgV1(),
                        "image/svg+xml", new ByteArrayInputStream(first), svg.length, "\"hash-svg\"", false));

        MvcResult result = mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-svg/preview")
                        .header(HttpHeaders.RANGE, "bytes=0-4"))
                .andExpect(request().asyncStarted()).andReturn();
        mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isPartialContent())
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("Content-Security-Policy", containsString("sandbox")))
                .andExpect(header().string("Content-Range", "bytes 0-4/" + svg.length))
                .andExpect(content().bytes(first));
        assertNoLocator(result);
    }

    @Test
    public void shouldCacheHistoricalVersionAsPrivateImmutable() throws Exception {
        String versionId = "ver-1-1111aaaa1111";
        byte[] content = "# v1".getBytes(StandardCharsets.UTF_8);
        when(service.previewVersion("run-1", "artifact-1", versionId)).thenReturn(
                ArtifactContentAccessService.ArtifactPreview.text(ArtifactPreviewDescriptor.markdownV1(), "# v1",
                        content.length, "\"hash-v1\"", true));

        MvcResult result = mockMvc.perform(get(
                        "/api/v1/artifacts/runs/run-1/artifact-1/versions/" + versionId + "/preview"))
                .andExpect(request().asyncStarted()).andReturn();
        mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "private, max-age=31536000, immutable"))
                .andExpect(header().string("ETag", "\"hash-v1\""))
                .andExpect(content().string("# v1"));
        assertNoLocator(result);
    }

    @Test
    public void shouldApplyRangeWhenIfRangeMatchesStrongEtag() throws Exception {
        byte[] content = "0123456789".getBytes(StandardCharsets.UTF_8);
        byte[] slice = "3456".getBytes(StandardCharsets.UTF_8);
        when(service.download("run-1", "artifact-bin")).thenReturn(
                new ArtifactContentAccessService.ArtifactDownload("report.bin", "application/octet-stream",
                        new ByteArrayInputStream(content), content.length, "\"hash-bin\"", false));
        when(service.download("run-1", "artifact-bin", 3L, 4L)).thenReturn(
                new ArtifactContentAccessService.ArtifactDownload("report.bin", "application/octet-stream",
                        new ByteArrayInputStream(slice), content.length, "\"hash-bin\"", false));

        MvcResult result = mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-bin/download")
                        .header(HttpHeaders.RANGE, "bytes=3-6")
                        .header("If-Range", "\"hash-bin\""))
                .andExpect(request().asyncStarted()).andReturn();

        mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isPartialContent())
                .andExpect(header().string("Content-Range", "bytes 3-6/10"))
                .andExpect(header().string("Content-Length", "4"))
                .andExpect(header().string("ETag", "\"hash-bin\""))
                .andExpect(content().bytes(slice));
    }

    @Test
    public void shouldIgnoreRangeAndReturnFull200WhenIfRangeDoesNotMatch() throws Exception {
        byte[] content = "0123456789".getBytes(StandardCharsets.UTF_8);
        when(service.download("run-1", "artifact-bin")).thenReturn(
                new ArtifactContentAccessService.ArtifactDownload("report.bin", "application/octet-stream",
                        new ByteArrayInputStream(content), content.length, "\"hash-bin\"", false));

        MvcResult result = mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-bin/download")
                        .header(HttpHeaders.RANGE, "bytes=3-6")
                        .header("If-Range", "\"stale-hash\""))
                .andExpect(request().asyncStarted()).andReturn();

        mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Length", "10"))
                .andExpect(header().doesNotExist("Content-Range"))
                .andExpect(header().string("ETag", "\"hash-bin\""))
                .andExpect(content().bytes(content));
    }

    @Test
    public void shouldTreatWeakIfRangeAsMismatchAndKeepIfNoneMatch304() throws Exception {
        byte[] content = "0123456789".getBytes(StandardCharsets.UTF_8);
        TrackingInputStream stream = new TrackingInputStream(content);
        when(service.download("run-1", "artifact-bin")).thenReturn(
                new ArtifactContentAccessService.ArtifactDownload("report.bin", "application/octet-stream", stream,
                        content.length, "\"hash-bin\"", false));

        MvcResult weak = mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-bin/download")
                        .header(HttpHeaders.RANGE, "bytes=0-3")
                        .header("If-Range", "W/\"hash-bin\""))
                .andExpect(request().asyncStarted()).andReturn();
        mockMvc.perform(asyncDispatch(weak))
                .andExpect(status().isOk())
                .andExpect(header().doesNotExist("Content-Range"))
                .andExpect(content().bytes(content));

        // 304 仍先于 If-Range/Range 判定，不因 If-Range 不匹配退回正文。
        TrackingInputStream notModifiedStream = new TrackingInputStream(content);
        when(service.download("run-1", "artifact-bin")).thenReturn(
                new ArtifactContentAccessService.ArtifactDownload("report.bin", "application/octet-stream",
                        notModifiedStream, content.length, "\"hash-bin\"", false));
        mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-bin/download")
                        .header(HttpHeaders.IF_NONE_MATCH, "\"hash-bin\"")
                        .header("If-Range", "\"stale-hash\"")
                        .header(HttpHeaders.RANGE, "bytes=3-6"))
                .andExpect(status().isNotModified())
                .andExpect(header().doesNotExist("Content-Range"))
                .andExpect(content().string(""));
        assertTrue(notModifiedStream.closed);
        assertEquals(0, notModifiedStream.reads);
    }

    @Test
    public void shouldIgnoreSatisfiableMultiRangeAndReturnFull200() throws Exception {
        byte[] content = "0123456789".getBytes(StandardCharsets.UTF_8);
        when(service.download("run-1", "artifact-bin")).thenAnswer(invocation ->
                new ArtifactContentAccessService.ArtifactDownload("report.bin", "application/octet-stream",
                        new ByteArrayInputStream(content), content.length, "\"hash-bin\"", false));

        MvcResult result = mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-bin/download")
                        .header(HttpHeaders.RANGE, "bytes=0-1,4-5"))
                .andExpect(request().asyncStarted()).andReturn();
        mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Length", "10"))
                .andExpect(header().doesNotExist("Content-Range"))
                .andExpect(content().bytes(content));

        // 多区间中混入非法片段同样忽略，不拼接 multipart。
        MvcResult malformedMulti = mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-bin/download")
                        .header(HttpHeaders.RANGE, "bytes=0-1,bad"))
                .andExpect(request().asyncStarted()).andReturn();
        mockMvc.perform(asyncDispatch(malformedMulti))
                .andExpect(status().isOk())
                .andExpect(header().doesNotExist("Content-Range"))
                .andExpect(content().bytes(content));
    }

    @Test
    public void shouldKeep416ForMalformedOrUnsatisfiableSingleRange() throws Exception {
        byte[] content = "0123456789".getBytes(StandardCharsets.UTF_8);
        when(service.download("run-1", "artifact-bin")).thenReturn(
                new ArtifactContentAccessService.ArtifactDownload("report.bin", "application/octet-stream",
                        new ByteArrayInputStream(content), content.length, "\"hash-bin\"", false));

        mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-bin/download")
                        .header(HttpHeaders.RANGE, "bytes=bad"))
                .andExpect(status().isRequestedRangeNotSatisfiable())
                .andExpect(header().string("Content-Range", "bytes */10"));
        mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-bin/download")
                        .header(HttpHeaders.RANGE, "bytes=20-30"))
                .andExpect(status().isRequestedRangeNotSatisfiable())
                .andExpect(header().string("Content-Range", "bytes */10"));
    }

    @Test
    public void shouldApplyIfRangeToHistoricalVersionDeliveryToo() throws Exception {
        String versionId = "ver-1-1111aaaa1111";
        byte[] content = "# v1".getBytes(StandardCharsets.UTF_8);
        when(service.previewVersion("run-1", "artifact-1", versionId)).thenReturn(
                ArtifactContentAccessService.ArtifactPreview.text(ArtifactPreviewDescriptor.markdownV1(), "# v1",
                        content.length, "\"hash-v1\"", true));

        MvcResult result = mockMvc.perform(get(
                        "/api/v1/artifacts/runs/run-1/artifact-1/versions/" + versionId + "/preview")
                        .header(HttpHeaders.RANGE, "bytes=0-1")
                        .header("If-Range", "\"different\""))
                .andExpect(request().asyncStarted()).andReturn();
        mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "private, max-age=31536000, immutable"))
                .andExpect(header().doesNotExist("Content-Range"))
                .andExpect(content().bytes(content));
    }

    private void assertNoLocator(MvcResult result) {
        for (String name : result.getResponse().getHeaderNames()) {
            String value = result.getResponse().getHeader(name);
            assertFalse(value != null && (value.contains("storageKey") || value.contains("storageRef")
                    || value.contains("private/") || value.contains("http://")), name + "=" + value);
        }
    }

    private static final class TrackingInputStream extends ByteArrayInputStream {
        private boolean closed;
        private int reads;

        private TrackingInputStream(byte[] content) {
            super(content);
        }

        @Override
        public synchronized int read() {
            reads++;
            return super.read();
        }

        @Override
        public synchronized int read(byte[] buffer, int offset, int length) {
            reads++;
            return super.read(buffer, offset, length);
        }

        @Override
        public void close() {
            closed = true;
        }
    }
}
