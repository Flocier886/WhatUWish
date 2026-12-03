package com.flocier.trigger.http;

import com.flocier.api.response.Response;
import com.flocier.application.agent.file.ConversationFileLibraryPage;
import com.flocier.application.agent.file.ConversationFileLibraryService;
import com.flocier.application.agent.file.ConversationFileQuota;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 跨会话文件库 HTTP 边界；只返回安全元数据与配额。 */
@RestController
@RequestMapping("/api/v1/conversation-files")
@RequiredArgsConstructor
public class ConversationFileLibraryController {
    private final ConversationFileLibraryService conversationFileLibraryService;

    @GetMapping
    public Response<ConversationFileLibraryPage> list(
            @RequestParam(value = "cursor", required = false) String cursor,
            @RequestParam(value = "limit", required = false) String limit,
            @RequestParam(value = "sessionId", required = false) String sessionId,
            @RequestParam(value = "q", required = false) String query) {
        return success(conversationFileLibraryService.list(cursor, limit, sessionId, query));
    }

    @GetMapping("/quota")
    public Response<ConversationFileQuota> quota() {
        return success(conversationFileLibraryService.quota());
    }

    private <T> Response<T> success(T data) {
        return Response.<T>builder().code("0000").info("查询成功").data(data).build();
    }
}
