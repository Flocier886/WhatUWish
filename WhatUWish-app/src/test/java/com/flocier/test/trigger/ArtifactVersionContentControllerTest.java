package com.flocier.test.trigger;

import com.flocier.application.agent.artifact.ArtifactContentApplicationService;
import com.flocier.domain.agent.artifact.content.ArtifactContentAccessService;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor;
import com.flocier.domain.agent.artifact.view.ArtifactVersionListView;
import com.flocier.domain.agent.artifact.view.ArtifactVersionView;
import com.flocier.domain.agent.artifact.view.ArtifactViewV1;
import com.flocier.trigger.http.ApiExceptionHandler;
import com.flocier.trigger.http.ArtifactContentController;
import com.flocier.types.artifact.exception.ArtifactContentAccessException;
import com.flocier.types.artifact.model.ArtifactAccessState;
import org.junit.Before;
import org.junit.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** T-20261212-145：版本列表 / 历史预览下载 / 恢复路由、序列化与稳定错误码。 */
public class ArtifactVersionContentControllerTest {

    private static final String H1 = "1111aaaa1111";
    private static final String H3 = "3333cccc3333";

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
    public void versionsEndpointReturnsSafeOrderedList() throws Exception {
        when(service.versions("run-1", "artifact-1")).thenReturn(ArtifactVersionListView.builder()
                .artifactId("artifact-1")
                .currentVersionId("ver-cur-" + H3)
                .versionCount(3)
                .versions(List.of(
                        version("ver-1-" + H1, 1, false, 10L),
                        version("ver-2-2222bbbb2222", 2, false, 20L),
                        version("ver-cur-" + H3, 3, true, 30L)))
                .build());

        mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-1/versions"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"))
                .andExpect(jsonPath("$.data.artifactId").value("artifact-1"))
                .andExpect(jsonPath("$.data.versionCount").value(3))
                .andExpect(jsonPath("$.data.currentVersionId").value("ver-cur-" + H3))
                .andExpect(jsonPath("$.data.versions.length()").value(3))
                .andExpect(jsonPath("$.data.versions[0].versionId").value("ver-1-" + H1))
                .andExpect(jsonPath("$.data.versions[2].current").value(true))
                .andExpect(content().string(not(containsString("storageKey"))))
                .andExpect(content().string(not(containsString("private/"))));
    }

    @Test
    public void historicalPreviewAndDownloadStreamSelectedSnapshot() throws Exception {
        when(service.previewVersion("run-1", "artifact-1", "ver-1-" + H1)).thenReturn(
                ArtifactContentAccessService.ArtifactPreview.text(ArtifactPreviewDescriptor.markdownV1(), "# v1"));
        when(service.downloadVersion("run-1", "artifact-1", "ver-1-" + H1)).thenReturn(
                new ArtifactContentAccessService.ArtifactDownload("report.md", "text/markdown",
                        new ByteArrayInputStream("# v1".getBytes(StandardCharsets.UTF_8))));

        MvcResult preview = mockMvc.perform(
                        get("/api/v1/artifacts/runs/run-1/artifact-1/versions/ver-1-" + H1 + "/preview"))
                .andExpect(request().asyncStarted())
                .andReturn();
        mockMvc.perform(asyncDispatch(preview))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(content().string("# v1"));

        MvcResult download = mockMvc.perform(
                        get("/api/v1/artifacts/runs/run-1/artifact-1/versions/ver-1-" + H1 + "/download"))
                .andExpect(request().asyncStarted())
                .andReturn();
        mockMvc.perform(asyncDispatch(download))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Disposition", containsString("attachment")))
                .andExpect(content().bytes("# v1".getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    public void historicalSvgKeepsCspSandboxAndNosniff() throws Exception {
        byte[] svg = "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>".getBytes(StandardCharsets.UTF_8);
        when(service.previewVersion("run-1", "artifact-svg", "ver-1-" + H1)).thenReturn(
                ArtifactContentAccessService.ArtifactPreview.binary(ArtifactPreviewDescriptor.svgV1(),
                        "image/svg+xml", new ByteArrayInputStream(svg)));

        MvcResult result = mockMvc.perform(
                        get("/api/v1/artifacts/runs/run-1/artifact-svg/versions/ver-1-" + H1 + "/preview"))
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
    public void restoreReturnsUpdatedView() throws Exception {
        ArtifactViewV1 restored = ArtifactViewV1.builder()
                .artifactId("artifact-1")
                .versionCount(4)
                .currentVersionId("ver-cur-" + H1)
                .versions(List.of(version("ver-cur-" + H1, 4, true, 10L)))
                .build();
        when(service.restoreVersion("run-1", "artifact-1", "ver-1-" + H1)).thenReturn(restored);

        mockMvc.perform(post("/api/v1/artifacts/runs/run-1/artifact-1/versions/ver-1-" + H1 + "/restore"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.versionCount").value(4))
                .andExpect(jsonPath("$.data.currentVersionId").value("ver-cur-" + H1))
                .andExpect(jsonPath("$.data.versions[0].current").value(true));
    }

    @Test
    public void unknownStaleAndCrossUserMapToStableHttpCodes() throws Exception {
        when(service.previewVersion("run-1", "artifact-1", "ver-99-" + H1))
                .thenThrow(new ArtifactContentAccessException(ArtifactAccessState.NOT_FOUND, "VERSION_NOT_FOUND"));
        when(service.downloadVersion("run-1", "artifact-1", "ver-1-2222bbbb2222"))
                .thenThrow(new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE, "VERSION_STALE"));
        when(service.restoreVersion("run-1", "artifact-1", "ver-cur-2222bbbb2222"))
                .thenThrow(new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE, "VERSION_STALE"));
        when(service.versions("run-1", "artifact-1"))
                .thenThrow(new ArtifactContentAccessException(ArtifactAccessState.FORBIDDEN));

        mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-1/versions/ver-99-" + H1 + "/preview"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("VERSION_NOT_FOUND"));

        mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-1/versions/ver-1-2222bbbb2222/download"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("VERSION_STALE"));

        mockMvc.perform(post("/api/v1/artifacts/runs/run-1/artifact-1/versions/ver-cur-2222bbbb2222/restore"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("VERSION_STALE"));

        mockMvc.perform(get("/api/v1/artifacts/runs/run-1/artifact-1/versions"))
                .andExpect(status().isNotFound())
                .andExpect(content().string(not(containsString("storageKey"))));
    }

    private ArtifactVersionView version(String versionId, int index, boolean current, Long size) {
        return ArtifactVersionView.builder()
                .versionId(versionId)
                .index(index)
                .createdAt("2026-12-0" + index + "T00:00:00Z")
                .size(size)
                .current(current)
                .build();
    }
}
