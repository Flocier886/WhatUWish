package com.flocier.application.agent.auth;

import com.flocier.domain.user.adapter.repository.IUserAccountRepository;
import com.flocier.domain.user.adapter.repository.IUserAuthSessionRepository;
import com.flocier.domain.user.model.entity.UserAccount;
import com.flocier.domain.user.model.entity.UserAuthSession;
import com.flocier.domain.user.model.enums.UserAccountStatus;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.config.AuthProperties;
import com.flocier.types.auth.exception.AuthValidationException;
import com.flocier.types.auth.exception.AuthenticationException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.util.UUID;

/**
 * 注册、登录、刷新、登出、改密的统一编排。失败语义：
 * 登录与刷新不区分「账号不存在」与「凭据错误」；注册与参数错误返回明确但不敏感的提示。
 */
@Service
public class AuthApplicationService {

    private static final Logger log = LoggerFactory.getLogger(AuthApplicationService.class);

    private static final int MAX_LOGIN_NAME_LENGTH = 64;
    private static final int MAX_NICKNAME_LENGTH = 64;

    private final IUserAccountRepository accountRepository;
    private final IUserAuthSessionRepository sessionRepository;
    private final RefreshTokenService refreshTokenService;
    private final JwtTokenService jwtTokenService;
    private final PasswordPolicy passwordPolicy;
    private final AuthProperties authProperties;

    public AuthApplicationService(IUserAccountRepository accountRepository,
                                  IUserAuthSessionRepository sessionRepository,
                                  RefreshTokenService refreshTokenService,
                                  JwtTokenService jwtTokenService,
                                  PasswordPolicy passwordPolicy,
                                  AuthProperties authProperties) {
        this.accountRepository = accountRepository;
        this.sessionRepository = sessionRepository;
        this.refreshTokenService = refreshTokenService;
        this.jwtTokenService = jwtTokenService;
        this.passwordPolicy = passwordPolicy;
        this.authProperties = authProperties;
    }

    @Transactional
    public AuthTokenResult register(String loginName, String password, String nickname, ClientInfo client,
                                    Instant now) {
        if (!authProperties.getRegistration().isEnabled()) {
            throw new AuthValidationException("REGISTRATION_DISABLED", "当前环境未开放注册");
        }
        String normalizedLogin = validateLoginName(loginName);
        String normalizedNickname = StringUtils.hasText(nickname) ? nickname.trim() : null;
        if (normalizedNickname == null || normalizedNickname.length() > MAX_NICKNAME_LENGTH) {
            throw new AuthValidationException("NICKNAME_INVALID", "昵称不能为空且不得超过 64 个字符");
        }
        passwordPolicy.validate(normalizedLogin, password);
        if (accountRepository.existsByLoginName(normalizedLogin)) {
            throw new AuthValidationException("LOGIN_NAME_EXISTS", "登录名已被占用");
        }

        UserAccount account = UserAccount.builder()
                .userId(UUID.randomUUID().toString())
                .loginName(normalizedLogin)
                .passwordHash(passwordPolicy.encode(password))
                .nickname(normalizedNickname)
                .role(UserRole.USER)
                .status(UserAccountStatus.ENABLED)
                .deleted(false)
                .createdAt(now)
                .updatedAt(now)
                .build();
        accountRepository.insert(account);
        return issueTokens(account, client, now);
    }

    @Transactional
    public AuthTokenResult login(String loginName, String password, ClientInfo client, Instant now) {
        String normalizedLogin = PasswordPolicy.normalizeLoginName(loginName);
        UserAccount account = normalizedLogin == null
                ? null : accountRepository.findByLoginName(normalizedLogin).orElse(null);
        if (account == null || !account.canLogin() || !passwordPolicy.matches(password, account.getPasswordHash())) {
            throw new AuthenticationException("LOGIN_FAILED", "登录名或密码错误");
        }
        account.recordLogin(now);
        accountRepository.updateLastLogin(account.getUserId(), now);
        return issueTokens(account, client, now);
    }

    /**
     * 刷新令牌轮换与账号校验。
     *
     * <p>这里<b>不</b>使用外层 {@code @Transactional}：失败路径需要在独立事务
     * （{@code RefreshTokenRevocationService} 的 {@code REQUIRES_NEW}）中吊销会话。
     * 若外层事务已经更新了同一 {@code user_auth_session} 行并持有行锁，独立事务会
     * 等待该行锁直到超时。轮换本身是单条条件 UPDATE，天然原子；账号校验是只读操作，
     * 因此逐步独立提交不会破坏并发安全。</p>
     */
    public AuthTokenResult refresh(String rawRefreshToken, ClientInfo client, Instant now) {
        // 轮换后若后续步骤抛非业务异常，需要把会话恢复到轮换前状态，避免旧令牌下次被当成重放。
        // 快照在轮换前取好不可变字段，避免仓储返回可变实体引用时被轮换就地改写。
        SessionSnapshot snapshot = snapshotCurrentSession(rawRefreshToken);
        RefreshTokenService.IssuedRefreshToken rotated = refreshTokenService.rotate(rawRefreshToken, now);
        String userId = rotated.session().getUserId();
        UserAccount account;
        try {
            account = accountRepository.findByUserId(userId).orElse(null);
        } catch (RuntimeException exception) {
            throw recoverAfterRotationFailure(rotated, snapshot, now, exception);
        }
        if (account == null || !account.canLogin()) {
            // 独立事务吊销，随后抛出的 401 不会把吊销回滚。
            refreshTokenService.revokeSessionInNewTransaction(rotated.session().getSessionId(), now);
            throw new AuthenticationException("SESSION_REVOKED", "账号不可用，请重新登录");
        }
        try {
            String accessToken = jwtTokenService.issueAccessToken(
                    userId, rotated.session().getSessionId(), account.getRole(), now);
            return new AuthTokenResult(accessToken, jwtTokenService.accessTokenTtlSeconds(),
                    AccountView.from(account), rotated.rawToken());
        } catch (RuntimeException exception) {
            throw recoverAfterRotationFailure(rotated, snapshot, now, exception);
        }
    }

    private SessionSnapshot snapshotCurrentSession(String rawRefreshToken) {
        if (!StringUtils.hasText(rawRefreshToken)) {
            return null;
        }
        return sessionRepository.findByRefreshTokenHash(refreshTokenService.hash(rawRefreshToken))
                .map(session -> new SessionSnapshot(
                        session.getRefreshTokenHash(), session.getLastSeenAt(), session.getExpiresAt()))
                .orElse(null);
    }

    /**
     * 轮换已提交后后续步骤失败时的补偿：先用条件轮换把摘要拨回旧令牌，
     * 仅当会话仍处于本次轮换后的状态且未被吊销时成功。
     * 成功则旧刷新令牌仍可重试，并返回可重试的 503；
     * 补偿条件不满足（例如并发请求已吊销会话）则吊销会话并拒绝，避免复活已吊销会话。
     * 回拨后的 previous 标记指向未交付的本次令牌，不再保留更早一代；多代历史重放
     * 本就是 D-081 已接受的残余风险。
     */
    private RuntimeException recoverAfterRotationFailure(RefreshTokenService.IssuedRefreshToken rotated,
                                                         SessionSnapshot snapshot, Instant now,
                                                         RuntimeException cause) {
        String sessionId = rotated.session().getSessionId();
        if (snapshot != null) {
            try {
                boolean restored = sessionRepository.rotate(
                        sessionId,
                        rotated.session().getRefreshTokenHash(),
                        snapshot.refreshTokenHash(),
                        snapshot.lastSeenAt(),
                        snapshot.expiresAt());
                if (restored) {
                    log.warn("刷新令牌轮换后续步骤失败，已回滚为旧令牌可重试 sessionId={}, error={}",
                            sessionId, cause.getClass().getSimpleName());
                    return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                            "刷新令牌轮换暂时失败，请重试", cause);
                }
            } catch (RuntimeException compensationFailure) {
                cause.addSuppressed(compensationFailure);
            }
        }
        try {
            refreshTokenService.revokeSessionInNewTransaction(sessionId, now);
        } catch (RuntimeException revokeFailure) {
            cause.addSuppressed(revokeFailure);
        }
        log.error("刷新令牌轮换后续步骤失败且无法回滚，已吊销会话 sessionId={}", sessionId, cause);
        return new AuthenticationException("SESSION_REVOKED", "刷新会话已失效，请重新登录");
    }

    @Transactional
    public void logout(String rawRefreshToken, Instant now) {
        refreshTokenService.revoke(rawRefreshToken, now);
    }

    @Transactional
    public void logoutAll(AuthenticatedUser user, Instant now) {
        refreshTokenService.revokeAll(user.getUserId(), now, null);
    }

    @Transactional(readOnly = true)
    public AccountView me(String userId) {
        UserAccount account = accountRepository.findByUserId(userId)
                .orElseThrow(() -> new AuthenticationException("UNAUTHENTICATED", "账号不存在或已失效"));
        if (!account.canLogin()) {
            throw new AuthenticationException("UNAUTHENTICATED", "账号不可用");
        }
        return AccountView.from(account);
    }

    /**
     * 请求级访问令牌校验：验签之后还必须确认令牌指向的服务端刷新会话仍然有效、
     * 账号仍可用。登出全部会话、改密（吊销其他会话）与禁用账号都会让旧 access token
     * 在 TTL 内立即失效。所有失败统一为不区分原因的 401，避免泄露账号/会话状态。
     */
    @Transactional(readOnly = true)
    public AuthenticatedUser verifyAccessToken(String accessToken) {
        AuthenticatedUser authenticated = jwtTokenService.verify(accessToken);
        UserAccount account = accountRepository.findByUserId(authenticated.getUserId()).orElse(null);
        UserAuthSession session = StringUtils.hasText(authenticated.getSessionId())
                ? sessionRepository.findBySessionId(authenticated.getSessionId()).orElse(null)
                : null;
        if (account == null || !account.canLogin()
                || session == null
                || !authenticated.getUserId().equals(session.getUserId())
                || session.getExpiresAt() == null
                || session.getAbsoluteExpiresAt() == null
                || !session.isActive(Instant.now())) {
            throw new AuthenticationException("TOKEN_INVALID", "访问令牌无效");
        }
        return authenticated;
    }

    @Transactional
    public void changePassword(AuthenticatedUser user, String oldPassword, String newPassword, Instant now) {
        UserAccount account = accountRepository.findByUserId(user.getUserId())
                .orElseThrow(() -> new AuthenticationException("UNAUTHENTICATED", "账号不存在或已失效"));
        if (!account.canLogin() || !passwordPolicy.matches(oldPassword, account.getPasswordHash())) {
            throw new AuthValidationException("OLD_PASSWORD_INCORRECT", "当前密码不正确");
        }
        passwordPolicy.validate(account.getLoginName(), newPassword);
        account.changePassword(passwordPolicy.encode(newPassword), now);
        accountRepository.update(account);
        // 其他设备的刷新会话立即失效，当前会话保持可用。
        refreshTokenService.revokeAll(account.getUserId(), now, user.getSessionId());
    }

    private AuthTokenResult issueTokens(UserAccount account, ClientInfo client, Instant now) {
        ClientInfo effectiveClient = client == null ? ClientInfo.empty() : client;
        RefreshTokenService.IssuedRefreshToken issued = refreshTokenService.createSession(
                account.getUserId(),
                effectiveClient.deviceName(),
                effectiveClient.ip(),
                effectiveClient.userAgent(),
                now);
        String accessToken = jwtTokenService.issueAccessToken(
                account.getUserId(), issued.session().getSessionId(), account.getRole(), now);
        return new AuthTokenResult(accessToken, jwtTokenService.accessTokenTtlSeconds(),
                AccountView.from(account), issued.rawToken());
    }

    /** 轮换前会话快照，只保存补偿回滚所需字段。 */
    private record SessionSnapshot(String refreshTokenHash, Instant lastSeenAt, Instant expiresAt) { }

    private String validateLoginName(String loginName) {
        String normalized = PasswordPolicy.normalizeLoginName(loginName);
        if (normalized == null || normalized.isEmpty() || normalized.length() > MAX_LOGIN_NAME_LENGTH) {
            throw new AuthValidationException("LOGIN_NAME_INVALID", "登录名不能为空且不得超过 64 个字符");
        }
        return normalized;
    }

    /** 客户端信息只用于会话展示与审计，不参与认证。 */
    public record ClientInfo(String deviceName, String ip, String userAgent) {
        public static ClientInfo empty() {
            return new ClientInfo(null, null, null);
        }
    }

    /** 对外账号视图，不含密码哈希。 */
    public record AccountView(String userId, String loginName, String nickname, UserRole role) {
        static AccountView from(UserAccount account) {
            return new AccountView(account.getUserId(), account.getLoginName(), account.getNickname(),
                    account.getRole());
        }
    }

    /** 访问令牌 + 账号信息 + 明文刷新令牌；刷新令牌只应写入 HttpOnly Cookie。 */
    public record AuthTokenResult(String accessToken, long expiresInSeconds, AccountView account,
                                  String refreshToken) { }
}
