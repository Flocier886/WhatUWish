package com.flocier.application.agent.image;

import com.flocier.application.agent.file.ConversationFileSessionService;
import com.flocier.application.agent.image.command.ImageWorkbenchCommand;
import com.flocier.application.agent.image.mapper.ImageWorkbenchMapper;
import com.flocier.application.agent.image.result.ImageWorkbenchHistoryPageView;
import com.flocier.application.agent.image.result.ImageWorkbenchResultView;
import com.flocier.domain.agent.image.service.ImageWorkbenchGenerationService;
import com.flocier.domain.agent.image.service.ImageWorkbenchHistoryService;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

/**
 * 图片工作台的应用编排入口。
 *
 * <p>只负责把 trigger 的用例模型映射到领域命令、把领域结果映射为展示视图；
 * 上传校验、Artifact 登记、账本更新和 Python 执行全部委托给 domain。</p>
 */
@Service
@RequiredArgsConstructor
public class ImageWorkbenchApplicationService {

    private final ImageWorkbenchGenerationService generationService;
    private final ImageWorkbenchHistoryService historyService;
    private final ConversationFileSessionService fileSessions;

    /** 直接生成图片；不创建 Agent Run 或 Runtime Event。 */
    public ImageWorkbenchResultView generate(ImageWorkbenchCommand command) {
        fileSessions.requireAccess(command.getSessionId());
        return ImageWorkbenchMapper.toResultView(
                generationService.execute(ImageWorkbenchMapper.toDomainCommand(command)));
    }

    /** 按会话分页查询工作台创作历史。 */
    public ImageWorkbenchHistoryPageView queryHistory(String sessionId, Integer pageNo, Integer pageSize) {
        fileSessions.requireAccess(sessionId);
        return ImageWorkbenchMapper.toHistoryPageView(historyService.query(sessionId, pageNo, pageSize));
    }
}
