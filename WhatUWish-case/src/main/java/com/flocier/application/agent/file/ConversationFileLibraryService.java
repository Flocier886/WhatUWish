package com.flocier.application.agent.file;

import com.flocier.application.agent.library.LibraryCursor;
import com.flocier.domain.agent.file.ConversationFileLibraryQuery;
import com.flocier.domain.agent.file.ConversationFileLibraryRepository;
import com.flocier.domain.agent.file.ConversationFilePolicy;
import com.flocier.domain.agent.file.ConversationFileRecord;
import com.flocier.domain.agent.file.ConversationFileRepository;
import com.flocier.domain.agent.file.ConversationFileSession;
import com.flocier.domain.agent.file.ConversationFileUsage;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.OwnershipPolicy;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.exception.AuthorizationException;
import com.flocier.types.exception.BadRequestException;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Optional;

/**
 * 跨会话文件库应用服务：只返回安全元数据，不读取对象内容、不暴露 storageKey。
 */
@Service
public class ConversationFileLibraryService {

    private static final int DEFAULT_LIMIT = 20;
    private static final int MAX_LIMIT = 50;

    private final ConversationFileLibraryRepository libraryRepository;
    private final ConversationFileRepository conversationFileRepository;
    private final int maxFileBytes;
    private final int maxFilesPerSession;
    private final boolean lifecycleEnabled;

    public ConversationFileLibraryService(ConversationFileLibraryRepository libraryRepository,
                                          ConversationFileRepository conversationFileRepository,
                                          @Value("${conversation.files.max-file-bytes:33554432}") int maxFileBytes,
                                          @Value("${conversation.files.max-files-per-session:50}") int maxFilesPerSession,
                                          @Value("${session.lifecycle.enabled:false}") boolean lifecycleEnabled) {
        this.libraryRepository = libraryRepository;
        this.conversationFileRepository = conversationFileRepository;
        this.maxFileBytes = maxFileBytes;
        this.maxFilesPerSession = maxFilesPerSession;
        this.lifecycleEnabled = lifecycleEnabled;
    }

    public ConversationFileLibraryPage list(String cursor, String limit, String sessionId, String query) {
        AuthenticatedUser user = UserRequestContext.require();
        int pageSize = parseLimit(limit);
        LibraryCursor.Cursor decoded = LibraryCursor.decode(cursor);
        String normalizedSession = StringUtils.trimToNull(sessionId);
        if (normalizedSession != null) {
            requireOwnedSession(user, normalizedSession);
        }
        ConversationFileLibraryQuery condition = new ConversationFileLibraryQuery(user.getUserId(),
                user.getRole().isAdmin(), normalizedSession, StringUtils.trimToNull(query),
                decoded == null ? null : decoded.at(), decoded == null ? null : decoded.id(),
                pageSize + 1, lifecycleEnabled);
        List<ConversationFileRecord> rows = libraryRepository.findPage(condition);
        boolean hasMore = rows.size() > pageSize;
        List<ConversationFileRecord> page = hasMore ? rows.subList(0, pageSize) : rows;
        List<ConversationFileView> items = page.stream().map(this::view).toList();
        String nextCursor = hasMore && !page.isEmpty()
                ? LibraryCursor.encode(page.get(page.size() - 1).createdAt(),
                        page.get(page.size() - 1).fileId())
                : null;
        return new ConversationFileLibraryPage(items, nextCursor);
    }

    public ConversationFileQuota quota() {
        AuthenticatedUser user = UserRequestContext.require();
        ConversationFileUsage usage = libraryRepository.usage(user.getUserId(), user.getRole().isAdmin(),
                lifecycleEnabled);
        return new ConversationFileQuota(usage.usedBytes(), usage.usedFiles(), maxFileBytes, maxFilesPerSession);
    }

    /** 列表筛选只接受当前用户自己的、未删除的文件会话；其余统一 403。 */
    private void requireOwnedSession(AuthenticatedUser user, String sessionId) {
        Optional<ConversationFileSession> found = lifecycleEnabled
                ? conversationFileRepository.findSessionWithLifecycle(sessionId)
                : conversationFileRepository.findSession(sessionId);
        ConversationFileSession session = found.orElse(null);
        if (session == null || (lifecycleEnabled && session.deletedAt() != null)
                || !OwnershipPolicy.canAccess(user.getUserId(), user.getRole(), session.userId())) {
            throw new AuthorizationException("FILE_SESSION_FORBIDDEN", "文件会话不存在或已被删除");
        }
    }

    private ConversationFileView view(ConversationFileRecord file) {
        return new ConversationFileView(file.fileId(), file.sessionId(), file.displayName(), file.mimeType(),
                file.fileSize(), file.status(), file.createdAt(),
                ConversationFilePolicy.previewDescriptor(file), file.ready());
    }

    private int parseLimit(String raw) {
        if (StringUtils.isBlank(raw)) {
            return DEFAULT_LIMIT;
        }
        try {
            int value = Integer.parseInt(raw.trim());
            if (value < 1 || value > MAX_LIMIT) {
                throw invalidLimit();
            }
            return value;
        } catch (NumberFormatException failure) {
            throw invalidLimit();
        }
    }

    private static BadRequestException invalidLimit() {
        return new BadRequestException("INVALID_LIMIT", "分页大小无效");
    }
}
