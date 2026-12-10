package com.flocier.test.trigger;

import com.flocier.application.agent.userinput.UserInputAnswerResultDTO;
import com.flocier.application.agent.userinput.UserInputApplicationService;
import com.flocier.domain.agent.runtime.userinput.UserInputAnswer;
import com.flocier.trigger.http.ApiExceptionHandler;
import com.flocier.trigger.http.RuntimeEventController;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import com.flocier.types.exception.BadRequestException;
import org.junit.Before;
import org.junit.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** 回答入口同时接受旧 {optionId,text} 与新 {answers}；跨用户 404、校验失败 400。 */
public class RunUserInputAnswerControllerTest {

    private UserInputApplicationService userInputApplicationService;
    private MockMvc mockMvc;

    @Before
    public void setUp() {
        userInputApplicationService = mock(UserInputApplicationService.class);
        RuntimeEventController controller = new RuntimeEventController();
        ReflectionTestUtils.setField(controller, "userInputApplicationService", userInputApplicationService);
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new ApiExceptionHandler())
                .build();
    }

    @Test
    public void legacyOptionShapeStillWorks() throws Exception {
        when(userInputApplicationService.answer(eq("session-1"), eq("ui_1"), any()))
                .thenReturn(new UserInputAnswerResultDTO("ui_1", "ANSWERED", "resume_1"));

        mockMvc.perform(post("/api/v1/runtime-events/sessions/session-1/user-inputs/ui_1/answer")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"optionId\":\"opt_1\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"))
                .andExpect(jsonPath("$.data.status").value("ANSWERED"))
                .andExpect(jsonPath("$.data.resumeRequestId").value("resume_1"));

        ArgumentCaptor<com.flocier.application.agent.userinput.UserInputAnswerCommand> captor =
                ArgumentCaptor.forClass(com.flocier.application.agent.userinput.UserInputAnswerCommand.class);
        verify(userInputApplicationService).answer(eq("session-1"), eq("ui_1"), captor.capture());
        assertEquals("opt_1", captor.getValue().optionId());
        assertEquals(null, captor.getValue().answers());
    }

    @Test
    public void answersShapeMapsAllQuestions() throws Exception {
        when(userInputApplicationService.answer(eq("session-1"), eq("ui_2"), any()))
                .thenReturn(new UserInputAnswerResultDTO("ui_2", "ANSWERED", "resume_2"));

        mockMvc.perform(post("/api/v1/runtime-events/sessions/session-1/user-inputs/ui_2/answer")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"answers\":["
                                + "{\"questionId\":\"q1\",\"optionIds\":[\"official\"]},"
                                + "{\"questionId\":\"q2\",\"text\":\"近 30 天\"},"
                                + "{\"questionId\":\"q3\",\"optionIds\":[\"md\",\"html\"],\"text\":\"都可\"}]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("ANSWERED"));

        ArgumentCaptor<com.flocier.application.agent.userinput.UserInputAnswerCommand> captor =
                ArgumentCaptor.forClass(com.flocier.application.agent.userinput.UserInputAnswerCommand.class);
        verify(userInputApplicationService).answer(eq("session-1"), eq("ui_2"), captor.capture());
        List<UserInputAnswer> answers = captor.getValue().answers();
        assertEquals(3, answers.size());
        assertEquals("q1", answers.get(0).questionId());
        assertEquals(List.of("official"), answers.get(0).optionIds());
        assertEquals("近 30 天", answers.get(1).text());
        assertEquals(List.of("md", "html"), answers.get(2).optionIds());
    }

    @Test
    public void crossUserOrMissingRequestIs404() throws Exception {
        when(userInputApplicationService.answer(eq("session-1"), eq("ui_1"), any()))
                .thenThrow(new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "问题不存在或已被删除"));

        mockMvc.perform(post("/api/v1/runtime-events/sessions/session-1/user-inputs/ui_1/answer")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"optionId\":\"opt_1\"}"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"));
    }

    @Test
    public void partialMultiAnswerIs400WithStableCode() throws Exception {
        when(userInputApplicationService.answer(eq("session-1"), eq("ui_2"), any()))
                .thenThrow(new BadRequestException("USER_INPUT_ANSWERS_COUNT_MISMATCH",
                        "请回答全部问题，且每个问题只回答一次"));

        mockMvc.perform(post("/api/v1/runtime-events/sessions/session-1/user-inputs/ui_2/answer")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"answers\":[{\"questionId\":\"q1\",\"optionIds\":[\"official\"]}]}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("USER_INPUT_ANSWERS_COUNT_MISMATCH"))
                .andExpect(jsonPath("$.error.code").value("VALIDATION_FAILED"));
    }
}
