package com.flocier.application.agent.image;

import com.flocier.application.agent.file.ConversationFileSessionService;
import com.flocier.application.agent.image.result.ImageWorkbenchCancelResultView;
import com.flocier.domain.agent.image.cancel.ImageWorkbenchCancellationHandle;
import com.flocier.domain.agent.image.cancel.ImageWorkbenchCancellationRegistry;
import com.flocier.domain.agent.image.model.ImageWorkbenchStatuses;
import com.flocier.domain.agent.ledger.adapter.repository.rich.imagegeneration.IImageGenerationExecutionRepository;
import com.flocier.domain.agent.ledger.model.entity.rich.imagegeneration.ImageGenerationExecutionEntity;
import com.flocier.domain.agent.ledger.model.entity.rich.imagegeneration.ImageGenerationExecutionSource;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import com.flocier.types.file.exception.ConversationFileAccessException;
import java.util.Optional;
import lombok.RequiredArgsConstructor;
import org.apache.commons.lang3.StringUtils;
import org.springframework.stereotype.Service;

/**
 * 停止本人图片工作台的生成执行。
 *
 * <p>与 Run 取消语义对齐：只允许执行归属会话的用户取消；不存在、跨用户、已删除会话
 * 以及非工作台来源执行统一 404。已终态返回 {@code accepted=false} 幂等结果；
 * 仍在执行返回 {@code accepted=true} 且 {@code status=cancelling}；执行仍非终态但
 * 进程内无活跃令牌（重启/孤儿记录）显式抛出不可取消冲突。</p>
 */
@Service
@RequiredArgsConstructor
public class ImageWorkbenchCancellationService {

    private final IImageGenerationExecutionRepository executionRepository;
    private final ConversationFileSessionService fileSessions;
    private final ImageWorkbenchCancellationRegistry cancellationRegistry;

    public ImageWorkbenchCancelResultView cancel(String executionId) {
        if (StringUtils.isBlank(executionId)) {
            throw notFound();
        }
        String id = executionId.trim();
        ImageGenerationExecutionEntity execution = executionRepository.findByImageGenerationExecutionId(id)
                .filter(value -> ImageGenerationExecutionSource.WORKBENCH.equals(value.getExecutionSource()))
                .orElseThrow(this::notFound);
        requireOwnedSession(execution.getSessionId());

        String status = ImageWorkbenchStatuses.normalize(execution.getStatus());
        if (ImageWorkbenchStatuses.isTerminal(status)) {
            return view(id, status, false);
        }
        Optional<ImageWorkbenchCancellationHandle> handle = cancellationRegistry.find(id);
        if (handle.isPresent()) {
            ImageWorkbenchCancellationHandle active = handle.get();
            // 首次受理与重复取消都保持 accepted=true 的 cancelling；不会触发第二次取消信号。
            if (active.requestCancel() || active.isCancelling()) {
                return view(id, ImageWorkbenchStatuses.CANCELLING, true);
            }
            String terminal = active.getTerminalStatus();
            if (terminal != null) {
                return view(id, terminal, false);
            }
        }
        // worker 可能恰好在读写之间自然结束；以最新持久化状态为准返回幂等终态，而不是误报 409。
        String latest = executionRepository.findByImageGenerationExecutionId(id)
                .map(ImageGenerationExecutionEntity::getStatus)
                .map(ImageWorkbenchStatuses::normalize)
                .orElseThrow(this::notFound);
        if (ImageWorkbenchStatuses.isTerminal(latest)) {
            return view(id, latest, false);
        }
        throw new ImageWorkbenchNotCancellableException(id);
    }

    /** 会话归属校验失败（跨用户/已删除/不存在）统一按执行不存在处理。 */
    private void requireOwnedSession(String sessionId) {
        if (StringUtils.isBlank(sessionId)) {
            throw notFound();
        }
        try {
            fileSessions.requireAccess(sessionId);
        } catch (ConversationFileAccessException | ResourceAccessDeniedException exception) {
            throw notFound();
        }
    }

    private ImageWorkbenchCancelResultView view(String executionId, String status, boolean accepted) {
        return ImageWorkbenchCancelResultView.builder()
                .executionId(executionId)
                .status(ImageWorkbenchStatuses.normalize(status))
                .accepted(accepted)
                .retryable(accepted)
                .build();
    }

    private ResourceAccessDeniedException notFound() {
        return new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "图片生成记录不存在或已被删除");
    }
}
