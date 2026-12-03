package com.flocier.infrastructure.adapter.repository.inmemory;

import com.flocier.domain.agent.file.ConversationFileLibraryQuery;
import com.flocier.domain.agent.file.ConversationFileLibraryRepository;
import com.flocier.domain.agent.file.ConversationFileRecord;
import com.flocier.domain.agent.file.ConversationFileRepository;
import com.flocier.domain.agent.file.ConversationFileSession;
import com.flocier.domain.agent.file.ConversationFileUsage;
import com.flocier.types.auth.OwnershipPolicy;
import com.flocier.types.auth.UserRole;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

/** 内存模式下的会话文件仓储；与 MySQL 适配器保持相同的名额和状态语义。 */
@Repository
@ConditionalOnProperty(prefix = "ledger.persistence", name = "type", havingValue = "memory", matchIfMissing = true)
public class InMemoryConversationFileRepository implements ConversationFileRepository,
        ConversationFileLibraryRepository {
    private final ConcurrentHashMap<String, ConversationFileSession> sessions = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, ConversationFileRecord> files = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Integer> fileSlots = new ConcurrentHashMap<>();

    @Override
    public void createSession(ConversationFileSession session) {
        if (sessions.putIfAbsent(session.sessionId(), session) != null) {
            throw new IllegalStateException("文件会话已存在");
        }
    }

    @Override
    public Optional<ConversationFileSession> findSession(String sessionId) {
        return Optional.ofNullable(sessions.get(sessionId));
    }

    @Override
    public Optional<ConversationFileSession> findSessionWithLifecycle(String sessionId) {
        return findSession(sessionId);
    }

    @Override
    public void markSessionDeleted(String sessionId, Instant deletedAt) {
        sessions.computeIfPresent(sessionId, (id, session) -> new ConversationFileSession(session.sessionId(),
                session.tokenHash(), session.createdAt(), session.expiresAt(), session.userId(), deletedAt));
    }

    @Override
    public boolean reserveFileSlot(String sessionId, int limit) {
        if (!sessions.containsKey(sessionId)) return false;
        boolean[] reserved = {false};
        fileSlots.compute(sessionId, (id, current) -> {
            int count = current == null ? 0 : current;
            if (count >= limit) return count;
            reserved[0] = true;
            return count + 1;
        });
        return reserved[0];
    }

    @Override
    public void releaseFileSlot(String sessionId) {
        fileSlots.compute(sessionId, (id, current) -> {
            if (current == null || current <= 0) throw new IllegalStateException("会话文件名额释放失败");
            return current - 1;
        });
    }

    @Override
    public void save(ConversationFileRecord file) {
        if (!sessions.containsKey(file.sessionId()) || files.putIfAbsent(file.fileId(), file) != null) {
            throw new IllegalStateException("会话文件登记失败");
        }
    }

    @Override
    public Optional<ConversationFileRecord> findFile(String fileId) {
        return Optional.ofNullable(files.get(fileId));
    }

    @Override
    public List<ConversationFileRecord> listFiles(String sessionId) {
        return files.values().stream().filter(file -> sessionId.equals(file.sessionId()))
                .sorted(Comparator.comparing(ConversationFileRecord::createdAt)
                        .thenComparing(ConversationFileRecord::fileId)).toList();
    }

    @Override
    public List<ConversationFileRecord> findPage(ConversationFileLibraryQuery query) {
        UserRole role = query.admin() ? UserRole.ADMIN : UserRole.USER;
        return files.values().stream()
                .filter(file -> !"REMOVED".equals(file.status()))
                .filter(file -> sessionOwned(file.sessionId(), query, role))
                .filter(file -> query.sessionId() == null || query.sessionId().isBlank()
                        || query.sessionId().equals(file.sessionId()))
                .filter(file -> matchesKeyword(file, query.keyword()))
                .filter(file -> afterCursor(file, query.cursorCreatedAt(), query.cursorFileId()))
                .sorted(Comparator.comparing(ConversationFileRecord::createdAt).reversed()
                        .thenComparing(ConversationFileRecord::fileId, Comparator.reverseOrder()))
                .limit(Math.max(1, query.limit()))
                .collect(ArrayList::new, ArrayList::add, ArrayList::addAll);
    }

    @Override
    public ConversationFileUsage usage(String userId, boolean admin, boolean lifecycleEnabled) {
        UserRole role = admin ? UserRole.ADMIN : UserRole.USER;
        long count = 0;
        long bytes = 0;
        for (ConversationFileRecord file : files.values()) {
            if ("REMOVED".equals(file.status()) || !sessionOwned(file.sessionId(), userId, role, lifecycleEnabled)) {
                continue;
            }
            count++;
            bytes += file.fileSize();
        }
        return new ConversationFileUsage(count, bytes);
    }

    private boolean sessionOwned(String sessionId, ConversationFileLibraryQuery query, UserRole role) {
        return sessionOwned(sessionId, query.userId(), role, query.lifecycleEnabled());
    }

    private boolean sessionOwned(String sessionId, String userId, UserRole role, boolean lifecycleEnabled) {
        ConversationFileSession session = sessions.get(sessionId);
        if (session == null || (lifecycleEnabled && session.deletedAt() != null)) {
            return false;
        }
        return OwnershipPolicy.canAccess(userId, role, session.userId());
    }

    private boolean matchesKeyword(ConversationFileRecord file, String keyword) {
        if (keyword == null || keyword.isBlank()) {
            return true;
        }
        return file.displayName() != null
                && file.displayName().toLowerCase(Locale.ROOT).contains(keyword.toLowerCase(Locale.ROOT));
    }

    private boolean afterCursor(ConversationFileRecord file, Instant cursorAt, String cursorId) {
        if (cursorAt == null) {
            return true;
        }
        int byTime = file.createdAt().compareTo(cursorAt);
        return byTime < 0 || (byTime == 0 && cursorId != null && file.fileId().compareTo(cursorId) < 0);
    }

    @Override
    public boolean changeStatus(String fileId, String expectedStatus, String status, Instant removedAt) {
        boolean[] changed = {false};
        files.computeIfPresent(fileId, (id, file) -> {
            if (!expectedStatus.equals(file.status())) return file;
            changed[0] = true;
            return new ConversationFileRecord(file.fileId(), file.sessionId(), file.displayName(), file.mimeType(),
                    file.fileSize(), file.fileHash(), file.storageType(), file.storageKey(), status, file.createdAt(), removedAt);
        });
        return changed[0];
    }
}
