package com.flocier.application.agent.file;

import com.flocier.domain.agent.runtime.file.ConversationFileRepository;
import com.flocier.domain.agent.runtime.file.ConversationFileSession;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.UUID;

/**
 * Run 前文件会话的临时授权边界：服务端只保存令牌摘要，明文令牌仅在签发时返回。
 * 它保护文件入口和受控历史，不代表已有登录用户或多租户身份系统。
 */
@Service
public class ConversationFileSessionService {
    private final ConversationFileRepository repository;
    private final SecureRandom random = new SecureRandom();
    private final Duration lifetime;

    public ConversationFileSessionService(ConversationFileRepository repository,
                                          @Value("${conversation.files.session-lifetime-days:30}") long lifetimeDays) {
        if (lifetimeDays < 1 || lifetimeDays > 365) throw new IllegalArgumentException("文件会话有效期无效");
        this.repository = repository;
        this.lifetime = Duration.ofDays(lifetimeDays);
    }

    /** 签发独立于 Run 的会话 ID 和随机令牌，使用户可以先上传、后发送任务。 */
    public IssuedSession create() {
        String sessionId = UUID.randomUUID().toString();
        byte[] secret = new byte[32];
        random.nextBytes(secret);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(secret);
        Instant now = Instant.now();
        Instant expiresAt = now.plus(lifetime);
        repository.createSession(new ConversationFileSession(sessionId, hash(token), now, expiresAt));
        return new IssuedSession(sessionId, token, expiresAt);
    }

    /** 核对令牌摘要和有效期；sessionId 本身不是文件访问凭据。 */
    public void requireAccess(String sessionId, String token) {
        if (sessionId == null || sessionId.isBlank() || token == null || token.isBlank()) {
            throw new ConversationFileAccessException("FILE_SESSION_FORBIDDEN");
        }
        ConversationFileSession session = repository.findSession(sessionId)
                .orElseThrow(() -> new ConversationFileAccessException("FILE_SESSION_FORBIDDEN"));
        byte[] expected = session.tokenHash().getBytes(StandardCharsets.US_ASCII);
        byte[] actual = hash(token).getBytes(StandardCharsets.US_ASCII);
        if (session.expiresAt() == null || !Instant.now().isBefore(session.expiresAt())
                || !MessageDigest.isEqual(expected, actual)) {
            throw new ConversationFileAccessException("FILE_SESSION_FORBIDDEN");
        }
    }

    /** 新文件会话的所有 Run 均需令牌；没有文件会话记录的旧纯文本 Run 仍可发送。 */
    public void requireForRun(String sessionId, String token, boolean hasFiles) {
        if (hasFiles || repository.findSession(sessionId).isPresent()) requireAccess(sessionId, token);
    }

    private String hash(String token) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 unavailable", exception);
        }
    }

    public record IssuedSession(String sessionId, String token, Instant expiresAt) {
    }
}
