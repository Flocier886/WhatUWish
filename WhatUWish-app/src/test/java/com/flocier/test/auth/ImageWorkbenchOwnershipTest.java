package com.flocier.test.auth;

import com.flocier.application.agent.file.ConversationFileSessionService;
import com.flocier.application.agent.image.ImageWorkbenchApplicationService;
import com.flocier.application.agent.image.command.ImageWorkbenchCommand;
import com.flocier.domain.agent.image.model.ImageWorkbenchHistoryPage;
import com.flocier.domain.agent.image.model.ImageWorkbenchResult;
import com.flocier.domain.agent.image.service.ImageWorkbenchGenerationService;
import com.flocier.domain.agent.image.service.ImageWorkbenchHistoryService;
import com.flocier.types.file.exception.ConversationFileAccessException;
import org.junit.Assert;
import org.junit.Test;
import org.mockito.Mockito;

import java.util.List;

/**
 * 图片工作台以会话为边界：生成与历史必须先通过当前用户的文件会话归属校验，
 * 校验失败时不得触达领域生成或历史查询。
 */
public class ImageWorkbenchOwnershipTest {

    private final ImageWorkbenchGenerationService generation = Mockito.mock(ImageWorkbenchGenerationService.class);
    private final ImageWorkbenchHistoryService history = Mockito.mock(ImageWorkbenchHistoryService.class);
    private final ConversationFileSessionService fileSessions = Mockito.mock(ConversationFileSessionService.class);
    private final ImageWorkbenchApplicationService service =
            new ImageWorkbenchApplicationService(generation, history, fileSessions);

    @Test
    public void generateShouldRequireSessionAccessBeforeExecution() {
        Mockito.when(generation.execute(Mockito.any()))
                .thenReturn(ImageWorkbenchResult.builder().executionId("execution-1").build());

        service.generate(command("s-own"));

        Mockito.verify(fileSessions).requireAccess("s-own");
        Mockito.verify(generation).execute(Mockito.any());
    }

    @Test
    public void generateShouldNotExecuteWhenSessionIsForbidden() {
        Mockito.doThrow(new ConversationFileAccessException("FILE_SESSION_FORBIDDEN"))
                .when(fileSessions).requireAccess("s-other");

        try {
            service.generate(command("s-other"));
            Assert.fail("跨用户会话不应触达图片生成");
        } catch (ConversationFileAccessException expected) {
            Assert.assertEquals("FILE_SESSION_FORBIDDEN", expected.getCode());
        }
        Mockito.verifyNoInteractions(generation);
    }

    @Test
    public void historyShouldRequireSessionAccessBeforeQuery() {
        Mockito.when(history.query("s-own", 1, 12)).thenReturn(ImageWorkbenchHistoryPage.builder()
                .sessionId("s-own").pageNo(1).pageSize(12).items(List.of()).build());

        service.queryHistory("s-own", 1, 12);

        Mockito.verify(fileSessions).requireAccess("s-own");
        Mockito.verify(history).query("s-own", 1, 12);
    }

    @Test
    public void historyShouldNotQueryWhenSessionIsForbidden() {
        Mockito.doThrow(new ConversationFileAccessException("FILE_SESSION_FORBIDDEN"))
                .when(fileSessions).requireAccess("s-other");

        try {
            service.queryHistory("s-other", 1, 12);
            Assert.fail("跨用户会话不应触达工作台历史");
        } catch (ConversationFileAccessException expected) {
            Assert.assertEquals("FILE_SESSION_FORBIDDEN", expected.getCode());
        }
        Mockito.verifyNoInteractions(history);
    }

    private ImageWorkbenchCommand command(String sessionId) {
        return ImageWorkbenchCommand.builder()
                .sessionId(sessionId)
                .prompt("生成一张图")
                .build();
    }
}
