package com.flocier.test.trigger;

import com.flocier.application.agent.file.ConversationFileService;
import com.flocier.application.agent.file.ConversationFileSessionService;
import com.flocier.application.agent.file.WorkspaceArchiveApplicationService;
import com.flocier.application.agent.file.WorkspaceArchiveApplicationService.WorkspaceArchive;
import com.flocier.application.agent.file.WorkspaceArchiveLimitException;
import com.flocier.trigger.http.ApiExceptionHandler;
import com.flocier.trigger.http.ConversationFileController;
import com.flocier.types.file.exception.ConversationFileAccessException;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

import static org.hamcrest.Matchers.allOf;
import static org.hamcrest.Matchers.containsString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** 工作区下载：200 头/字节、空会话 204、归属失败 404、超限 413。 */
public class ConversationFileArchiveControllerTest {

    private WorkspaceArchiveApplicationService archives;
    private MockMvc mockMvc;
    private final List<Path> temporaryPaths = new ArrayList<>();

    @Before
    public void setUp() {
        archives = mock(WorkspaceArchiveApplicationService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(new ConversationFileController(
                        mock(ConversationFileSessionService.class),
                        mock(ConversationFileService.class),
                        archives))
                .setControllerAdvice(new ApiExceptionHandler())
                .build();
    }

    @After
    public void cleanup() {
        for (Path path : temporaryPaths) {
            try {
                Files.deleteIfExists(path);
            } catch (Exception ignored) {
                // 测试清理失败不影响断言结果。
            }
        }
    }

    @Test
    public void archiveStreamsZipWithAttachmentHeaders() throws Exception {
        byte[] bytes = "zip-bytes".getBytes(StandardCharsets.UTF_8);
        Path path = Files.createTempFile("archive-controller-", ".zip");
        temporaryPaths.add(path);
        Files.write(path, bytes);
        when(archives.archive("session-1")).thenReturn(
                new WorkspaceArchive(path, "workspace-session-1.zip", 1, 9, bytes.length));

        MvcResult started = mockMvc.perform(get("/api/v1/conversation-files/sessions/session-1/archive"))
                .andExpect(request().asyncStarted())
                .andReturn();

        mockMvc.perform(asyncDispatch(started))
                .andExpect(status().isOk())
                .andExpect(content().contentType("application/zip"))
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, allOf(
                        containsString("attachment"),
                        containsString("workspace-session-1.zip"))))
                .andExpect(content().bytes(bytes));
    }

    @Test
    public void emptySessionIs204() throws Exception {
        when(archives.archive("session-1")).thenReturn(WorkspaceArchive.empty("workspace-session-1.zip"));

        mockMvc.perform(get("/api/v1/conversation-files/sessions/session-1/archive"))
                .andExpect(status().isNoContent());
    }

    @Test
    public void crossUserOrUnknownSessionIs404() throws Exception {
        when(archives.archive("session-1"))
                .thenThrow(new ConversationFileAccessException("FILE_SESSION_FORBIDDEN"));

        mockMvc.perform(get("/api/v1/conversation-files/sessions/session-1/archive"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"));
    }

    @Test
    public void oversizedArchiveIs413WithStableCode() throws Exception {
        when(archives.archive("session-1")).thenThrow(new WorkspaceArchiveLimitException(
                WorkspaceArchiveApplicationService.CODE_TOTAL_TOO_LARGE, "工作区文件总量超过打包大小限制"));

        mockMvc.perform(get("/api/v1/conversation-files/sessions/session-1/archive"))
                .andExpect(status().isPayloadTooLarge())
                .andExpect(jsonPath("$.code").value(WorkspaceArchiveApplicationService.CODE_TOTAL_TOO_LARGE))
                .andExpect(jsonPath("$.error.code").value("FILE_TOO_LARGE"));
    }

    @Test
    public void oversizedSingleArchiveFileKeepsDual413Codes() throws Exception {
        when(archives.archive("session-1")).thenThrow(new WorkspaceArchiveLimitException(
                WorkspaceArchiveApplicationService.CODE_FILE_TOO_LARGE, "单个文件超过打包大小限制"));

        mockMvc.perform(get("/api/v1/conversation-files/sessions/session-1/archive"))
                .andExpect(status().isPayloadTooLarge())
                .andExpect(jsonPath("$.code").value(WorkspaceArchiveApplicationService.CODE_FILE_TOO_LARGE))
                .andExpect(jsonPath("$.error.code").value("FILE_TOO_LARGE"));
    }
}
